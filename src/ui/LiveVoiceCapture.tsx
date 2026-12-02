import { useEffect, useRef, useState } from 'react';
import { Mic, Square, X } from 'lucide-react';
import { LIVE_VOICE_MAX_SECONDS } from '../shared';
import { api, message } from './common';
import { openLiveMicrophone } from './liveMicrophone';

export type VoiceCaptureProps = {
  onText: (text: string) => void; onBusy?: (busy: boolean) => void; disabled?: boolean; compact?: boolean;
};
type Microphone = Awaited<ReturnType<typeof openLiveMicrophone>>;
type Session = { id: string; mic?: Microphone; timer?: number; started?: boolean; finishing?: boolean };
type Phase = 'idle' | 'setup' | 'connecting' | 'recording' | 'finishing';

export function LiveVoiceKeyForm({ onSaved, configured = false }: { onSaved: (configured: boolean) => void; configured?: boolean }) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(value: string) {
    setBusy(true); setError('');
    try {
      await api.saveLiveVoiceKey(value);
      setKey('');
      onSaved(!!value);
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  return <form className="voice-key-form" onSubmit={(event) => { event.preventDefault(); if (key.trim()) void save(key.trim()); }}>
    <input type="password" autoComplete="off" spellCheck={false} aria-label="百炼 API Key" placeholder={configured ? '输入新的 API Key' : '北京地域的 API Key'}
      maxLength={256} value={key} onChange={(event) => setKey(event.currentTarget.value)} />
    <div className="voice-actions">
      <button type="submit" className="outline" disabled={busy || !key.trim()}>保存密钥</button>
      {configured && <button type="button" className="plain small-action" disabled={busy} onClick={() => void save('')}>移除密钥</button>}
    </div>
    {error && <p role="alert" className="form-error">{error}</p>}
  </form>;
}

export function LiveVoiceCapture({ onText, onBusy, disabled, compact }: VoiceCaptureProps) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [duration, setDuration] = useState(0);
  const [partial, setPartial] = useState('');
  const [notice, setNotice] = useState('');
  const [failed, setFailed] = useState(false);
  const mounted = useRef(false);
  const active = useRef<Session | null>(null);
  const apply = useRef(onText);
  apply.current = onText;

  function clearSession(current: Session, cancel: boolean) {
    if (active.current !== current) return;
    active.current = null;
    window.clearInterval(current.timer);
    current.mic?.close();
    if (cancel) void api.cancelLiveVoice(current.id).catch(() => {});
  }

  function fail(current: Session, error: string) {
    if (active.current !== current) return;
    clearSession(current, true);
    setNotice(error); setFailed(true); setPhase('idle');
  }

  async function stop() {
    const current = active.current;
    if (!current?.mic || current.finishing) return;
    current.finishing = true;
    setPhase('finishing');
    window.clearInterval(current.timer);
    try {
      await current.mic.stop();
      if (active.current === current) await api.finishLiveVoice(current.id);
    } catch (error) { fail(current, message(error)); }
  }

  useEffect(() => {
    mounted.current = true;
    const unsubscribe = api.onLiveVoiceUpdate((update) => {
      const current = active.current;
      if (!current || update.id !== current.id) return;
      if (update.kind === 'partial') setPartial(update.text);
      if (update.kind === 'final') {
        try { apply.current(update.text); setPartial(''); }
        catch (error) { setPartial(update.text); fail(current, message(error)); }
      }
      if (update.kind === 'error') fail(current, update.text);
      if (update.kind === 'finished') {
        clearSession(current, false);
        setPartial(''); setNotice('实时转写已结束。'); setPhase('idle');
      }
    });
    const unsubscribeHidden = api.onWindowHidden(() => {
      const current = active.current;
      if (!current) return;
      if (current.started) void stop();
      else { clearSession(current, true); setPhase('idle'); }
    });
    return () => {
      mounted.current = false;
      unsubscribe();
      unsubscribeHidden();
      if (active.current) clearSession(active.current, true);
    };
  }, []);

  useEffect(() => { onBusy?.(phase === 'connecting' || phase === 'recording' || phase === 'finishing'); }, [onBusy, phase]);

  async function open() {
    setPartial(''); setNotice(''); setFailed(false); setDuration(0); setPhase('connecting');
    const current: Session = { id: crypto.randomUUID() };
    active.current = current;
    try {
      if (!await api.liveVoiceConfigured()) {
        if (active.current !== current) return;
        clearSession(current, false); setPhase('setup');
        return;
      }
      if (active.current !== current) return;
      const mic = await openLiveMicrophone((pcm) => {
        if (active.current === current) api.sendLiveVoiceAudio(current.id, pcm);
      }, () => fail(current, '麦克风录音已中断。'));
      if (active.current !== current || !mounted.current) { mic.close(); return; }
      current.mic = mic;
      await api.startLiveVoice(current.id);
      if (active.current !== current || current.finishing) return;
      await mic.start();
      if (active.current !== current || current.finishing) return;
      current.started = true;
      const started = performance.now();
      current.timer = window.setInterval(() => {
        const seconds = Math.floor((performance.now() - started) / 1000);
        setDuration(Math.min(seconds, LIVE_VOICE_MAX_SECONDS));
        if (seconds >= LIVE_VOICE_MAX_SECONDS) void stop();
      }, 200);
      setPhase('recording');
    } catch (error) {
      fail(current, error instanceof DOMException && error.name === 'NotAllowedError'
        ? '请在 Windows 隐私设置中允许桌面应用访问麦克风。' : message(error));
    }
  }

  const recording = phase === 'recording';
  const live = recording || phase === 'finishing';
  const elapsed = `${String(Math.floor(duration / 60)).padStart(2, '0')}:${String(duration % 60).padStart(2, '0')}`;
  return <div className="voice-capture">
    <button type="button" className={`${compact ? 'outline' : 'plain small-action'}${recording ? ' voice-recording' : ''}`}
      aria-label={recording ? '停止实时录音' : '实时录音转文字'} title={recording ? '停止实时录音' : '实时录音转文字'}
      disabled={!recording && (disabled || phase !== 'idle')} onClick={recording ? () => void stop() : () => void open()}>
      {recording ? <><Square size={14} fill="currentColor" />{elapsed}</> : <><Mic size={16} />录音</>}
    </button>
    {(phase !== 'idle' || notice) && <div className="voice-panel live-voice-panel" aria-label="实时语音转写">
      {phase === 'setup' && <>
        <strong>配置百炼实时转写</strong>
        <p>使用北京地域的 API Key。在线录音会将麦克风音频发送给阿里云。</p>
        <LiveVoiceKeyForm onSaved={() => { setPhase('idle'); setNotice('密钥已保存，点击「录音」开始。'); }} />
        <button type="button" className="plain small-action" onClick={() => setPhase('idle')}>取消</button>
      </>}
      {phase === 'connecting' && <p role="status">正在连接实时转写…</p>}
      {live && <div className="live-voice-caption">
        <strong role="status">{recording ? '实时转写中' : '正在确认最后一句'}</strong>
        <p aria-label="实时字幕">{partial || (recording ? '请开始说话。' : '正在等待定稿…')}</p>
      </div>}
      {notice && <p role={failed ? 'alert' : 'status'}>{notice}</p>}
      {failed && partial && <><p className="live-voice-recovery">{partial}</p><button type="button" className="outline" onClick={() => {
        try { apply.current(partial); setPartial(''); setFailed(false); setNotice('已将临时字幕追加到正文。'); }
        catch (error) { setNotice(message(error)); }
      }}>保留临时字幕</button></>}
      {phase === 'idle' && notice && <button type="button" className="icon-button voice-dismiss" aria-label="关闭实时录音提示"
        onClick={() => { setNotice(''); setPartial(''); setFailed(false); }}><X size={14} /></button>}
    </div>}
  </div>;
}
