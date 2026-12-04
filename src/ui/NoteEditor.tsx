import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { Ref } from 'react';
import { Bell, Bold, Check, Eye, Heading2, List, PencilLine, RotateCcw, Trash2 } from 'lucide-react';
import { appendVoiceText, BODY_LIMIT, locateQuote, noteTitle, TITLE_LIMIT } from '../shared';
import type { Note, Selection, Task } from '../shared';
import { api, formatDate, keys, message, ReminderPicker, selectionOrLine } from './common';
import { TaskRow } from './Tasks';
import { VoiceCapture } from './VoiceCapture';

export function NoteEditor({ note, newNote, tasks, morning, focusTask, openTask, flushRef }: {
  note: Note; newNote: boolean; tasks: Task[]; morning: number; focusTask?: { id: string; sequence: number }; openTask: (task: Task) => void;
  flushRef: Ref<() => Promise<void>>;
}) {
  const [title, setTitle] = useState(note.title);
  const [body, setBody] = useState(note.body);
  const [preview, setPreview] = useState(false);
  const [picker, setPicker] = useState<Selection>();
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [confirmTrash, setConfirmTrash] = useState(false);
  const content = useRef({ title: note.title, body: note.body });
  const saved = useRef(content.current);
  const submitted = useRef(content.current);
  const persisted = useRef(!newNote);
  const pending = useRef<Promise<void>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const editor = useRef<HTMLTextAreaElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const isTrashed = note.deletedAt !== null;
  const currentFocus = tasks.find((task) => task.id === focusTask?.id);

  function flush() {
    clearTimeout(timer.current);
    timer.current = undefined;
    const next = content.current;
    if (isTrashed || next === submitted.current) return pending.current;
    if (!persisted.current && submitted.current === saved.current && !next.title.trim() && !next.body.trim()) return pending.current;
    submitted.current = next;
    setSaving(true);
    setSaveFailed(false);
    // Dispatch before switching editors. The main process writes these requests in order.
    const request = api.updateNote(note.id, next.title, next.body, !persisted.current).then(() => {
      saved.current = next;
      persisted.current = true;
    }, (error) => {
      if (submitted.current === next) {
        submitted.current = saved.current;
        setSaveFailed(true);
        setStatus(message(error));
      }
      throw error;
    }).finally(() => {
      if (pending.current === request) setSaving(false);
    });
    pending.current = request;
    return request;
  }

  useImperativeHandle(flushRef, () => flush);

  function queue(nextTitle: string, nextBody: string) {
    content.current = { title: nextTitle, body: nextBody };
    setTitle(nextTitle); setBody(nextBody); setStatus(''); setSaveFailed(false);
    if (!persisted.current && submitted.current === saved.current && (nextTitle.trim() || nextBody.trim())) {
      void flush().catch(() => {});
    } else if (timer.current === undefined) {
      timer.current = setTimeout(() => { void flush().catch(() => {}); }, 350);
    }
  }

  useEffect(() => {
    const saveOnBlur = () => { void flush().catch(() => {}); };
    const saveWhenHidden = () => { if (document.hidden) saveOnBlur(); };
    window.addEventListener('blur', saveOnBlur);
    document.addEventListener('visibilitychange', saveWhenHidden);
    return () => {
      window.removeEventListener('blur', saveOnBlur);
      document.removeEventListener('visibilitychange', saveWhenHidden);
      saveOnBlur();
    };
  }, [note.id, isTrashed]);

  useEffect(() => {
    if (!focusTask) return;
    setPreview(false);
    const selection = currentFocus ? locateQuote(content.current.body, currentFocus) : null;
    if (!selection) return;
    const frame = requestAnimationFrame(() => {
      if (!editor.current || !mirror.current) return;
      const input = editor.current;
      const measurement = mirror.current;
      measurement.style.width = `${input.clientWidth}px`;
      measurement.textContent = content.current.body.slice(0, selection.start);
      const marker = document.createElement('span');
      marker.textContent = '\u200b';
      measurement.append(marker);
      input.focus();
      input.setSelectionRange(selection.start, selection.end);
      input.scrollTop = Math.max(0, marker.offsetTop - input.clientHeight / 3);
    });
    return () => cancelAnimationFrame(frame);
  }, [focusTask?.sequence]);

  function format(kind: 'heading' | 'list' | 'bold') {
    const input = editor.current;
    if (!input) return;
    let start = input.selectionStart;
    const end = input.selectionEnd;
    if (kind !== 'bold') start = body.lastIndexOf('\n', start - 1) + 1;
    const quote = body.slice(start, end);
    const lead = kind === 'heading' ? '## ' : kind === 'list' ? '- ' : '**';
    const tail = kind === 'bold' ? '**' : '';
    const next = body.slice(0, start) + lead + quote + tail + body.slice(end);
    if (next.length > BODY_LIMIT) return;
    queue(title, next);
    requestAnimationFrame(() => { input.focus(); input.setSelectionRange(start + lead.length, end + lead.length); });
  }

  async function addReminder(dueAt: number) {
    if (!picker) return;
    const range = picker;
    try {
      await flush();
      await api.createTask({ noteId: note.id, ...range, dueAt });
      setPicker(undefined);
    } catch (error) { setStatus(message(error)); }
  }

  async function trash(deleted: boolean) {
    try { await flush(); await api.trash(note.id, deleted); setConfirmTrash(false); }
    catch (error) { setStatus(message(error)); }
  }

  const saveLabel = isTrashed ? '在回收站' : saveFailed ? '保存失败' : newNote && !title.trim() && !body.trim() ? '输入后自动保存' : saving || content.current !== saved.current ? '正在保存…' : '已保存到本机';

  return <div className="editor-pane" onKeyDown={(event) => {
    if (!keys(event)) return;
    if ((event.metaKey || event.ctrlKey) && (event.key === 'Enter' || event.key.toLowerCase() === 's')) { event.preventDefault(); void flush().catch(() => {}); }
    if (event.key === 'Escape') { setPicker(undefined); setConfirmTrash(false); }
  }}>
    <div className="editor-top">
      <span className={saveFailed ? 'saved-label save-failed' : 'saved-label'}>{saveLabel === '已保存到本机' && <Check size={14} />}{saveLabel}</span>
      {isTrashed ? <button className="outline compact" onClick={() => void trash(false)}><RotateCcw size={15} />恢复笔记</button> : !newNote && <div className="trash-anchor">
        <button className="icon-button danger-hover" aria-label="移至回收站" title="移至回收站" aria-haspopup="dialog" aria-expanded={confirmTrash} onClick={() => setConfirmTrash(!confirmTrash)}><Trash2 size={17} /></button>
        {confirmTrash && <div className="trash-pop" role="dialog" aria-label="移至回收站"><h2>移至回收站？</h2><p>关联提醒也会暂停。</p><button className="plain" onClick={() => setConfirmTrash(false)}>取消</button><button className="danger" onClick={() => void trash(true)}>移至回收站</button></div>}
      </div>}
    </div>
    <div className="editor-inner">
      <div className="note-date">{formatDate(note.createdAt)}</div>
      <input className="note-title-input" aria-label="笔记标题" placeholder={newNote ? '标题（可选）' : noteTitle({ title: '', body })} value={title} readOnly={isTrashed} maxLength={TITLE_LIMIT} onChange={(event) => queue(event.currentTarget.value, body)} onBlur={() => void flush().catch(() => {})} />
      {!isTrashed && <div className="edit-tools">
        <div className="format-tools" aria-label="编辑工具">
          <VoiceCapture disabled={preview} onText={(text) => {
            const { title: currentTitle, body: currentBody } = content.current;
            const next = appendVoiceText(currentBody, text);
            if (next === null) throw new Error('正文空间不足，删减后可重试这段录音。');
            queue(currentTitle, next);
          }} />
          <span className="tool-separator" />
          <button className="icon-button" aria-label="插入标题" title="标题" disabled={preview} onMouseDown={(event) => event.preventDefault()} onClick={() => format('heading')}><Heading2 size={17} /></button>
          <button className="icon-button" aria-label="加粗所选文字" title="加粗" disabled={preview} onMouseDown={(event) => event.preventDefault()} onClick={() => format('bold')}><Bold size={16} /></button>
          <button className="icon-button" aria-label="插入列表项" title="列表" disabled={preview} onMouseDown={(event) => event.preventDefault()} onClick={() => format('list')}><List size={17} /></button>
          <span className="tool-separator" />
          <button className={`plain small-action ${preview ? 'active-text' : ''}`} onClick={() => { setPreview(!preview); setPicker(undefined); }}>
            {preview ? <PencilLine size={15} /> : <Eye size={15} />}{preview ? '编辑' : '预览'}</button>
        </div>
        <div className="picker-anchor note-picker-anchor">
          <button className="outline compact" aria-haspopup="dialog" aria-expanded={!!picker} disabled={!body.trim() || preview} onMouseDown={(event) => event.preventDefault()} onClick={() => {
            const selection = selectionOrLine(editor.current, body); if (selection) setPicker(picker ? undefined : selection);
          }}><Bell size={15} />设提醒</button>
          {picker && <ReminderPicker morningHour={morning} onCancel={() => setPicker(undefined)} onChoose={(date) => void addReminder(date)} />}
        </div>
      </div>}
      {currentFocus && <div className="source-context"><Bell size={14} /><b>{currentFocus.title}</b><span>{!locateQuote(body, currentFocus) ? '原句已编辑，已打开原笔记' : '来自这条笔记'}</span></div>}
      {status && <div className="form-error" role="alert">{status}</div>}
      {preview || isTrashed ? <Markdown body={body} /> : <div className="note-body-box"><textarea aria-label="笔记正文" ref={editor} autoFocus={newNote} className="note-body" value={body} placeholder="在这里写下笔记…" maxLength={BODY_LIMIT} onChange={(event) => queue(title, event.currentTarget.value)} onBlur={() => void flush().catch(() => {})} /><div className="editor-mirror" aria-hidden="true" ref={mirror} /></div>}
      {!!tasks.length && <div className="associated-tasks"><h3><Bell size={15} /> 关联待办 <span>{tasks.length}</span></h3>
        {tasks.map((task) => isTrashed ? <div key={task.id} className="suspended-task">{task.title}<span>{task.completedAt ? '已完成' : '已暂停'}</span></div> : <TaskRow key={task.id} task={task} morning={morning} onOpen={openTask} linkedView />)}
      </div>}
    </div>
  </div>;
}

function inline(value: string) {
  return value.split(/(\*\*[^*]+\*\*)/g).map((part, index) => part.startsWith('**') && part.endsWith('**') ? <strong key={index}>{part.slice(2, -2)}</strong> : part);
}
function Markdown({ body }: { body: string }) {
  return <div className="markdown" aria-label="笔记预览">{body.split(/\r?\n/).map((line, index) => {
    if (/^#{1,3}\s/.test(line)) return <h3 key={index}>{inline(line.replace(/^#{1,3}\s+/, ''))}</h3>;
    if (/^[-*]\s/.test(line)) return <div className="bullet-item" key={index}>• <span>{inline(line.slice(2))}</span></div>;
    if (/^>\s/.test(line)) return <blockquote key={index}>{inline(line.slice(2))}</blockquote>;
    return <p key={index}>{inline(line) || '\u00a0'}</p>;
  })}</div>;
}