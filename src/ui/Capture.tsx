import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, Bell, Check, ChevronRight, CornerDownLeft, X } from 'lucide-react';
import { appendVoiceText, BODY_LIMIT, defaults, noteTitle } from '../shared';
import type { CaptureReminder, Note, OpenTarget, Selection, Snapshot } from '../shared';
import { NoteTrashButton, NoteTrashDialog } from './NoteTrashDialog';
import { VoiceCapture } from './VoiceCapture';
import { api, AppLogo, formatDate, formatShort, keys, message, noteExcerpt, ReminderPicker, selectionOrLine, WindowControls } from './common';

function previewText(note: Note, title: string) {
  if (note.title.trim()) return note.body;
  const lines = note.body.split(/\r?\n/);
  const firstLine = lines.findIndex((line) => line.trim());
  // Keep the original line if the fallback title was shortened or stripped of markup.
  return lines[firstLine]?.trim() === title ? lines.slice(firstLine + 1).join('\n') : note.body;
}

export function Capture() {
  const editor = useRef<HTMLTextAreaElement>(null);
  const previewBody = useRef<HTMLDivElement>(null);
  const recentList = useRef<HTMLUListElement>(null);
  const draftRef = useRef('');
  const ready = useRef(false);
  const pending = useRef<Promise<void>>(Promise.resolve());
  const [text, setText] = useState('');
  const [notes, setNotes] = useState<Note[]>([]);
  const [previewId, setPreviewId] = useState<string>();
  const [trashTarget, setTrashTarget] = useState<Note>();
  const [morning, setMorning] = useState(defaults.morningHour);
  const [due, setDue] = useState<CaptureReminder>();
  const [picker, setPicker] = useState<Selection>();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const preview = notes.find((note) => note.id === previewId);
  const recent = notes.slice(0, 4);
  const previewTitle = preview ? noteTitle(preview) : '';
  const previewBodyText = preview ? previewText(preview, previewTitle) : '';

  useEffect(() => {
    const focus = () => {
      setPreviewId(undefined);
      setTrashTarget(undefined);
      if (ready.current) requestAnimationFrame(() => {
        editor.current?.focus();
        recentList.current?.scrollTo(0, 0);
      });
    };
    function updateSnapshot({ notes, settings }: Snapshot) {
      const active = notes.filter((note) => note.deletedAt === null);
      setNotes(active);
      setPreviewId((id) => active.some((note) => note.id === id) ? id : undefined);
      setMorning(settings.morningHour);
    }
    const subscriptions = [api.onCaptureFocus(focus), api.onChanged(updateSnapshot), api.onDraftRestored((value) => {
      draftRef.current = value; setText(value); setDue(undefined); setPicker(undefined);
    })];
    void Promise.all([api.draft(), api.snapshot()]).then(([draft, snapshot]) => {
      draftRef.current = draft;
      setText(draft); updateSnapshot(snapshot); setEnabled(true);
      ready.current = true;
      return api.ready();
    }).catch((error) => setStatus(message(error)));
    return () => subscriptions.forEach((dispose) => dispose());
  }, []);

  useEffect(() => {
    if (previewId) previewBody.current?.focus();
    else if (ready.current) editor.current?.focus();
  }, [previewId]);

  function edit(value: string) {
    draftRef.current = value;
    setText(value); setStatus('');
    // Keep the quoted task tied to the exact source even if editing continues.
    setDue(undefined);
    pending.current = api.saveDraft(value).catch((error) => setStatus(message(error)));
  }

  function selectReminder() {
    const selection = selectionOrLine(editor.current, text);
    if (!selection) { setStatus('先记下需要提醒的内容。'); editor.current?.focus(); return; }
    setPicker(picker ? undefined : selection);
  }

  function showPreview(id: string) {
    setPicker(undefined);
    setStatus('');
    setPreviewId(id);
  }

  async function openMain(target?: OpenTarget) {
    try {
      await pending.current;
      await api.showMain(target);
      await api.hide();
    } catch (error) { setStatus(message(error)); }
  }

  async function save() {
    if (busy || voiceBusy || !draftRef.current.trim()) return;
    setBusy(true); setStatus('');
    try {
      await pending.current;
      await api.capture(draftRef.current, due);
      draftRef.current = '';
      setText(''); setDue(undefined); setPicker(undefined);
      await api.hide();
    } catch (error) { setStatus(message(error)); }
    finally { setBusy(false); }
  }

  return <div className="capture-shell" onKeyDown={(event) => {
    if (!keys(event)) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (preview) setPreviewId(undefined);
      else if (picker) setPicker(undefined);
      else void api.hide();
    }
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      if (!preview) void save();
    }
  }}>
    <div className="capture-title drag">
      <div className="capture-title-label"><AppLogo size={23} /><strong>{preview ? '笔记预览' : '拾记速记'}</strong></div>
      <WindowControls small />
    </div>
    <div className="capture-compose" hidden={!!preview}>
      <div className="capture-content">
        <label htmlFor="capture-body" className="capture-heading">记下一点什么</label>
        <textarea id="capture-body" ref={editor} placeholder="想法、会议要点或待办…" disabled={!enabled || busy} value={text} maxLength={BODY_LIMIT} onChange={(event) => edit(event.currentTarget.value)} />
        {due && <div className="capture-due"><Bell size={14} /><span>{formatDate(due.dueAt)}</span><span className="capture-quote">{text.slice(due.start, due.end)}</span><button className="icon-button" aria-label="移除提醒" onClick={() => setDue(undefined)}><X size={14} /></button></div>}
        {status && <div role="alert" className="form-error">{status}</div>}
      </div>
      {recent.length > 0 && <section className="capture-recent" aria-labelledby="capture-recent-title">
        <div className="capture-recent-header">
          <h2 id="capture-recent-title">最近记录</h2>
          <button className="plain small-action" disabled={busy || voiceBusy} onClick={() => void openMain({ view: 'notes' })}>全部笔记<ArrowUpRight size={14} /></button>
        </div>
        <ul className="capture-recent-list" ref={recentList}>
          {recent.map((note) => {
            const excerpt = noteExcerpt(note);
            return <li key={note.id}>
              <button className="capture-note" disabled={busy || voiceBusy} onClick={() => showPreview(note.id)}>
                <span className="capture-note-text"><strong>{noteTitle(note)}</strong>{excerpt && <span>{excerpt}</span>}</span>
                <time dateTime={new Date(note.updatedAt).toISOString()}>{formatShort(note.updatedAt)}</time>
                <ChevronRight size={14} aria-hidden="true" />
              </button>
              <NoteTrashButton note={note} disabled={busy || voiceBusy} onClick={() => setTrashTarget(note)} />
            </li>;
          })}
        </ul>
      </section>}
      <div className="capture-footer">
        <button className="plain small-action" title="打开主窗口" onClick={() => void openMain()}><ArrowUpRight size={16} /><span>打开拾记</span></button>
        <div className="capture-actions">
          <VoiceCapture compact disabled={!enabled || busy} onBusy={setVoiceBusy} onText={(line) => {
            const next = appendVoiceText(draftRef.current, line);
            if (next === null) throw new Error('正文空间不足，删减后可重试这段录音。');
            edit(next);
          }} />
          <div className="picker-anchor">
            <button className="outline" aria-haspopup="dialog" aria-expanded={!!picker} disabled={!enabled || busy} onMouseDown={(event) => event.preventDefault()} onClick={selectReminder}><Bell size={16} />提醒</button>
            {picker && <ReminderPicker morningHour={morning} onCancel={() => setPicker(undefined)} onChoose={(dueAt) => { setDue({ ...picker, dueAt }); setPicker(undefined); setStatus(''); }} />}
          </div>
          <button className="primary" disabled={busy || voiceBusy || !text.trim()} onClick={() => void save()}><Check size={16} /> 保存 <kbd><span>Ctrl</span><CornerDownLeft size={12} /></kbd></button>
        </div>
      </div>
    </div>
    {preview && <section className="capture-preview" aria-labelledby="capture-preview-title">
      <div className="capture-preview-body" ref={previewBody} tabIndex={0} aria-labelledby="capture-preview-title">
        <h1 id="capture-preview-title">{previewTitle}</h1>
        <time dateTime={new Date(preview.updatedAt).toISOString()}>编辑于 {formatDate(preview.updatedAt)}</time>
        {previewBodyText.trim() && <p>{previewBodyText}</p>}
      </div>
      {status && <div role="alert" className="form-error">{status}</div>}
      <div className="capture-footer">
        <button className="plain small-action" onClick={() => setPreviewId(undefined)}><ArrowLeft size={16} />返回速记</button>
        <button className="outline" onClick={() => void openMain({ noteId: preview.id })}><ArrowUpRight size={16} />在主窗口编辑</button>
      </div>
    </section>}
    {trashTarget && <NoteTrashDialog note={trashTarget} onDismiss={() => setTrashTarget(undefined)} />}
  </div>;
}
