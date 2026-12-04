import { useState } from 'react';
import { ArrowUpRight, Bell, Calendar, CalendarDays, Check, ChevronDown, CircleCheck, Clock3, ListTodo, Plus, RotateCcw } from 'lucide-react';
import { nextDay, SNOOZE_MS, TITLE_LIMIT } from '../shared';
import type { Task, TaskChange } from '../shared';
import { api, Empty, formatDate, keys, message, ReminderPicker } from './common';

export function TaskRow({ task, morning, onOpen, linkedView }: { task: Task; morning: number; onOpen: (task: Task) => void; linkedView?: boolean }) {
  const [picker, setPicker] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const done = task.completedAt !== null;
  const overdue = !done && task.dueAt <= Date.now();
  async function change(operation: TaskChange) {
    setBusy(true); setError('');
    try {
      if (!await api.changeTask(task.id, task.revision, operation)) setError('这条待办已更新，请重试。');
      setPicker(false);
    } catch (issue) { setError(message(issue)); }
    finally { setBusy(false); }
  }
  return <div className={`task-row ${done ? 'task-done' : ''}`} data-task-id={task.id}>
    <button className="task-checkbox" aria-label={done ? `重新打开 ${task.title}` : `完成 ${task.title}`} disabled={busy} onClick={() => void change({ kind: done ? 'reopen' : 'complete' })}>{done && <Check size={13} />}</button>
    <div className="task-copy"><span className="task-name">{task.title}</span><span className={`task-date ${overdue ? 'late' : ''}`}><Clock3 size={13} />{overdue ? '已到期 · ' : ''}{formatDate(task.dueAt)}</span>{error && <span className="form-error" role="alert">{error}</span>}</div>
    <div className="task-tools">
      {!linkedView && task.noteId && <button className="icon-button" aria-label={`打开原文 ${task.title}`} title="打开原文" onClick={() => onOpen(task)}><ArrowUpRight size={17} /></button>}
      {done ? <button className="icon-button" aria-label="重开待办" title="重开待办" disabled={busy} onClick={() => void change({ kind: 'reopen' })}><RotateCcw size={15} /></button> : <>
        <button className="icon-button" aria-label={`稍后 10 分钟 ${task.title}`} title="稍后 10 分钟" disabled={busy} onClick={() => void change({ kind: 'schedule', dueAt: Date.now() + SNOOZE_MS })}><Clock3 size={16} /></button>
        <div className="picker-anchor task-picker-anchor">
          <button className="icon-button" aria-label={`改期 ${task.title}`} title="改期" aria-haspopup="dialog" aria-expanded={picker} onClick={() => setPicker(!picker)}><CalendarDays size={16} /></button>
          {picker && <ReminderPicker morningHour={morning} initial={task.dueAt} onCancel={() => setPicker(false)} onChoose={(dueAt) => void change({ kind: 'schedule', dueAt })} />}
        </div>
      </>}
    </div>
  </div>;
}

export function TaskView({ tasks, morning, openTask, focusId }: { tasks: Task[]; morning: number; openTask: (task: Task) => void; focusId?: string }) {
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [due, setDue] = useState<number>();
  const [picker, setPicker] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const now = Date.now();
  const active = tasks.filter((task) => task.completedAt === null);
  const done = tasks.filter((task) => task.completedAt !== null).sort((a, b) => b.completedAt! - a.completedAt!);
  const overdue = active.filter((task) => task.dueAt <= now);
  const today = active.filter((task) => task.dueAt > now && task.dueAt < nextDay(now));
  const upcoming = active.filter((task) => task.dueAt >= nextDay(now));
  async function save() {
    if (!title.trim() || !due || busy) return;
    setBusy(true);
    try { await api.createTask({ title, dueAt: due }); setAdding(false); setDue(undefined); setTitle(''); setError(''); }
    catch (issue) { setError(message(issue)); }
    finally { setBusy(false); }
  }
  const rows = (items: Task[]) => items.map((task) => <div className={task.id === focusId ? 'target-task' : ''} key={task.id}>
    <TaskRow task={task} morning={morning} onOpen={openTask} />
  </div>);
  return <div className="full-view"><div className="view-width">
    <header className="view-heading"><div><div className="view-kicker"><CalendarDays size={16} /> {new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).format(now)}</div><h1>今日待办</h1></div>
      <button className="primary" aria-expanded={adding} onClick={() => { setAdding(!adding); setPicker(false); }}><Plus size={18} />新建待办</button></header>
    {adding && <div className="task-compose" onKeyDown={(event) => {
      if (!keys(event)) return;
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void save();
      if (event.key === 'Escape') { setAdding(false); setPicker(false); }
    }}>
      <input autoFocus aria-label="待办内容" placeholder="需要做什么？" value={title} maxLength={TITLE_LIMIT} onChange={(event) => setTitle(event.currentTarget.value)} />
      <div className="picker-anchor note-picker-anchor"><button className="outline" aria-haspopup="dialog" aria-expanded={picker} onClick={() => setPicker(!picker)}><Bell size={16} />{due ? formatDate(due) : '提醒时间'}</button>
        {picker && <ReminderPicker morningHour={morning} onCancel={() => setPicker(false)} onChoose={(date) => { setDue(date); setPicker(false); }} />}</div>
      <button className="primary" onClick={() => void save()} disabled={!title.trim() || !due || busy}>保存待办</button>
      {error && <div className="form-error" role="alert">{error}</div>}
    </div>}
    {!!overdue.length && <section className="task-group"><h2 className="late"><Clock3 size={16} /> 已到期 <span>{overdue.length}</span></h2><div className="task-stack">{rows(overdue)}</div></section>}
    {!!today.length && <section className="task-group"><h2><CalendarDays size={16} /> 今天稍后 <span>{today.length}</span></h2><div className="task-stack">{rows(today)}</div></section>}
    {!!upcoming.length && <section className="task-group"><h2><Calendar size={16} /> 未来 <span>{upcoming.length}</span></h2><div className="task-stack">{rows(upcoming)}</div></section>}
    {!active.length && <Empty icon={<ListTodo size={29} />} title="今天没有待办"><p>从笔记里设一个提醒，或直接新建待办。</p></Empty>}
    {!!done.length && <section className="task-group"><button className="done-toggle" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}><CircleCheck size={16} /> 已完成 <span>{done.length}</span><ChevronDown size={15} /></button>
      {showDone && <div className="task-stack">{rows(done)}</div>}</section>}
  </div></div>;
}