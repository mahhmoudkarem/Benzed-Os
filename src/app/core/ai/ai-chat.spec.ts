import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import Dexie from 'dexie';
Dexie.dependencies.indexedDB = indexedDB;
Dexie.dependencies.IDBKeyRange = IDBKeyRange;
import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { AiService } from './ai.service';
import { DbService } from '../services/db.service';
import { GeminiClient } from './gemini.client';

describe('AiService chat', () => {
  it('keeps history, supersedes pending plans and alternates roles', async () => {
    const calls: any[] = [];
    const replies = [
      { reply: 'هعمل العميل. السعر كام؟', questions: ['السعر الشهري كام؟'], actions: [{ ref: 'a1', kind: 'create', entity: 'clients', values: { name: 'Nour' } }] },
      { reply: 'تمام.', questions: [], actions: [{ ref: 'a1', kind: 'create', entity: 'clients', values: { name: 'Nour', status: 'active' } }, { kind: 'transaction', values: { type: 'income', amount: 12000, category: 'service_revenue' } }], suggestions: ['اعمل فاتورة'] },
    ];
    TestBed.configureTestingModule({ providers: [{ provide: GeminiClient, useValue: { chatJson: async (_s: string, contents: any[]) => { calls.push(contents); return replies[calls.length - 1]; } } }] });
    await TestBed.inject(DbService).db.open();
    const ai = TestBed.inject(AiService);
    ai.clearChat();
    ai.text.set('اتعاقدت مع نور');
    await ai.send();
    ai.text.set('12 ألف');
    await ai.send();
    const msgs = ai.messages();
    expect(msgs.length).toBe(4);
    expect(msgs[1].plan!.superseded).toBe(true);
    expect(msgs[3].plan!.actions.length).toBe(2);
    expect(msgs[3].plan!.suggestions).toEqual(['اعمل فاتورة']);
    const second = calls[1];
    expect(second.map((c: any) => c.role)).toEqual(['user', 'model', 'user']);
    expect(second[1].parts[0].text).toContain('PENDING');
    expect(ai.text()).toBe('');
  });
});
