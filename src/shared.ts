export interface Note {
  id: string;
  title: string;
  body: string;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface Task {
  id: string;
  noteId: string | null;
  title: string;
  quote: string;
  offset: number | null;
  dueAt: number;
  revision: number;
  notifiedAt: number | null;
  completedAt: number | null;
}

export interface Selection { start: number; end: number }
export interface CaptureReminder extends Selection { dueAt: number }
export type NewTask = { title: string; dueAt: number } | ({ noteId: string; title?: string } & CaptureReminder);
export type TaskChange = { kind: 'complete' } | { kind: 'reopen' } | { kind: 'schedule'; dueAt: number };

export type CloseAction = 'minimize' | 'quit';
export type CloseBehavior = 'ask' | CloseAction;

export interface Settings {
  hotkey: string;
  morningHour: number;
  hidePreview: boolean;
  autoLaunch: boolean;
  closeBehavior: CloseBehavior;
}

export interface Snapshot { notes: Note[]; tasks: Task[]; settings: Settings }
export interface Backup extends Snapshot { format: 'shiji-backup'; version: 1; draft: string }
export interface Runtime { version: string; hotkeyActive: boolean; nativeActions: boolean; notificationStatus: 'ready' | 'unavailable' | 'error' }
export interface OpenTarget { newNote?: true; noteId?: string; taskId?: string; view?: 'today' | 'notes' }
export interface MarkdownExport { count: number; folder: string }

export const defaults: Settings = { hotkey: 'Ctrl+Alt+N', morningHour: 9, hidePreview: false, autoLaunch: false, closeBehavior: 'ask' };
export const BODY_LIMIT = 250_000;
export const TITLE_LIMIT = 160;
export const SNOOZE_MS = 10 * 60 * 1000;

export const authorLinks = {
  website: 'http://knowledgebook.cn',
  github: 'https://github.com/liuniuxs',
} as const;
export type AuthorLink = keyof typeof authorLinks;

export const channels = {
  snapshot: 'shiji:snapshot', runtime: 'shiji:runtime', ready: 'shiji:ready',
  draft: 'shiji:draft', saveDraft: 'shiji:save-draft', capture: 'shiji:capture',
  updateNote: 'shiji:update-note', trash: 'shiji:trash', createTask: 'shiji:create-task', changeTask: 'shiji:change-task',
  settings: 'shiji:settings', backup: 'shiji:backup', restore: 'shiji:restore', export: 'shiji:export',
  floatingClick: 'shiji:floating-click', hide: 'shiji:hide', showMain: 'shiji:show-main', minimize: 'shiji:minimize',
  requestClose: 'shiji:request-close', closeRequested: 'shiji:close-requested', finishClose: 'shiji:finish-close',
  maximize: 'shiji:maximize', quit: 'shiji:quit', openData: 'shiji:open-data', openAuthorLink: 'shiji:open-author-link',
  changed: 'shiji:changed', runtimeChanged: 'shiji:runtime-changed', target: 'shiji:target',
  captureFocus: 'shiji:capture-focus', tick: 'shiji:tick', draftRestored: 'shiji:draft-restored',
} as const;

export interface DesktopAPI {
  snapshot(): Promise<Snapshot>;
  runtime(): Promise<Runtime>;
  ready(): Promise<void>;
  draft(): Promise<string>;
  saveDraft(text: string): Promise<void>;
  capture(text: string, reminder?: CaptureReminder): Promise<Note>;
  updateNote(id: string, title: string, body: string, createIfMissing?: boolean): Promise<Note>;
  trash(id: string, deleted: boolean): Promise<void>;
  createTask(input: NewTask): Promise<Task>;
  changeTask(id: string, revision: number, change: TaskChange): Promise<Task | null>;
  settings(value: Settings): Promise<Settings>;
  backup(): Promise<boolean>;
  restore(): Promise<boolean>;
  exportMarkdown(): Promise<MarkdownExport | null>;
  hide(): Promise<void>;
  requestClose(): Promise<void>;
  finishClose(action: CloseAction, remember: boolean): Promise<void>;
  showMain(target?: OpenTarget): Promise<void>;
  minimize(): Promise<void>;
  maximize(): Promise<void>;
  quit(): Promise<void>;
  openData(): Promise<void>;
  openAuthorLink(link: AuthorLink): Promise<void>;
  onChanged(fn: (state: Snapshot) => void): () => void;
  onRuntimeChanged(fn: (state: Runtime) => void): () => void;
  onTarget(fn: (target: OpenTarget) => void): () => void;
  onCloseRequested(fn: (behavior: CloseBehavior) => void): () => void;
  onCaptureFocus(fn: () => void): () => void;
  onTick(fn: () => void): () => void;
  onDraftRestored(fn: (draft: string) => void): () => void;
}

export function noteTitle(note: Pick<Note, 'title' | 'body'>) {
  return note.title.trim() || note.body.split(/\r?\n/).find((line) => line.trim())?.trim().replace(/^([#>*-]\s*)+/, '').slice(0, 48) || '无标题笔记';
}

export function startOfDay(now: number) {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

export function nextDay(now: number, hours = 0) {
  const date = new Date(now);
  date.setDate(date.getDate() + 1);
  date.setHours(hours, 0, 0, 0);
  return date.getTime();
}

export function locateQuote(body: string, task: Pick<Task, 'offset' | 'quote'>): Selection | null {
  if (!task.quote || task.offset === null) return null;
  if (body.slice(task.offset, task.offset + task.quote.length) === task.quote) {
    return { start: task.offset, end: task.offset + task.quote.length };
  }
  let position = body.indexOf(task.quote);
  if (position < 0) return null;
  let closest = position;
  while (position >= 0) {
    if (Math.abs(position - task.offset) < Math.abs(closest - task.offset)) closest = position;
    if (position >= task.offset) break;
    position = body.indexOf(task.quote, position + 1);
  }
  return { start: closest, end: closest + task.quote.length };
}