import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import Dexie from 'dexie';
Dexie.dependencies.indexedDB = indexedDB;
Dexie.dependencies.IDBKeyRange = IDBKeyRange;
import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { DbService } from '../../core/services/db.service';
import { TaskService } from './task.service';
import { cairoDate } from '../../core/utils/date';

describe('TaskService.save', () => {
  it('accepts a task whose due date is already in the past', async () => {
    TestBed.configureTestingModule({});
    const db = TestBed.inject(DbService).db;
    await db.open();
    const svc = TestBed.inject(TaskService);
    const due = '2026-12-12';
    const t = await svc.save({ title: 'Design 12 posts', dueDate: due, priority: 'medium', status: 'new' }, null);
    expect(t.dueDate).toBe(due);
    // تاريخ البدء بياخد تاريخ الاستحقاق بدل ما يفترض النهاردة ويرفض المهمة
    expect(t.startDate).toBe(due);
  });

  it('still rejects an explicit start date after the due date', async () => {
    TestBed.configureTestingModule({});
    const db = TestBed.inject(DbService).db;
    await db.open();
    const svc = TestBed.inject(TaskService);
    await expect(
      svc.save({ title: 'Bad dates', startDate: cairoDate(), dueDate: '2026-12-12', priority: 'medium', status: 'new' }, null),
    ).rejects.toThrow();
  });
});
