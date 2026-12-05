import { Injectable, inject, signal } from '@angular/core';
import Dexie, { Table } from 'dexie';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { DbService } from '../services/db.service';
import { SupabaseService } from '../supabase/supabase.service';
import { ledgerGuard } from '../db/benzed-db';
import { AUTO_RESOLVE_TABLES, SYNC_TABLES } from './sync.config';

/**
 * Sync بين Dexie (على الجهاز) و Supabase (السحابة).
 *
 * الفكرة:
 *  - Dexie فاضل هو الداتابيز اللي الصفحات بتشتغل عليها (فالسيستم يشتغل أوفلاين وبسرعة).
 *  - أي إضافة/تعديل/مسح بيتسجل في outbox عن طريق Dexie hooks (id الجدول + id السجل بس).
 *  - Push: بنقرا النسخة الحالية من كل سجل في الـ outbox ونرفعها (لو اتمسح بنرفعه deleted=true).
 *  - Pull: بنجيب من السحابة كل اللي updated_at بتاعه أحدث من آخر مرة، ونطبّقه محليًا.
 *  - دايمًا Push قبل Pull، والسجلات اللي لسه في الـ outbox مابتتغطّاش بنسخة السحابة.
 *  - التعارض: آخر تعديل يكسب (كفاية جدًا ليوزر واحد).
 */

export type SyncStatus = 'idle' | 'syncing' | 'offline' | 'error';

interface RemoteRow {
  user_id?: string;
  tbl: string;
  id: string;
  data: any;
  deleted: boolean;
  updated_at?: string;
}

const REMOTE_TX = '__benzedRemote';
const SEP = '\u0001';
const PAGE = 1000; // نفس الحد الافتراضي لـ Supabase في الـ select
const CHUNK = 400;
const LS = {
  outbox: 'benzed-sync-outbox',
  cursor: 'benzed-sync-cursor',
  init: 'benzed-sync-initialized',
  last: 'benzed-sync-last',
};

@Injectable({ providedIn: 'root' })
export class SyncService {
  private readonly db = inject(DbService).db;
  private readonly sb = inject(SupabaseService).client;

  readonly status = signal<SyncStatus>('idle');
  readonly pending = signal(0);
  readonly lastSyncAt = signal<string | null>(localStorage.getItem(LS.last));
  readonly lastError = signal('');
  /** بيزيد كل ما داتا جت من جهاز تاني واتطبقت (الـ layout بيعرض زرار تحديث) */
  readonly remoteRevision = signal(0);
  /** آخر جداول اتغيرت من السحابة (عشان SettingsService يعمل reload لو settings اتغيرت) */
  readonly remoteTables = signal<string[]>([]);
  /** سجلات ماتطبقتش بسبب تعارض في رقم فريد (مثلًا رقم فاتورة اتعمل على جهازين أوفلاين) */
  readonly conflicts = signal<string[]>([]);

  private userId: string | null = null;
  private outbox = new Map<string, number>();
  private seq = 0;
  private hooksInstalled = false;
  private running: Promise<void> | null = null;
  private rerun = false;
  private debounce: any = null;
  private persistTimer: any = null;
  private interval: any = null;
  private channel: RealtimeChannel | null = null;
  private readonly onOnline = () => this.schedule(300);
  private readonly onOffline = () => this.status.set('offline');
  private readonly onVisible = () => {
    if (document.visibilityState === 'visible') this.schedule(300);
  };

  constructor() {
    this.loadOutbox();
  }

  // ───────────────────────── Hooks ─────────────────────────

  /** لازم تتنده مرة واحدة قبل أي كتابة في الداتابيز (في الـ app initializer) */
  installHooks(): void {
    if (this.hooksInstalled) return;
    this.hooksInstalled = true;
    for (const name of SYNC_TABLES) {
      const table = this.table(name);
      const keyPath = table.schema.primKey.keyPath as string;
      table.hook('creating', (primKey: any, obj: any, tx: any) => {
        if (tx?.[REMOTE_TX]) return;
        this.track(name, primKey ?? Dexie.getByKeyPath(obj, keyPath));
      });
      table.hook('updating', (_mods: any, primKey: any, _obj: any, tx: any) => {
        if (!tx?.[REMOTE_TX]) this.track(name, primKey);
        return undefined;
      });
      table.hook('deleting', (primKey: any, _obj: any, tx: any) => {
        if (!tx?.[REMOTE_TX]) this.track(name, primKey);
      });
    }
  }

  private track(table: string, id: any): void {
    if (id === undefined || id === null) return;
    this.outbox.set(table + SEP + String(id), ++this.seq);
    this.pending.set(this.outbox.size);
    this.persistOutboxSoon();
    if (this.userId) this.schedule(1500);
  }

  // ───────────────────────── Lifecycle ─────────────────────────

  isInitialized(userId: string): boolean {
    return localStorage.getItem(LS.init) === userId;
  }

  /** يبدأ الـ sync التلقائي (Realtime + كل دقيقة + لما النت يرجع + لما يرجع للتاب) */
  start(userId: string): void {
    if (this.userId === userId && this.channel) return;
    this.stop();
    this.userId = userId;
    this.channel = this.sb
      .channel('benzed-records')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'records' }, () => this.schedule(800))
      .subscribe();
    this.interval = setInterval(() => this.schedule(0), 60_000);
    window.addEventListener('online', this.onOnline);
    window.addEventListener('offline', this.onOffline);
    document.addEventListener('visibilitychange', this.onVisible);
    this.schedule(0);
  }

  stop(): void {
    this.userId = null;
    if (this.channel) void this.sb.removeChannel(this.channel);
    this.channel = null;
    clearInterval(this.interval);
    clearTimeout(this.debounce);
    window.removeEventListener('online', this.onOnline);
    window.removeEventListener('offline', this.onOffline);
    document.removeEventListener('visibilitychange', this.onVisible);
  }

  /** sync دلوقتي (زرار المزامنة) */
  syncNow(): Promise<void> {
    clearTimeout(this.debounce);
    return this.run();
  }

  private schedule(ms: number): void {
    clearTimeout(this.debounce);
    this.debounce = setTimeout(() => void this.run(), ms);
  }

  private run(): Promise<void> {
    if (!this.userId) return Promise.resolve();
    if (this.running) {
      this.rerun = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.rerun = false;
        if (!navigator.onLine) {
          this.status.set('offline');
          break;
        }
        this.status.set('syncing');
        try {
          await this.push();
          await this.pull();
          const now = new Date().toISOString();
          localStorage.setItem(LS.last, now);
          this.lastSyncAt.set(now);
          this.lastError.set('');
          this.status.set('idle');
        } catch (e: any) {
          console.error('Sync failed', e);
          this.lastError.set(e?.message || String(e));
          this.status.set(navigator.onLine ? 'error' : 'offline');
          break;
        }
      } while (this.rerun);
    })().finally(() => (this.running = null));
    return this.running;
  }

  // ───────────────────────── Push ─────────────────────────

  private async push(): Promise<void> {
    if (!this.outbox.size || !this.userId) return;
    const snapshot = new Map(this.outbox);
    const byTable = new Map<string, string[]>();
    for (const key of snapshot.keys()) {
      const [t, id] = key.split(SEP);
      if (!SYNC_TABLES.includes(t)) continue;
      if (!byTable.has(t)) byTable.set(t, []);
      byTable.get(t)!.push(id);
    }
    const rows: RemoteRow[] = [];
    for (const [t, ids] of byTable) {
      const values = await this.table(t).bulkGet(ids);
      ids.forEach((id, i) => rows.push(this.toRemote(t, id, values[i])));
    }
    await this.upsert(rows);
    // نشيل من الـ outbox بس اللي ماتغيرش تاني أثناء الرفع
    for (const [key, s] of snapshot) if (this.outbox.get(key) === s) this.outbox.delete(key);
    this.pending.set(this.outbox.size);
    this.persistOutbox();
  }

  private toRemote(tbl: string, id: string, value: any): RemoteRow {
    return value === undefined
      ? { user_id: this.userId!, tbl, id, data: null, deleted: true }
      : { user_id: this.userId!, tbl, id, data: value, deleted: false };
  }

  private async upsert(rows: RemoteRow[]): Promise<void> {
    for (let i = 0; i < rows.length; i += CHUNK) {
      const { error } = await this.sb.from('records').upsert(rows.slice(i, i + CHUNK), { onConflict: 'user_id,tbl,id' });
      if (error) throw error;
    }
  }

  // ───────────────────────── Pull ─────────────────────────

  private async pull(): Promise<void> {
    const cursor = localStorage.getItem(LS.cursor);
    // بنرجع 10 ثواني لورا احتياطي (التطبيق idempotent فمفيش مشكلة لو سجل جه مرتين)
    const since = cursor ? new Date(Number(cursor) - 10_000).toISOString() : null;
    let maxMs = cursor ? Number(cursor) : 0;
    let from = 0;
    const changedTables = new Set<string>();
    let changed = 0;
    for (;;) {
      let q = this.sb
        .from('records')
        .select('tbl,id,data,deleted,updated_at')
        .order('updated_at', { ascending: true })
        .order('tbl', { ascending: true })
        .order('id', { ascending: true })
        .range(from, from + PAGE - 1);
      if (since) q = q.gte('updated_at', since);
      const { data, error } = await q;
      if (error) throw error;
      const rows = (data || []) as RemoteRow[];
      if (!rows.length) break;
      changed += await this.apply(rows, changedTables);
      for (const r of rows) maxMs = Math.max(maxMs, parseTs(r.updated_at!));
      if (rows.length < PAGE) break;
      from += PAGE;
    }
    if (maxMs) localStorage.setItem(LS.cursor, String(maxMs));
    if (changed) {
      this.remoteTables.set([...changedTables]);
      this.remoteRevision.update((v) => v + 1);
    }
  }

  /** بيطبّق سجلات السحابة على Dexie. بيرجّع عدد السجلات اللي اتغيرت فعلًا */
  private async apply(rows: RemoteRow[], changedTables: Set<string>): Promise<number> {
    const grouped = new Map<string, RemoteRow[]>();
    for (const r of rows) {
      if (!SYNC_TABLES.includes(r.tbl)) continue;
      if (this.outbox.has(r.tbl + SEP + r.id)) continue; // تعديل محلي لسه مارفعش: هو الأحدث
      if (!grouped.has(r.tbl)) grouped.set(r.tbl, []);
      grouped.get(r.tbl)!.push(r);
    }
    if (!grouped.size) return 0;

    let changed = 0;
    const losers: Array<[string, string]> = [];
    const conflicts: string[] = [];
    const tables = [...grouped.keys()].map((t) => this.table(t));

    ledgerGuard.bypass = true;
    try {
      await this.db.transaction('rw', tables, async (tx) => {
        (tx as any)[REMOTE_TX] = true;
        for (const [t, list] of grouped) {
          const table = this.table(t);
          const ids = list.map((r) => r.id);
          const local = await table.bulkGet(ids);

          const dels: string[] = [];
          const puts: any[] = [];
          list.forEach((r, i) => {
            if (r.deleted) {
              if (local[i] !== undefined) dels.push(r.id);
            } else if (local[i] === undefined || stableStringify(local[i]) !== stableStringify(r.data)) {
              puts.push(r.data);
            }
          });

          let unresolved = 0;
          if (dels.length) await table.bulkDelete(dels);
          if (puts.length) {
            try {
              await table.bulkPut(puts);
            } catch (e: any) {
              const failed: Record<string, any> = e?.failuresByPos || {};
              for (const pos of Object.keys(failed)) {
                const row = puts[Number(pos)];
                const resolved = AUTO_RESOLVE_TABLES.has(t) ? await this.resolveUnique(table, row, losers, t) : false;
                if (!resolved) {
                  conflicts.push(t + ':' + rowId(table, row));
                  unresolved++;
                }
              }
            }
          }
          const n = dels.length + puts.length - unresolved;
          if (n) changedTables.add(t);
          changed += n;
        }
      });
    } finally {
      ledgerGuard.bypass = false;
    }

    // السجلات المحلية اللي خسرت التعارض: نمسحها من السحابة كمان عشان كل الأجهزة تتفق
    for (const [t, id] of losers) this.track(t, id);
    if (conflicts.length) this.conflicts.update((c) => [...new Set([...c, ...conflicts])]);
    return changed;
  }

  /** تعارض في unique index: نسخة السحابة تكسب والسجل المحلي المتعارض يتمسح */
  private async resolveUnique(table: Table<any, any>, row: any, losers: Array<[string, string]>, t: string): Promise<boolean> {
    try {
      for (const idx of table.schema.indexes) {
        if (!idx.unique) continue;
        const value = Dexie.getByKeyPath(row, idx.keyPath as any);
        if (value === undefined) continue;
        const keys = (await table.where(idx.name).equals(value).primaryKeys()) as string[];
        for (const k of keys) {
          if (k === rowId(table, row)) continue;
          await table.delete(k);
          losers.push([t, k]);
        }
      }
      await table.put(row);
      return true;
    } catch {
      return false;
    }
  }

  // ───────────────────────── أول مرة على الجهاز ─────────────────────────

  /**
   * أول sync على الجهاز بعد الـ login.
   * - السحابة فاضية + الجهاز عليه داتا (اللابتوب القديم)  → نرفع كل الداتا
   * - السحابة فيها داتا + الجهاز فاضي (موبايل جديد)        → ننزل كل الداتا
   * - الاتنين فيهم داتا → نسأل المستخدم (chooser)
   */
  async initialSync(userId: string, chooser: () => Promise<'cloud' | 'device' | 'cancel'>): Promise<boolean> {
    this.userId = userId;
    const remote = await this.remoteCount();
    const local = await this.localHasData();

    let mode: 'cloud' | 'device';
    if (remote === 0) mode = local ? 'device' : 'cloud';
    else if (!local) mode = 'cloud';
    else {
      const choice = await chooser();
      if (choice === 'cancel') {
        this.userId = null;
        return false;
      }
      mode = choice;
    }

    localStorage.removeItem(LS.cursor);
    if (mode === 'device') {
      await this.mirror();
    } else {
      await this.wipeLocal();
      await this.pull();
    }
    localStorage.setItem(LS.init, userId);
    return true;
  }

  /** يخلّي السحابة نسخة طبق الأصل من الجهاز (بعد استعادة نسخة احتياطية أو مسح كامل) */
  async mirror(): Promise<void> {
    if (!this.userId) return;
    const rows: RemoteRow[] = [];
    const localKeys = new Set<string>();
    for (const t of SYNC_TABLES) {
      const table = this.table(t);
      const all = await table.toArray();
      for (const v of all) {
        const id = String(rowId(table, v));
        localKeys.add(t + SEP + id);
        rows.push(this.toRemote(t, id, v));
      }
    }
    // أي سجل في السحابة مش موجود على الجهاز يتعلّم إنه اتمسح
    let from = 0;
    for (;;) {
      const { data, error } = await this.sb.from('records').select('tbl,id').eq('deleted', false).order('tbl').order('id').range(from, from + PAGE - 1);
      if (error) throw error;
      for (const r of data || []) if (!localKeys.has(r.tbl + SEP + r.id)) rows.push({ user_id: this.userId, tbl: r.tbl, id: r.id, data: null, deleted: true });
      if (!data || data.length < PAGE) break;
      from += PAGE;
    }
    await this.upsert(rows);
    this.outbox.clear();
    this.pending.set(0);
    this.persistOutbox();
  }

  /** بيمسح داتا الجهاز (الجداول المتزامنة) من غير ما يأثر على السحابة */
  async wipeLocal(): Promise<void> {
    ledgerGuard.bypass = true;
    try {
      const tables = SYNC_TABLES.map((t) => this.table(t));
      await this.db.transaction('rw', tables, async (tx) => {
        (tx as any)[REMOTE_TX] = true;
        for (const t of tables) await t.clear();
      });
    } finally {
      ledgerGuard.bypass = false;
    }
    this.outbox.clear();
    this.pending.set(0);
    this.persistOutbox();
  }

  /** عند الخروج: نرفع اللي فاضل، ونمسح الداتا من الجهاز، ونرجّع الجهاز لحالة "أول مرة" */
  async resetDevice(): Promise<void> {
    this.stop();
    await this.wipeLocal();
    await this.db.notifications.clear();
    await this.db.dailyReports.clear();
    localStorage.removeItem(LS.cursor);
    localStorage.removeItem(LS.init);
    localStorage.removeItem(LS.last);
    this.lastSyncAt.set(null);
    this.conflicts.set([]);
  }

  /** نحاول نرفع الـ outbox قبل الخروج. بيرجّع false لو فيه حاجات مارفعتش */
  async flush(): Promise<boolean> {
    if (!this.outbox.size) return true;
    if (!navigator.onLine) return false;
    try {
      await this.run();
      return this.outbox.size === 0;
    } catch {
      return false;
    }
  }

  // ───────────────────────── Helpers ─────────────────────────

  private async remoteCount(): Promise<number> {
    // من غير head: true عشان لو فيه error السيرفر يرجّع رسالة واضحة
    const { count, error } = await this.sb.from('records').select('id', { count: 'exact' }).eq('deleted', false).limit(1);
    if (error) throw error;
    return count || 0;
  }

  /** الجهاز عليه داتا حقيقية؟ (دليل الحسابات الافتراضي لوحده مايتحسبش) */
  private async localHasData(): Promise<boolean> {
    const setup = await this.db.settings.get('setup');
    if ((setup?.value as any)?.done) return true;
    for (const t of SYNC_TABLES) {
      if (t === 'accounts' || t === 'settings') continue;
      if ((await this.table(t).count()) > 0) return true;
    }
    return false;
  }

  private table(name: string): Table<any, any> {
    return (this.db as any)[name] as Table<any, any>;
  }

  private loadOutbox(): void {
    try {
      const keys: string[] = JSON.parse(localStorage.getItem(LS.outbox) || '[]');
      for (const k of keys) this.outbox.set(k, ++this.seq);
    } catch {
      /* ignore */
    }
    this.pending.set(this.outbox.size);
  }

  private persistOutboxSoon(): void {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.persistOutbox();
    }, 0);
  }

  private persistOutbox(): void {
    try {
      localStorage.setItem(LS.outbox, JSON.stringify([...this.outbox.keys()]));
    } catch {
      /* ignore */
    }
  }
}

function rowId(table: Table<any, any>, row: any): string {
  return Dexie.getByKeyPath(row, table.schema.primKey.keyPath as string);
}

/** Postgres بيرجّع microseconds و Safari مابيفهمهاش، فبنقصّها لـ milliseconds */
function parseTs(ts: string): number {
  return new Date(ts.replace(/(\.\d{3})\d+/, '$1').replace(' ', 'T')).getTime() || 0;
}

/** JSON بترتيب ثابت للمفاتيح (jsonb بيغيّر ترتيب المفاتيح) عشان نقارن السجلات صح */
function stableStringify(v: any): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  return (
    '{' +
    Object.keys(v)
      .filter((k) => v[k] !== undefined)
      .sort()
      .map((k) => JSON.stringify(k) + ':' + stableStringify(v[k]))
      .join(',') +
    '}'
  );
}
