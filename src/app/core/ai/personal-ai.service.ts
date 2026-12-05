import { Injectable, inject, signal } from '@angular/core';
import { SettingsService } from '../services/settings.service';
import { DbService } from '../services/db.service';
import { cairoDate } from '../utils/date';
import { ChatContent, GeminiClient } from './gemini.client';
import { AiAttachment, AiPart } from './ai.types';

export interface PersonalMsg {
  role: 'user' | 'assistant';
  text: string;
  /** أسماء الملفات اللي اتبعتت (الملفات نفسها مابتتخزنش) */
  files?: { name: string; kind: AiAttachment['kind'] }[];
  at: string;
}

const CHAT_KEY = 'benzed-personal-chat';
export const PERSONAL_KEYS = { about: 'personal.about', memory: 'personal.memory' } as const;
const MAX_MEMORY = 60;

/**
 * المساعد الشخصي (أكل، شرب، يومك، أي سؤال).
 * بيعرفك من خانة "عني" في الإعدادات + الحاجات اللي بيتعلمها من الشات (personal.memory)،
 * والاتنين في settings فبيتزامنوا على أجهزتك.
 */
@Injectable({ providedIn: 'root' })
export class PersonalAiService {
  private readonly settings = inject(SettingsService);
  private readonly db = inject(DbService).db;
  private readonly gemini = inject(GeminiClient);

  readonly messages = signal<PersonalMsg[]>(load());
  /** آخر حاجة اتعلمها (بتظهر تحت الرد) */
  readonly learned = signal<string[]>([]);

  async ask(text: string, atts: AiAttachment[] = [], signal?: AbortSignal): Promise<string> {
    const q = text.trim();
    if (!q && !atts.length) return '';
    const history = this.messages();
    const files = atts.map((a) => ({ name: a.name, kind: a.kind }));
    this.messages.set([...history, { role: 'user', text: q, files, at: new Date().toISOString() }]);
    this.learned.set([]);
    try {
      const [about, memory, work] = await Promise.all([
        this.settings.get<string>(PERSONAL_KEYS.about, ''),
        this.settings.get<string[]>(PERSONAL_KEYS.memory, []),
        this.workToday(),
      ]);
      const contents: ChatContent[] = history.slice(-12).map((m) => ({
        role: m.role === 'user' ? 'user' : 'model',
        parts: [{ text: m.role === 'user' ? (m.text || '') + (m.files?.length ? ' [sent earlier: ' + m.files.map((f) => f.kind + ' ' + f.name).join(', ') + ']' : '') : JSON.stringify({ reply: m.text, remember: [] }) }],
      }));
      while (contents.length && contents[0].role === 'model') contents.shift();
      contents.push({ role: 'user', parts: userParts(q, atts) });
      const merged: ChatContent[] = [];
      for (const c of contents) {
        const prev = merged[merged.length - 1];
        if (prev && prev.role === c.role) prev.parts.push(...c.parts);
        else merged.push(c);
      }

      const raw = await this.gemini.chatJson<any>(this.prompt(about, memory, work), merged, signal);
      const reply = String(raw?.reply || '').trim() || '…';
      const remember: string[] = (Array.isArray(raw?.remember) ? raw.remember : []).map((x: any) => String(x).trim()).filter(Boolean).slice(0, 3);
      if (remember.length) {
        const set = memory.filter((m) => !remember.some((r) => r === m));
        await this.settings.set(PERSONAL_KEYS.memory, [...set, ...remember].slice(-MAX_MEMORY));
        this.learned.set(remember);
      }
      this.messages.update((l) => [...l, { role: 'assistant', text: reply, at: new Date().toISOString() }]);
      this.persist();
      return reply;
    } catch (e) {
      this.messages.set(history);
      throw e;
    }
  }

  clear(): void {
    this.messages.set([]);
    this.learned.set([]);
    this.persist();
  }

  private persist(): void {
    try {
      localStorage.setItem(CHAT_KEY, JSON.stringify(this.messages().slice(-30)));
    } catch {
      /* ignore */
    }
  }

  private prompt(about: string, memory: string[], work: string): string {
    const now = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', weekday: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date());
    return `You are the personal assistant of the owner of a digital agency in Egypt (Cairo). Now: ${now}, ${cairoDate()}.
He asks anything: what to eat or drink, his day, ideas, advice, quick facts.
He may send a voice note (answer what he says in it), photos (e.g. a menu, a meal, a screenshot) or a text file — use them to answer.

STYLE (strict):
- Egyptian Arabic, friendly but SHORT: max 3 short sentences, or a tiny list of max 3 items.
- Be specific and decide for him: one clear recommendation (+ one alternative at most). No long explanations, no disclaimers.
- Use what you know about him below (tastes, routine, health notes, goals). Consider the time of day.
- If one tiny detail would really change the answer, ask ONE short question instead.

MEMORY:
- If in his latest message he states a lasting personal fact or preference (likes/dislikes, allergies, diet, routine, goals, family names...), add it to "remember" as a short Arabic note in third person (e.g. "بيحب القهوة من غير سكر"). Don't remember temporary moods or one-time plans. Don't repeat what is already known.

Return ONLY JSON: {"reply": string, "remember": string[]}

ABOUT HIM (written by him):
${about || '(empty)'}

LEARNED NOTES:
${memory.length ? memory.map((m) => '- ' + m).join('\n') : '(none yet)'}

HIS WORK TODAY (for context only, mention only if relevant):
${work || '(nothing due)'}`;
  }

  /** مهام النهارده والمتأخرة (عشان لو سأل "أعمل إيه النهارده؟") */
  private async workToday(): Promise<string> {
    try {
      const today = cairoDate();
      const tasks = (await this.db.tasks.toArray()).filter((t) => t.status !== 'completed' && t.dueDate && t.dueDate <= today).slice(0, 6);
      return tasks.map((t) => `- ${t.title} (due ${t.dueDate})`).join('\n');
    } catch {
      return '';
    }
  }
}

function userParts(text: string, atts: AiAttachment[]): AiPart[] {
  const parts: AiPart[] = [];
  if (text) parts.push({ text });
  for (const a of atts) {
    if (a.kind === 'text') parts.push({ text: `[Attached text file "${a.name}"]\n` + (a.text || '').slice(0, 100_000) });
    else if (a.data) {
      parts.push({ text: `[Attached ${a.kind} "${a.name}"]` });
      parts.push({ inlineData: { mimeType: a.mimeType, data: a.data } });
    }
  }
  if (!parts.length) parts.push({ text: '(empty)' });
  return parts;
}

function load(): PersonalMsg[] {
  try {
    return JSON.parse(localStorage.getItem(CHAT_KEY) || '[]');
  } catch {
    return [];
  }
}
