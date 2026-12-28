import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDaysToIsoDate,
  buildRecurrenceInstanceKey,
  canPostponeTask,
  computeNextRecurrenceDate,
  createIdempotencyRegistry,
  formatIsoDateToJalali,
  getDateInTimezone,
  isTaskOverdue,
  isValidIsoDate,
  materializeRecurringDates,
  sortTasksByPriorityAndDate,
} from './tasks';
import type { TaskItem } from '../types';

test('date validation, timezone resolution, and Jalali formatting work accurately', () => {
  assert.equal(isValidIsoDate('2026-12-28'), true);
  assert.equal(isValidIsoDate('2026-02-29'), false); // non-leap year
  assert.equal(isValidIsoDate('2028-02-29'), true); // leap year
  assert.equal(isValidIsoDate('invalid'), false);

  // 2026-12-28T22:00:00Z is already 2026-12-29 in Asia/Tehran (+03:30)
  const lateUtc = new Date('2026-12-28T22:00:00Z');
  assert.equal(getDateInTimezone(lateUtc, 'UTC'), '2026-12-28');
  assert.equal(getDateInTimezone(lateUtc, 'Asia/Tehran'), '2026-12-29');

  assert.equal(addDaysToIsoDate('2026-12-31', 1), '2027-01-01');
  const jalali = formatIsoDateToJalali('2026-12-28');
  assert.ok(jalali.includes('۱۴۰۵') || jalali.includes('دی'));
});

test('overdue detection ignores done, cancelled, deleted, today, and future tasks', () => {
  const today = '2026-12-28';
  assert.equal(isTaskOverdue({ taskDate: '2026-12-27', status: 'todo', deletedAt: null }, today), true);
  assert.equal(isTaskOverdue({ taskDate: '2026-12-27', status: 'in_progress', deletedAt: null }, today), true);
  assert.equal(isTaskOverdue({ taskDate: '2026-12-27', status: 'done', deletedAt: null }, today), false);
  assert.equal(isTaskOverdue({ taskDate: '2026-12-27', status: 'cancelled', deletedAt: null }, today), false);
  assert.equal(isTaskOverdue({ taskDate: '2026-12-27', status: 'todo', deletedAt: '2026-12-27T10:00:00Z' }, today), false);
  assert.equal(isTaskOverdue({ taskDate: '2026-12-28', status: 'todo', deletedAt: null }, today), false);
  assert.equal(isTaskOverdue({ taskDate: '2026-12-29', status: 'todo', deletedAt: null }, today), false);
});

test('recurring date computation handles daily, weekly, and monthly month-end clamping', () => {
  assert.equal(computeNextRecurrenceDate('2026-12-28', 'daily'), '2026-12-29');
  assert.equal(computeNextRecurrenceDate('2026-12-28', 'weekly'), '2027-01-04');
  assert.equal(computeNextRecurrenceDate('2026-01-31', 'monthly', 31), '2026-02-28');
  assert.equal(computeNextRecurrenceDate('2026-02-28', 'monthly', 31), '2026-03-31');
  assert.equal(computeNextRecurrenceDate('2028-01-31', 'monthly', 31), '2028-02-29'); // leap year
  assert.equal(computeNextRecurrenceDate('2026-12-28', 'none'), null);
});

test('recurring materialization never produces duplicates across repeated runs', () => {
  const existingKeys = new Set<string>();
  const template = {
    id: 10,
    taskDate: '2026-12-25',
    recurrenceRule: 'daily' as const,
    parentTaskId: null,
    deletedAt: null,
  };

  const firstRun = materializeRecurringDates(template, existingKeys, '2026-12-28');
  assert.deepEqual(
    firstRun.map((i) => i.taskDate),
    ['2026-12-26', '2026-12-27', '2026-12-28'],
  );
  assert.equal(firstRun[0].instanceKey, buildRecurrenceInstanceKey(10, '2026-12-26'));

  // Second run with the same keys yields zero duplicates.
  const secondRun = materializeRecurringDates(template, existingKeys, '2026-12-28');
  assert.equal(secondRun.length, 0);

  // Deleted template or child task never generates new occurrences.
  assert.equal(
    materializeRecurringDates({ ...template, deletedAt: '2026-12-26T00:00:00Z' }, new Set(), '2026-12-28').length,
    0,
  );
  assert.equal(
    materializeRecurringDates({ ...template, parentTaskId: 1 }, new Set(), '2026-12-28').length,
    0,
  );
});

test('postpone guard and sorting prioritize urgent tasks and earliest due time', () => {
  assert.equal(canPostponeTask({ status: 'todo', deletedAt: null }), true);
  assert.equal(canPostponeTask({ status: 'in_progress', deletedAt: null }), true);
  assert.equal(canPostponeTask({ status: 'done', deletedAt: null }), false);
  assert.equal(canPostponeTask({ status: 'cancelled', deletedAt: null }), false);
  assert.equal(canPostponeTask({ status: 'todo', deletedAt: '2026-12-28T00:00:00Z' }), false);

  const base: TaskItem = {
    id: 1,
    title: 't',
    notes: '',
    taskDate: '2026-12-28',
    dueTime: null,
    priority: 'normal',
    category: 'general',
    status: 'todo',
    assigneeUserId: null,
    assigneeName: null,
    completionNote: '',
    linkedOrderId: null,
    recurrenceRule: 'none',
    parentTaskId: null,
    postponeCount: 0,
    source: 'manual',
    completedAt: null,
    deletedAt: null,
    createdBy: 1,
    createdByName: 'admin',
    createdAt: '',
    updatedAt: '',
  };

  const sorted = sortTasksByPriorityAndDate([
    { ...base, id: 1, priority: 'low', dueTime: '09:00' },
    { ...base, id: 2, priority: 'urgent', dueTime: '14:00' },
    { ...base, id: 3, priority: 'urgent', dueTime: '10:00' },
    { ...base, id: 4, priority: 'high', dueTime: null },
  ]);
  assert.deepEqual(
    sorted.map((t) => t.id),
    [3, 2, 4, 1],
  );
});

test('idempotency registry returns cached response scoped by actor and key', () => {
  const reg = createIdempotencyRegistry();
  let calls = 0;

  const r1 = reg.execute('k1', 'user1', () => ({ count: ++calls }));
  const r2 = reg.execute('k1', 'user1', () => ({ count: ++calls }));
  const r3 = reg.execute('k1', 'user2', () => ({ count: ++calls }));

  assert.equal(r1.deduplicated, false);
  assert.equal(r2.deduplicated, true);
  assert.equal(r2.result.count, 1);
  assert.equal(r3.deduplicated, false);
  assert.equal(r3.result.count, 2);
});
