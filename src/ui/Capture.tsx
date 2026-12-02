import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Bell, Check, CornerDownLeft, X } from 'lucide-react';
import { appendVoiceText, BODY_LIMIT, defaults } from '../shared';
import type { CaptureReminder, Selection } from '../shared';
import { VoiceCapture } from './VoiceCapture';
import { api, AppLogo, formatDate, keys, message, ReminderPicker, selectionOrLine, WindowControls } from './common';

export function Capture() {
  const editor = useRef<HTMLTextAreaElement>(null);
  const draftRef = useRef('');
  const ready = useRef(false);
  const pending = useRef<Promise<void>>(Promise.resolve());
  const [text, setText] = useState('');
  const [morning, setMorning] = useState(defaults.morningHour);
  const [due, setDue] = useState<CaptureReminder>();
  const [picker, setPicker] = useState<Selection>();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);

  useEffect(() => {
    const focus = () => { if (ready.current) requestAnimationFrame(() => editor.current?.focus()); };
    const subscriptions = [api.onCaptureFocus(focus), api.onChanged(({ settings }) => setMorning(settings.morningHour)), api.onDraftRestored((value) => {
      draftRef.current = value; setText(value); setDue(undefined); setPicker(undefined);
    })];
    void Promise.all([api.draft(), api.snapshot()]).then(([draft, { settings }]) => {
      draftRef.current = draft;
      setText(draft); setMorning(settings.morningHour); setEnabled(true);
      ready.current = true;
      return api.ready();
    }).catch((error) => setStatus(message(error)));
    return () => subscriptions.forEach((dispose) => dispose());
  }, []);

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
    if (event.key === 'Escape') { event.preventDefault(); if (picker) setPicker(undefined); else void api.hide(); }
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void save(); }
  }}>
    <div className="capture-title drag"><div><AppLogo size={26} /><strong>拾记</strong><span className="capture-divider" />速记</div><WindowControls small /></div>
    <div className="capture-content">
      <label htmlFor="capture-body" className="capture-heading">记下一点什么</label>
      <textarea id="capture-body" ref={editor} placeholder="写下想法、会议要点或待办…" disabled={!enabled || busy} value={text} maxLength={BODY_LIMIT} onChange={(event) => edit(event.currentTarget.value)} />
      {due && <div className="capture-due"><Bell size={14} /><span>{formatDate(due.dueAt)}</span><span className="capture-quote">{text.slice(due.start, due.end)}</span><button className="icon-button" aria-label="移除提醒" onClick={() => setDue(undefined)}><X size={14} /></button></div>}
      {status && <div role="alert" className="form-error">{status}</div>}
    </div>
    <div className="capture-footer">
      <button className="plain small-action" title="打开主窗口" onClick={() => { void api.showMain(); void api.hide(); }}><ArrowUpRight size={16} /><span>打开拾记</span></button>
      <div className="capture-actions">
        <VoiceCapture compact disabled={!enabled || busy} onBusy={setVoiceBusy} onText={(line) => {
          const next = appendVoiceText(draftRef.current, line);
          if (next === null) throw new Error('正文空间不足，删减后可重试这段录音。');
          edit(next);
        }} />
        <div className="picker-anchor">
          <button className="outline" disabled={!enabled || busy} onMouseDown={(event) => event.preventDefault()} onClick={selectReminder}><Bell size={16} />提醒</button>
          {picker && <ReminderPicker morningHour={morning} onCancel={() => setPicker(undefined)} onChoose={(dueAt) => { setDue({ ...picker, dueAt }); setPicker(undefined); setStatus(''); }} />}
        </div>
        <button className="primary" disabled={busy || voiceBusy || !text.trim()} onClick={() => void save()}><Check size={16} /> 保存 <kbd><span>Ctrl</span><CornerDownLeft size={12} /></kbd></button>
      </div>
    </div>
  </div>;
}