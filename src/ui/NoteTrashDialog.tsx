import { useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { noteTitle } from '../shared';
import type { Note } from '../shared';
import { api, message } from './common';

export function NoteTrashButton({ note, disabled, onClick }: { note: Note; disabled?: boolean; onClick: () => void }) {
  return <button type="button" className="icon-button danger-hover" aria-label={`删除笔记：${noteTitle(note)}`} title="移至回收站" aria-haspopup="dialog" disabled={disabled} onClick={onClick}>
    <Trash2 size={16} aria-hidden="true" />
  </button>;
}

export function NoteTrashDialog({ note, beforeTrash, onDismiss }: {
  note: Note; beforeTrash?: () => Promise<void>; onDismiss: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    cancel.current?.focus();
    return () => element.close();
  }, []);

  async function moveToTrash() {
    setBusy(true);
    setError('');
    try {
      await beforeTrash?.();
      await api.trash(note.id, true);
      onDismiss();
    } catch (issue) {
      setError(message(issue));
      setBusy(false);
    }
  }

  return <dialog className="note-trash-dialog" ref={dialog} aria-labelledby="trash-note-heading" aria-describedby="trash-note-title trash-note-detail" onKeyDown={(event) => event.stopPropagation()} onCancel={(event) => {
    event.preventDefault();
    if (!busy) onDismiss();
  }}>
    <h2 id="trash-note-heading">移至回收站</h2>
    <strong className="trash-note-title" id="trash-note-title">{noteTitle(note)}</strong>
    <p id="trash-note-detail">笔记可在回收站恢复，关联提醒会暂停。</p>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="close-actions">
      <button className="plain" ref={cancel} disabled={busy} onClick={onDismiss}>取消</button>
      <button className="danger" disabled={busy} onClick={() => void moveToTrash()}>移至回收站</button>
    </div>
  </dialog>;
}
