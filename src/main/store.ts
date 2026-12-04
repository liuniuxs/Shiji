import { randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { BODY_LIMIT, TITLE_LIMIT, defaults } from '../shared.ts';
import { isThemeId } from '../themes.ts';
import type { Backup, CaptureReminder, NewTask, Note, Settings, Snapshot, Task, TaskChange } from '../shared.ts';

const visibleTask = '(tasks.noteId IS NULL OR EXISTS (SELECT 1 FROM notes WHERE notes.id = tasks.noteId AND notes.deletedAt IS NULL))';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function requireText(value: unknown, limit: number, label: string): string {
  if (typeof value !== 'string' || value.length > limit) throw new Error(`${label}格式有误或超出长度限制。`);
  return value;
}

function timestamp(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 8_640_000_000_000_000) {
    throw new Error('时间格式有误。');
  }
  return value;
}

function optionalTimestamp(value: unknown) { return value === null ? null : timestamp(value); }

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('数据格式有误。');
  return value as Record<string, unknown>;
}

function identifier(value: unknown) {
  if (typeof value !== 'string' || !uuid.test(value)) throw new Error('记录编号有误。');
  return value;
}

function newRevision() { return randomBytes(6).readUIntBE(0, 6); }

export function validateSettings(input: unknown): Settings {
  const value = record(input);
  const hotkey = requireText(value.hotkey, 50, '快捷键').trim();
  if (!/^(?:(?:Ctrl|Control|Alt|Shift|Super)\+){1,4}(?:[A-Z0-9]|Space|F(?:[1-9]|1[0-2]))$/i.test(hotkey)) {
    throw new Error('请输入带修饰键的快捷键，例如 Ctrl+Alt+N。');
  }
  const modifiers = hotkey.toLowerCase().replace(/^control\+|\+control\+/g, (part) => part.replace('control', 'ctrl')).split('+').slice(0, -1);
  if (new Set(modifiers).size !== modifiers.length) throw new Error('快捷键包含重复的修饰键。');
  const morningHour = value.morningHour;
  if (typeof morningHour !== 'number' || !Number.isInteger(morningHour) || morningHour < 0 || morningHour > 23 ||
    typeof value.hidePreview !== 'boolean' || typeof value.autoLaunch !== 'boolean') throw new Error('偏好设置格式有误。');
  const closeBehavior = value.closeBehavior === undefined ? defaults.closeBehavior : value.closeBehavior;
  if (closeBehavior !== 'ask' && closeBehavior !== 'minimize' && closeBehavior !== 'quit') throw new Error('关闭窗口的设置格式有误。');
  const theme = value.theme === undefined ? defaults.theme : value.theme;
  if (!isThemeId(theme)) throw new Error('无法识别这个配色主题。');
  return { hotkey, morningHour, hidePreview: value.hidePreview, autoLaunch: value.autoLaunch, closeBehavior, theme };
}

function validateBackup(input: unknown): Backup {
  const data = record(input);
  if (data.format !== 'shiji-backup' || data.version !== 1 || !Array.isArray(data.notes) || !Array.isArray(data.tasks)) throw new Error('此文件不是可读取的拾记备份。');
  const notes = data.notes.map((item): Note => {
    const note = record(item);
    return { id: identifier(note.id), title: requireText(note.title, TITLE_LIMIT, '标题'), body: requireText(note.body, BODY_LIMIT, '正文'),
      createdAt: timestamp(note.createdAt), updatedAt: timestamp(note.updatedAt), deletedAt: optionalTimestamp(note.deletedAt) };
  });
  const noteIds = new Set(notes.map(({ id }) => id));
  const tasks = data.tasks.map((item): Task => {
    const task = record(item);
    const noteId = task.noteId === null ? null : identifier(task.noteId);
    if (noteId !== null && !noteIds.has(noteId)) throw new Error('备份包含找不到原文的任务。');
    const offset = task.offset === null ? null : timestamp(task.offset);
    const quote = requireText(task.quote, BODY_LIMIT, '引用');
    const title = requireText(task.title, TITLE_LIMIT, '任务标题');
    if (!title.trim() || offset !== null && (offset > BODY_LIMIT || !quote.trim() || noteId === null) || offset === null && quote) {
      throw new Error('备份的任务内容格式有误。');
    }
    timestamp(task.revision);
    return { id: identifier(task.id), noteId, title, quote, offset, dueAt: timestamp(task.dueAt), revision: newRevision(),
      notifiedAt: optionalTimestamp(task.notifiedAt), completedAt: optionalTimestamp(task.completedAt) };
  });
  if (noteIds.size !== notes.length || new Set(tasks.map(({ id }) => id)).size !== tasks.length) throw new Error('备份包含重复的记录。');
  return { format: 'shiji-backup', version: 1, notes, tasks, settings: validateSettings(data.settings), draft: requireText(data.draft, BODY_LIMIT, '草稿') };
}

export class Store {
  private readonly db: DatabaseSync;
  private closed = false;

  constructor(path: string) {
    this.db = new DatabaseSync(path, { enableForeignKeyConstraints: true });
    this.db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL,
        createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, deletedAt INTEGER
      ) STRICT;
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY, noteId TEXT REFERENCES notes(id), title TEXT NOT NULL, quote TEXT NOT NULL,
        offset INTEGER, dueAt INTEGER NOT NULL, revision INTEGER NOT NULL, notifiedAt INTEGER, completedAt INTEGER
      ) STRICT;
      CREATE INDEX IF NOT EXISTS tasks_due ON tasks(dueAt) WHERE completedAt IS NULL AND notifiedAt IS NULL;
      CREATE INDEX IF NOT EXISTS tasks_note ON tasks(noteId);
      CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;`);
  }

  close() {
    if (this.closed) return;
    this.db.close();
    this.closed = true;
  }

  private transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  private value(key: string): string | undefined {
    return this.db.prepare('SELECT value FROM metadata WHERE key = ?').get(key)?.value as string | undefined;
  }

  private setValue(key: string, value: string) {
    this.db.prepare('INSERT INTO metadata (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  draft() { return this.value('draft') ?? ''; }
  saveDraft(value: string) { this.setValue('draft', requireText(value, BODY_LIMIT, '草稿')); }

  settings(): Settings {
    const raw = this.value('settings');
    const settings = { ...defaults, ...(raw ? JSON.parse(raw) : {}) };
    if (!isThemeId(settings.theme)) settings.theme = defaults.theme;
    return settings;
  }

  updateSettings(input: Settings): Settings {
    const value = validateSettings(input);
    this.setValue('settings', JSON.stringify(value));
    return value;
  }

  snapshot(): Snapshot {
    const notes = this.db.prepare('SELECT * FROM notes ORDER BY updatedAt DESC, id').all() as unknown as Note[];
    const tasks = this.db.prepare('SELECT * FROM tasks ORDER BY dueAt, id').all() as unknown as Task[];
    return { notes: notes.map((note) => ({ ...note })), tasks: tasks.map((task) => ({ ...task })), settings: this.settings() };
  }

  private insertNote(note: Note) {
    this.db.prepare('INSERT INTO notes (id, title, body, createdAt, updatedAt, deletedAt) VALUES (?, ?, ?, ?, ?, ?)')
      .run(note.id, note.title, note.body, note.createdAt, note.updatedAt, note.deletedAt);
  }

  capture(text: string, reminder?: CaptureReminder): Note {
    const body = requireText(text, BODY_LIMIT, '正文');
    if (!body.trim()) throw new Error('先写一点内容再保存。');
    const now = Date.now();
    const note: Note = { id: randomUUID(), title: '', body, createdAt: now, updatedAt: now, deletedAt: null };
    return this.transaction(() => {
      this.insertNote(note);
      if (reminder) this.createTask({ noteId: note.id, start: reminder.start, end: reminder.end, dueAt: reminder.dueAt });
      this.saveDraft('');
      return note;
    });
  }

  note(id: string): Note | null {
    const row = this.db.prepare('SELECT * FROM notes WHERE id = ?').get(identifier(id));
    return row ? { ...row } as unknown as Note : null;
  }

  updateNote(id: string, title: string, body: string, createIfMissing = false): Note {
    const note = this.note(id);
    if (note ? note.deletedAt !== null : !createIfMissing) throw new Error('这条笔记已移至回收站。');
    const cleanTitle = requireText(title, TITLE_LIMIT, '标题');
    const content = requireText(body, BODY_LIMIT, '正文');
    if (!note) {
      if (!cleanTitle.trim() && !content.trim()) throw new Error('先写一点内容再保存。');
      const now = Date.now();
      const created = { id, title: cleanTitle, body: content, createdAt: now, updatedAt: now, deletedAt: null };
      this.insertNote(created);
      return created;
    }
    if (note.title === cleanTitle && note.body === content) return note;
    const updated = { ...note, title: cleanTitle, body: content, updatedAt: Date.now() };
    this.db.prepare('UPDATE notes SET title = ?, body = ?, updatedAt = ? WHERE id = ?').run(cleanTitle, content, updated.updatedAt, id);
    return updated;
  }

  setTrashed(id: string, deleted: boolean) {
    if (typeof deleted !== 'boolean') throw new Error('笔记状态有误。');
    const noteId = identifier(id);
    const now = Date.now();
    this.transaction(() => {
      this.db.prepare('UPDATE notes SET deletedAt = ?, updatedAt = ? WHERE id = ?').run(deleted ? now : null, now, noteId);
      if (deleted) this.db.prepare('UPDATE tasks SET revision = revision + 1 WHERE noteId = ?').run(noteId);
    });
  }

  private insertTask(task: Task) {
    this.db.prepare('INSERT INTO tasks (id, noteId, title, quote, offset, dueAt, revision, notifiedAt, completedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(task.id, task.noteId, task.title, task.quote, task.offset, task.dueAt, task.revision, task.notifiedAt, task.completedAt);
  }

  createTask(input: NewTask): Task {
    record(input);
    let quote = '';
    let offset: number | null = null;
    let noteId: string | null = null;
    if ('noteId' in input) {
      const source = this.note(input.noteId);
      if (!source || source.deletedAt !== null) throw new Error('找不到这条笔记。');
      if (!Number.isInteger(input.start) || !Number.isInteger(input.end) || input.start < 0 || input.end > source.body.length ||
        input.end <= input.start || !source.body.slice(input.start, input.end).trim()) throw new Error('请在正文中选择要提醒的内容。');
      quote = source.body.slice(input.start, input.end);
      offset = input.start;
      noteId = source.id;
    }
    const title = (input.title === undefined ? quote.trim().replace(/\s+/g, ' ').slice(0, TITLE_LIMIT) : requireText(input.title, TITLE_LIMIT, '任务标题').trim());
    if (!title) throw new Error('请输入待办事项。');
    const task: Task = { id: randomUUID(), noteId, title, quote, offset, dueAt: timestamp(input.dueAt), revision: newRevision(), notifiedAt: null, completedAt: null };
    this.insertTask(task);
    return task;
  }

  task(id: string): Task | null {
    const row = this.db.prepare(`SELECT * FROM tasks WHERE id = ? AND ${visibleTask}`).get(identifier(id));
    return row ? { ...row } as unknown as Task : null;
  }

  changeTask(id: string, revision: number, change: TaskChange): Task | null {
    const task = this.task(id);
    if (!task || task.revision !== timestamp(revision)) return null;
    record(change);
    if (task.completedAt !== null && change.kind !== 'reopen') return null;
    if (task.completedAt === null && change.kind === 'reopen') return null;
    if (change.kind !== 'complete' && change.kind !== 'reopen' && change.kind !== 'schedule') throw new Error('任务操作有误。');
    const updated = { ...task, revision: task.revision + 1, notifiedAt: null,
      dueAt: change.kind === 'schedule' ? timestamp(change.dueAt) : task.dueAt,
      completedAt: change.kind === 'complete' ? Date.now() : null };
    this.db.prepare('UPDATE tasks SET revision = ?, dueAt = ?, completedAt = ?, notifiedAt = NULL WHERE id = ?')
      .run(updated.revision, updated.dueAt, updated.completedAt, id);
    return updated;
  }

  due(now: number, limit = 25): Task[] {
    return this.db.prepare(`SELECT * FROM tasks WHERE dueAt <= ? AND completedAt IS NULL AND notifiedAt IS NULL AND ${visibleTask}
      ORDER BY dueAt, id LIMIT ?`).all(timestamp(now), limit).map((row) => ({ ...row })) as unknown as Task[];
  }

  markNotified(id: string, revision: number, now: number): boolean {
    return this.db.prepare(`UPDATE tasks SET notifiedAt = ? WHERE id = ? AND revision = ? AND notifiedAt IS NULL AND completedAt IS NULL AND ${visibleTask}`)
      .run(timestamp(now), identifier(id), timestamp(revision)).changes === 1;
  }

  clearNotification(id: string, revision: number, notifiedAt: number): boolean {
    return this.db.prepare('UPDATE tasks SET notifiedAt = NULL WHERE id = ? AND revision = ? AND notifiedAt = ?')
      .run(identifier(id), timestamp(revision), timestamp(notifiedAt)).changes === 1;
  }

  backup(): Backup { return { ...this.snapshot(), format: 'shiji-backup', version: 1, draft: this.draft() }; }

  restore(input: unknown): void {
    const backup = validateBackup(input);
    this.transaction(() => {
      this.db.exec('DELETE FROM tasks; DELETE FROM notes;');
      for (const note of backup.notes) this.insertNote(note);
      for (const task of backup.tasks) this.insertTask(task);
      this.updateSettings(backup.settings);
      this.saveDraft(backup.draft);
    });
  }
}