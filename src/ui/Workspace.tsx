import { useEffect, useRef, useState } from 'react';
import { Archive, ArrowUpRight, Bell, Circle, CircleHelp, Clock3, FileText, Inbox, Plus, Search, Settings2, ShieldCheck, StickyNote, X } from 'lucide-react';
import { defaults, nextDay, noteTitle } from '../shared';
import type { CloseAction, Note, OpenTarget, Runtime, Snapshot, Task } from '../shared';
import { api, AppLogo, Empty, formatShort, keys, message, noteExcerpt, WindowControls } from './common';
import { CloseDialog } from './CloseDialog';
import { NoteEditor } from './NoteEditor';
import { NoteTrashButton, NoteTrashDialog } from './NoteTrashDialog';
import { Settings } from './Settings';
import { TaskView } from './Tasks';

const sections = [
  { id: 'inbox', label: '最近速记', icon: Inbox }, { id: 'today', label: '今日待办', icon: Bell },
  { id: 'notes', label: '全部笔记', icon: FileText }, { id: 'trash', label: '回收站', icon: Archive },
  { id: 'settings', label: '设置', icon: Settings2 },
] as const;
type View = typeof sections[number]['id'];
const noData: Snapshot = { notes: [], tasks: [], settings: defaults };
const noRuntime: Runtime = { version: '', hotkeyActive: false, nativeActions: false, notificationStatus: 'unavailable' };
const oneWeek = 7 * 24 * 3600_000;

export function Workspace() {
  const [data, setData] = useState(noData);
  const [runtime, setRuntime] = useState(noRuntime);
  const [view, setView] = useState<View>('inbox');
  const [selected, setSelected] = useState<string>();
  const [draft, setDraft] = useState<Note>();
  const [trashTarget, setTrashTarget] = useState<Note>();
  const [focusTask, setFocusTask] = useState<{ id: string; sequence: number }>();
  const [query, setQuery] = useState('');
  const [now, setNow] = useState(Date.now);
  const [epoch, setEpoch] = useState(0);
  const [error, setError] = useState('');
  const [closePromptOpen, setClosePromptOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const closeInProgress = useRef(false);
  const flushEditor = useRef<() => Promise<void>>(null);
  const search = useRef<HTMLInputElement>(null);
  const targetSequence = useRef(0);

  function startNote() {
    const createdAt = Date.now();
    const id = crypto.randomUUID();
    setDraft({ id, title: '', body: '', createdAt, updatedAt: createdAt, deletedAt: null });
    setSelected(id);
    setView((current) => current === 'notes' ? 'notes' : 'inbox');
    setQuery('');
    setFocusTask(undefined);
  }

  function openTarget(target: OpenTarget) {
    if (target.newNote) { startNote(); return; }
    setDraft(undefined);
    setQuery('');
    if (target.noteId) { setSelected(target.noteId); setView('notes'); }
    else if (target.view) { setSelected(undefined); setView(target.view); }
    else { setView('today'); }
    setFocusTask(target.taskId ? { id: target.taskId, sequence: ++targetSequence.current } : undefined);
  }

  async function finishClose(action: CloseAction, remember = false) {
    if (closeInProgress.current) return;
    closeInProgress.current = true;
    setClosing(true);
    setError('');
    try {
      await flushEditor.current?.();
      await api.finishClose(action, remember);
    } catch (issue) {
      setError('关闭操作未完成。' + message(issue));
      if (action === 'quit' && document.hidden) await api.showMain();
    } finally {
      closeInProgress.current = false;
      setClosing(false);
      setClosePromptOpen(false);
    }
  }

  useEffect(() => {
    const unsubscribe = api.onCloseRequested((behavior) => {
      if (closeInProgress.current) return;
      if (behavior === 'ask') setClosePromptOpen(true);
      else void finishClose(behavior);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    const dispose = [api.onChanged(setData), api.onRuntimeChanged(setRuntime), api.onTarget(openTarget), api.onTick(() => setNow(Date.now()))];
    void Promise.all([api.snapshot(), api.runtime()]).then(([snapshot, status]) => { setData(snapshot); setRuntime(status); return api.ready(); }).catch((issue) => setError(message(issue)));
    return () => dispose.forEach((unsubscribe) => unsubscribe());
  }, []);

  const activeNotes = data.notes.filter((note) => note.deletedAt === null);
  const recent = activeNotes.filter((note) => note.createdAt > now - oneWeek);
  const trash = data.notes.filter((note) => note.deletedAt !== null);
  const activeIds = new Set(activeNotes.map((note) => note.id));
  const tasks = data.tasks.filter((task) => task.noteId === null || activeIds.has(task.noteId));
  const todayCount = tasks.filter((task) => task.completedAt === null && task.dueAt < nextDay(now)).length;
  const matches = query.trim().normalize('NFKC').toLocaleLowerCase();
  const visible = matches ? activeNotes.filter((note) => `${note.title}\n${note.body}`.normalize('NFKC').toLocaleLowerCase().includes(matches)) : view === 'trash' ? trash : view === 'inbox' ? recent : activeNotes;
  const selectedDraft = !matches && draft?.id === selected ? draft : undefined;
  const note = visible.find((item) => item.id === selected) ?? selectedDraft ?? visible[0];
  const noteTasks = note ? data.tasks.filter((task) => task.noteId === note.id) : [];
  const hasSplit = !!matches || view === 'notes' || view === 'inbox' || view === 'trash';
  const current = sections.find((section) => section.id === view)!;
  const currentLabel = matches ? '搜索笔记' : current.label;
  const count = (id: View) => ({ inbox: recent.length, today: todayCount, notes: activeNotes.length, trash: trash.length, settings: 0 })[id];

  function navigate(id: View) { setView(id); setQuery(''); setDraft(undefined); setSelected(undefined); setFocusTask(undefined); }
  function openFromTask(task: Task) { openTarget({ noteId: task.noteId ?? undefined, taskId: task.id, view: task.noteId ? 'notes' : 'today' }); }

  return <div className="workspace" onKeyDown={(event) => {
    if (closePromptOpen || !keys(event) || !(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key === 'k' || key === 'f') { event.preventDefault(); search.current?.focus(); search.current?.select(); }
    if (key === 'n') { event.preventDefault(); startNote(); }
  }}>
    <aside className="sidebar">
      <div className="brand drag"><AppLogo size={34} /><b>拾记</b></div>
      <button className="primary new-note" onClick={startNote}><Plus size={19} /> 记一条 <kbd>Ctrl N</kbd></button>
      <nav aria-label="主导航">
        {sections.slice(0, -1).map((section) => <button key={section.id} className={`nav-button ${view === section.id && !matches ? 'selected' : ''}`} aria-current={view === section.id && !matches ? 'page' : undefined} onClick={() => navigate(section.id)}>
          <section.icon size={18} strokeWidth={1.8} /><span>{section.label}</span>{count(section.id) > 0 && <small className={section.id === 'today' ? 'number-badge' : ''}>{count(section.id)}</small>}
        </button>)}
      </nav>
      <div className="sidebar-bottom"><button className={`nav-button ${view === 'settings' && !matches ? 'selected' : ''}`} aria-current={view === 'settings' && !matches ? 'page' : undefined} onClick={() => navigate('settings')}><Settings2 size={18} /><span>设置</span></button>
        <div className="local-status"><div className="local-icon"><ShieldCheck size={17} /></div><div><b>本地存储</b><span>{runtime.hotkeyActive ? data.settings.hotkey : '可从托盘速记'}</span></div></div>
      </div>
    </aside>
    <main className="main-area">
      <div className="topbar drag">
        <div className="topbar-right"><div className="global-search"><Search size={16} /><input aria-label="搜索笔记" ref={search} value={query} placeholder="搜索笔记" onChange={(event) => { setQuery(event.currentTarget.value); setFocusTask(undefined); }} onKeyDown={(event) => { if (event.key === 'Escape') { setQuery(''); search.current?.blur(); } }} />
          {query ? <button aria-label="清除搜索" onClick={() => { setQuery(''); search.current?.focus(); }}><X size={14} /></button> : <kbd>Ctrl K</kbd>}</div><WindowControls /></div>
      </div>
      {error && <div role="alert" className="feedback feedback-error">{error}</div>}
      {runtime.notificationStatus === 'error' && view === 'today' && <div role="status" className="runtime-banner"><CircleHelp size={16} />Windows 通知暂未送出，仍可在这里处理到期事项。</div>}
      {hasSplit ? <div className="split-view">
        <div className="note-list" aria-label="笔记列表">
          <div className="list-heading"><div><h1>{currentLabel}</h1><div>{visible.length} 条笔记</div></div>{view !== 'trash' && <button className="icon-button list-add" aria-label="新建速记" title="新建速记" onClick={startNote}><Plus size={19} /></button>}</div>
          <div className="list-scroll">
            {visible.map((item) => <NoteCard key={item.id} note={item} taskCount={data.tasks.filter((task) => task.noteId === item.id && task.completedAt === null).length} active={item.id === note?.id} onTrash={() => setTrashTarget(item)} onSelect={() => { setDraft(undefined); setSelected(item.id); setFocusTask(undefined); }} />)}
            {visible.length === 0 && <div className="list-empty">{matches ? '找不到匹配的笔记' : view === 'trash' ? '回收站是空的' : '笔记会显示在这里'}</div>}
          </div>
        </div>
        {note ? <NoteEditor key={`${epoch}-${note.id}-${note.deletedAt ?? ''}`} note={note} newNote={note === selectedDraft} tasks={noteTasks} morning={data.settings.morningHour} focusTask={focusTask} openTask={openFromTask} onTrash={() => setTrashTarget(note)} flushRef={flushEditor} /> : <div className="blank-editor">
          {matches ? <Empty icon={<Search size={29} />} title="找不到匹配的笔记"><p>试试笔记标题里的词，或原文中的一小段。</p></Empty> : view === 'trash' ? <Empty icon={<Archive size={29} />} title="回收站是空的" /> :
            <Empty icon={view === 'inbox' ? <StickyNote size={30} /> : <FileText size={29} />} title={view === 'inbox' ? '最近还没有速记' : '还没有笔记'}><p>记下临时想到的事，需要跟进时顺手设个提醒。</p><button className="primary" onClick={startNote}><Plus size={18} />记一条</button>
              {runtime.hotkeyActive && <div className="empty-shortcut"><kbd>{data.settings.hotkey.split('+').join(' + ')}</kbd> 可从其他应用打开笔记编辑器</div>}
            </Empty>}
        </div>}
      </div> : view === 'today' ? <TaskView tasks={tasks} morning={data.settings.morningHour} focusId={focusTask?.id} openTask={openFromTask} /> :
        <Settings initial={data.settings} runtime={runtime} onRestored={() => { setEpoch((value) => value + 1); setSelected(undefined); setFocusTask(undefined); }} />}
    </main>
    {trashTarget && <NoteTrashDialog note={trashTarget} onDismiss={() => setTrashTarget(undefined)} beforeTrash={async () => {
      if (trashTarget.id === note?.id) await flushEditor.current?.();
    }} />}
    {closePromptOpen && <CloseDialog busy={closing} onCancel={() => setClosePromptOpen(false)} onChoose={finishClose} />}
  </div>;
}

function NoteCard({ note, taskCount, active, onSelect, onTrash }: {
  note: Note; taskCount: number; active: boolean; onSelect: () => void; onTrash: () => void;
}) {
  const preview = noteExcerpt(note);
  return <div className={`note-list-row ${active ? 'active-note' : ''}`}>
    <button className="note-card" aria-selected={active} role="option" onClick={onSelect}>
      <span className="note-card-top"><b>{noteTitle(note)}</b><time dateTime={new Date(note.updatedAt).toISOString()}>{formatShort(note.updatedAt)}</time></span>
      {preview && <span className="note-card-preview">{preview}</span>}
      {!!taskCount && <span className="note-card-task"><Clock3 size={12} />{taskCount} 个待办</span>}
    </button>
    {note.deletedAt === null && <NoteTrashButton note={note} onClick={onTrash} />}
  </div>;
}