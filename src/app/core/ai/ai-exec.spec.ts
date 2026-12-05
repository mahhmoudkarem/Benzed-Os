import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import Dexie from 'dexie';
Dexie.dependencies.indexedDB = indexedDB;
Dexie.dependencies.IDBKeyRange = IDBKeyRange;
import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { AiService } from './ai.service';
import { DbService } from '../services/db.service';
import { SeedService } from '../services/seed.service';
import { SyncService } from '../sync/sync.service';
import { AiPlan } from './ai.types';
import { FinanceAiService } from './finance-ai.service';

describe('AiService.execute', () => {
  it('runs a full plan with refs inside one transaction', async () => {
    TestBed.configureTestingModule({});
    const db = TestBed.inject(DbService).db;
    await db.open();
    TestBed.inject(SyncService).installHooks();
    await TestBed.inject(SeedService).ensureAccounts();
    const ai = TestBed.inject(AiService);
    const emp = { id: 'e1', fullName: 'Sara', department: 'social', jobTitle: '', imageUrl: '', specialization: '', email: '', phone: '', joiningDate: '2026-01-01', employmentStatus: 'active', monthlySalary: 0, notes: '', archived: false, createdAt: '', updatedAt: '' };
    await db.employees.add(emp as any);

    const plan: AiPlan = {
      summary: 's', questions: [],
      actions: [
        { ref: 'a1', kind: 'create', entity: 'clients', values: { name: 'Nour Cafe', status: 'active', startDate: '2026-12-05' }, include: true },
        { ref: 'a2', kind: 'create', entity: 'packages', values: { name: 'Nour Cafe - Custom', price: '12,000', qty_design: 12, qty_reel: 8, active: true }, include: true },
        { ref: 'a3', kind: 'create', entity: 'clientPackages', values: { clientId: '@a1', packageId: '@a2', startDate: '2026-12-05', status: 'active' }, include: true },
        { ref: 'a4', kind: 'create', entity: 'tasks', values: { title: 'Design 12 posts', clientId: '@a1', assigneeId: 'e1', dueDate: '2026-12-12' }, include: true },
        { ref: 'i1', kind: 'invoice', values: { clientId: '@a1', issueDate: '2026-12-05', issue: true, items: [{ description: 'December retainer', service: 'design', quantity: 1, unitPrice: 12000 }] }, include: true },
        { kind: 'payment', values: { invoiceId: '@i1', amount: 12000, date: '2026-12-05', method: 'instapay' }, include: true },
        { kind: 'transaction', values: { type: 'expense', amount: 500, category: 'software', description: 'Canva' }, include: true },
      ],
    };
    await ai.execute(plan);
    for (const a of plan.actions) expect(a.status, a.error).toBe('done');
    expect(await db.clients.count()).toBe(1);
    const task = (await db.tasks.toArray())[0];
    expect(task.status).toBe('assigned');
    const inv = (await db.invoices.toArray())[0];
    expect(inv.status).toBe('paid');
    expect((await db.packages.toArray())[0].services.length).toBe(2);

    // update + rollback on failure
    const bad: AiPlan = { summary: '', questions: [], actions: [
      { kind: 'update', entity: 'tasks', id: task.id, values: { status: 'completed' }, include: true },
      { kind: 'create', entity: 'clients', values: { status: 'active' }, include: true },
    ] };
    await expect(ai.execute(bad)).rejects.toThrow();
    expect(bad.actions[1].status).toBe('error');
    expect((await db.tasks.get(task.id))!.status).toBe('assigned');

    bad.actions[1].include = false;
    await ai.execute(bad);
    expect((await db.tasks.get(task.id))!.status).toBe('completed');

    // ملخص المساعد المالي بيتبني من الداتا
    const brief = await (TestBed.inject(FinanceAiService) as any).brief();
    expect(JSON.stringify(brief).length).toBeGreaterThan(100);
    expect(brief.sinceStart.revenue).toBe(12000);
    expect(brief.expensesByCategoryLast3Months['Software Subscriptions']).toBe(500);
  });
});
