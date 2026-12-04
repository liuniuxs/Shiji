import { useEffect, useRef, useState } from 'react';
import type { CloseAction } from '../shared';
import { AppLogo } from './common';

export function CloseDialog({ busy, onCancel, onChoose }: {
  busy: boolean;
  onCancel: () => void;
  onChoose: (action: CloseAction, remember: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const minimizeButton = useRef<HTMLButtonElement>(null);
  const [remember, setRemember] = useState(false);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    minimizeButton.current?.focus();
    return () => element.close();
  }, []);

  return <dialog className="close-dialog" ref={dialog} aria-labelledby="close-title" aria-describedby="close-detail" onCancel={(event) => {
    event.preventDefault();
    if (!busy) onCancel();
  }}>
    <AppLogo size={36} />
    <h2 id="close-title">关闭拾记</h2>
    <p id="close-detail">最小化后可从悬浮球速记，任务提醒继续运行。退出后会暂停提醒，下次打开时检查到期任务。</p>
    <label className="close-remember"><input type="checkbox" checked={remember} disabled={busy} onChange={(event) => setRemember(event.currentTarget.checked)} />记住我的选择</label>
    <div className="close-actions">
      <button className="plain" disabled={busy} onClick={onCancel}>取消</button>
      <button className="outline" disabled={busy} onClick={() => onChoose('quit', remember)}>退出拾记</button>
      <button className="primary" ref={minimizeButton} disabled={busy} onClick={() => onChoose('minimize', remember)}>最小化到悬浮球</button>
    </div>
  </dialog>;
}
