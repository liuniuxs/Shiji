import { useState } from 'react';
import type { ReactNode } from 'react';
import { Bell, CalendarClock, ChevronDown, Clock3, Minus, Square, Sun, X } from 'lucide-react';
import { nextDay, noteTitle, startOfDay } from '../shared';
import type { Note, Selection } from '../shared';
import logo from '../../assets/icon.png';

export const api = window.desktop;
export const keys = (event: { nativeEvent: KeyboardEvent }) => !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229;
export function message(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}

export function AppLogo({ size = 34 }: { size?: number }) { return <img className="app-logo" alt="" width={size} height={size} src={logo} />; }

export function WindowControls({ small }: { small?: boolean }) {
  const closeLabel = small ? '隐藏速记' : '关闭拾记';
  return <div className="window-controls">
    {!small && <><button aria-label="最小化" title="最小化并显示悬浮球" onClick={() => void api.minimize()}><Minus size={15} /></button>
      <button aria-label="切换最大化" onClick={() => void api.maximize()}><Square size={12} /></button></>}
    <button className="window-close" aria-label={closeLabel} title={closeLabel} onClick={() => void (small ? api.hide() : api.requestClose())}><X size={17} /></button>
  </div>;
}

export function formatDate(time: number, now = Date.now()) {
  const date = new Date(time);
  const clock = Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
  const start = startOfDay(now);
  if (time >= start && time < nextDay(now)) return `今天 ${clock}`;
  if (time >= nextDay(now) && time < nextDay(nextDay(now))) return `明天 ${clock}`;
  const format = new Intl.DateTimeFormat('zh-CN', { year: date.getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric', month: 'short', day: 'numeric' });
  return `${format.format(date)} ${clock}`;
}

export function formatShort(time: number) {
  const now = Date.now();
  if (time >= startOfDay(now) && time < nextDay(now)) return new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }).format(time);
  return new Intl.DateTimeFormat('zh-CN', { year: new Date(time).getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric', month: 'numeric', day: 'numeric' }).format(time);
}

export function noteExcerpt(note: Pick<Note, 'title' | 'body'>) {
  const lines = note.body.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const excerpt = lines.slice(note.title.trim() ? 0 : 1).join(' ') || lines[0];
  return excerpt === noteTitle(note) ? undefined : excerpt;
}

export function selectionOrLine(input: HTMLTextAreaElement | null, body: string): Selection | null {
  const start = input?.selectionStart ?? 0;
  const end = input?.selectionEnd ?? start;
  if (start !== end && body.slice(start, end).trim()) return { start, end };
  const rows = body.split('\n');
  let offset = 0;
  let first: Selection | null = null;
  for (const row of rows) {
    const last = offset + row.length;
    if (row.trim()) {
      const trimmed = { start: offset + row.length - row.trimStart().length, end: offset + row.trimEnd().length };
      first ??= trimmed;
      if (start >= offset && start <= last) return trimmed;
    }
    offset = last + 1;
  }
  return first;
}

export function ReminderPicker({ morningHour, onChoose, onCancel, initial }: { morningHour: number; onChoose: (date: number) => void; onCancel: () => void; initial?: number }) {
  const [custom, setCustom] = useState(initial !== undefined);
  const [date, setDate] = useState(initial !== undefined ? localInput(initial) : localInput(Date.now() + 3600_000));
  const [invalid, setInvalid] = useState(false);
  const chooseCustom = () => {
    const value = new Date(date).getTime();
    if (!Number.isFinite(value) || value <= Date.now()) { setInvalid(true); return; }
    onChoose(value);
  };
  return <div className="time-picker" role="dialog" aria-label="设置提醒时间">
    <div className="picker-head"><b><Bell size={16} /> 提醒时间</b><button className="icon-button" aria-label="取消设置提醒" onClick={onCancel}><X size={16} /></button></div>
    <button className="picker-option" onClick={() => onChoose(Date.now() + 3600_000)}><Clock3 size={16} /><span>1 小时后</span></button>
    <button className="picker-option" onClick={() => onChoose(nextDay(Date.now(), morningHour))}><Sun size={16} /><span>明天早上</span><small>{String(morningHour).padStart(2, '0')}:00</small></button>
    <button className="picker-option" aria-expanded={custom} onClick={() => setCustom(!custom)}><CalendarClock size={16} /><span>自定义时间</span><ChevronDown size={15} /></button>
    {custom && <div className="custom-time">
      <input type="datetime-local" aria-label="提醒日期和时间" value={date} onChange={(event) => { setDate(event.currentTarget.value); setInvalid(false); }} onKeyDown={(event) => { if (event.key === 'Enter') chooseCustom(); }} />
      <button className="primary compact" onClick={chooseCustom}>应用</button>
      {invalid && <div role="alert" className="form-error">请选择一个将来的时间。</div>}
    </div>}
  </div>;
}

function localInput(time: number) {
  const date = new Date(time);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return <div className="empty-state"><div className="empty-icon">{icon}</div><h2>{title}</h2>{children}</div>;
}