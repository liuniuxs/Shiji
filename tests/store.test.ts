import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/main/store.ts';

const start = new Date(2026, 10, 30, 9).getTime();
const stores: Store[] = [];
const dirs: string[] = [];
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'shiji-test-'));
  dirs.push(dir);
  const path = join(dir, 'notes.sqlite');
  const store = new Store(path);
  stores.push(store);
  return { store, path };
}
afterEach(() => {
  stores.splice(0).forEach((store) => store.close());
  dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

test('a capture atomically persists the original Chinese selection, task and cleared draft', () => {
  const { store, path } = setup();
  const body = '按 200 套核算\n明早发新版报价';
  store.saveDraft('正在输入的草稿');
  assert.throws(() => store.capture(body, { start: 22, end: 28, dueAt: start }));
  assert.equal(store.snapshot().notes.length, 0);
  assert.equal(store.draft(), '正在输入的草稿');
  const note = store.capture(body, { start: 10, end: body.length, dueAt: start });
  assert.equal(store.draft(), '');
  store.close();
  const reopened = new Store(path);
  stores.push(reopened);
  assert.equal(reopened.snapshot().notes[0].body, body);
  const task = reopened.snapshot().tasks[0];
  assert.equal(task.id.length, 36);
  assert.equal(task.noteId, note.id);
  assert.equal(task.quote, '明早发新版报价');
  assert.equal(task.offset, 10);
});

test('inline autosave creates one note on first content and keeps a separate floating draft', () => {
  const { store } = setup();
  const id = randomUUID();
  store.saveDraft('悬浮球草稿');
  assert.throws(() => store.updateNote(id, ' ', '\n', true), /先写一点内容/);
  assert.equal(store.snapshot().notes.length, 0);
  const first = store.updateNote(id, '只写标题', '', true);
  const next = store.updateNote(id, '只写标题', '补充正文', true);
  assert.equal(next.id, first.id);
  assert.equal(next.createdAt, first.createdAt);
  assert.deepEqual(store.snapshot().notes, [next]);
  assert.equal(store.draft(), '悬浮球草稿');
  store.setTrashed(id, true);
  assert.throws(() => store.updateNote(id, '', '延迟写入', true), /已移至回收站/);
});

test('overdue event is acknowledged once per revision and stale actions cannot complete a rescheduled task', () => {
  const { store } = setup();
  const task = store.createTask({ title: '电话回访', dueAt: start });
  assert.equal(store.due(start - 1).length, 0);
  assert.equal(store.due(start + 1000)[0].id, task.id);
  assert.equal(store.markNotified(task.id, task.revision, start + 1000), true);
  assert.equal(store.markNotified(task.id, task.revision, start + 1001), false);
  assert.equal(store.due(start + 2000).length, 0);
  const changed = store.changeTask(task.id, task.revision, { kind: 'schedule', dueAt: start + 3000 });
  assert.ok(changed);
  assert.equal(store.changeTask(task.id, task.revision, { kind: 'complete' }), null);
  assert.equal(store.due(start + 2999).length, 0);
  const due = store.due(start + 3001)[0];
  assert.equal(due.revision, task.revision + 1);
  assert.ok(store.changeTask(due.id, due.revision, { kind: 'complete' })?.completedAt);
  assert.equal(store.due(start + 3002).length, 0);
});

test('deleting a note suspends linked reminders and restoring it retains task context', () => {
  const { store } = setup();
  const note = store.capture('电话回访\n发送报价');
  const first = store.createTask({ noteId: note.id, start: 0, end: 4, dueAt: start });
  const second = store.createTask({ noteId: note.id, start: 5, end: 9, dueAt: start + 1 });
  assert.equal(first.quote, '电话回访');
  assert.equal(second.quote, '发送报价');
  store.setTrashed(note.id, true);
  assert.deepEqual(store.due(start + 2000), []);
  assert.equal(store.changeTask(first.id, first.revision, { kind: 'complete' }), null);
  store.setTrashed(note.id, false);
  assert.deepEqual(store.due(start + 2000).map((task) => task.id), [first.id, second.id]);
});

test('backup round trip restores draft, deleted notes, associated tasks and settings; invalid backups preserve data', () => {
  const { store } = setup();
  const note = store.capture('会议纪要');
  store.updateNote(note.id, '客户会议', '会议纪要和后续跟进');
  store.createTask({ noteId: note.id, start: 0, end: 4, dueAt: start });
  store.setTrashed(note.id, true);
  store.saveDraft('未保存');
  store.updateSettings({ hotkey: 'Ctrl+Alt+J', morningHour: 10, hidePreview: true, autoLaunch: false, closeBehavior: 'minimize', theme: 'sage' });
  const backup = store.backup();
  const { store: target } = setup();
  target.capture('已存在的便签');
  const before = target.snapshot();
  assert.throws(() => target.restore({ ...backup, notes: [] }));
  assert.deepEqual(target.snapshot(), before);
  assert.throws(() => target.restore({ ...backup, notes: [...backup.notes, backup.notes[0]] }));
  assert.deepEqual(target.snapshot(), before);
  target.restore(backup);
  assert.deepEqual(target.snapshot().notes, store.snapshot().notes);
  const omitRevision = ({ revision, ...task }: ReturnType<Store['createTask']>) => task;
  assert.deepEqual(target.snapshot().tasks.map(omitRevision), store.snapshot().tasks.map(omitRevision));
  assert.deepEqual(target.snapshot().settings, store.snapshot().settings);
  assert.equal(target.draft(), '未保存');
});

test('older settings default to classic and invalid theme IDs cannot replace settings', () => {
  const { store } = setup();
  const backup = store.backup();
  const oldSettings = { hotkey: 'Ctrl+Alt+J', morningHour: 10, hidePreview: true, autoLaunch: false };
  assert.equal(store.settings().theme, 'classic');
  store.restore({ ...backup, settings: oldSettings });
  assert.deepEqual(store.settings(), { ...oldSettings, closeBehavior: 'ask', theme: 'classic' });
  const saved = store.updateSettings({ ...store.settings(), closeBehavior: 'quit' });
  assert.equal(store.backup().settings.closeBehavior, 'quit');
  assert.throws(() => store.restore({ ...backup, settings: { ...oldSettings, closeBehavior: 'invalid' } }));
  for (const theme of ['unknown', '__proto__', null]) {
    assert.throws(() => store.restore({ ...backup, settings: { ...oldSettings, theme } }));
  }
  assert.deepEqual(store.settings(), saved);
});

test('unknown themes in a newer SQLite profile fall back to classic when reading settings', () => {
  const { store, path } = setup();
  const oldSettings = { ...store.settings(), hotkey: 'Ctrl+Alt+J' };
  const db = new DatabaseSync(path);
  try {
    db.prepare('INSERT INTO metadata (key, value) VALUES (?, ?)').run('settings', JSON.stringify({ ...oldSettings, theme: 'future-palette' }));
  } finally { db.close(); }
  assert.deepEqual(store.settings(), oldSettings);
  assert.doesNotThrow(() => store.restore(store.backup()));
  assert.equal(store.updateSettings({ ...store.settings(), morningHour: 10 }).morningHour, 10);
});

test('changing or restoring a task never reuses old action tokens', () => {
  const { store } = setup();
  const task = store.createTask({ title: '签批', dueAt: start });
  const backup = store.backup();
  store.restore(backup);
  const restored = store.snapshot().tasks[0];
  assert.notEqual(restored.revision, task.revision);
  assert.equal(store.changeTask(task.id, task.revision, { kind: 'complete' }), null);
});
test('a late delivery failure clears only the matching reminder attempt for retry', () => {
  const { store } = setup();
  const task = store.createTask({ title: '重试提醒', dueAt: start });
  assert.equal(store.markNotified(task.id, task.revision, start + 1), true);
  assert.equal(store.clearNotification(task.id, task.revision, start + 2), false);
  assert.equal(store.clearNotification(task.id, task.revision, start + 1), true);
  assert.equal(store.due(start + 2)[0].id, task.id);
  const changed = store.changeTask(task.id, task.revision, { kind: 'schedule', dueAt: start + 3 })!;
  assert.equal(store.markNotified(changed.id, changed.revision, start + 4), true);
  assert.equal(store.clearNotification(task.id, task.revision, start + 4), false);
  assert.equal(store.due(start + 5).length, 0);
});

test('a failed task invalidation rolls back trashing the source note', () => {
  const { store, path } = setup();
  const note = store.capture('邮件确认');
  const task = store.createTask({ noteId: note.id, start: 0, end: 4, dueAt: start });
  const other = new DatabaseSync(path);
  other.exec("CREATE TRIGGER reject_task_change BEFORE UPDATE ON tasks BEGIN SELECT RAISE(ABORT, 'test'); END;");
  other.close();
  assert.throws(() => store.setTrashed(note.id, true), /test/);
  assert.equal(store.note(note.id)?.deletedAt, null);
  assert.equal(store.due(start)[0].revision, task.revision);
});

test('a collection above the old note limit survives its own backup', () => {
  const { store } = setup();
  const backup = store.backup();
  for (let i = 0; i < 20_001; i++) backup.notes.push({ id: `aaaaaaaa-aaaa-aaaa-aaaa-${i.toString(16).padStart(12, '0')}`, title: '笔记', body: '', createdAt: i, updatedAt: i, deletedAt: null });
  store.restore(backup);
  assert.equal(store.backup().notes.length, 20_001);
});