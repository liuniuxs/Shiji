import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Mic, RotateCcw, Square, X } from 'lucide-react';
import { VOICE_MAX_SECONDS, VOICE_SAMPLE_RATE } from '../shared';
import type { VoiceProgress, VoiceStatus } from '../shared';
import { api, message } from './common';
import { LiveVoiceCapture } from './LiveVoiceCapture';
import type { VoiceCaptureProps } from './LiveVoiceCapture';

type Phase = 'idle' | 'checking' | 'setup' | 'download' | 'starting' | 'recording' | 'transcribing' | 'retry';
type Recording = { recorder: MediaRecorder; stream: MediaStream; chunks: Blob[]; started: number; timer?: number };
type Clip = { blob: Blob; pcm?: ArrayBuffer };

async function toPcm(blob: Blob) {
  const context = new OfflineAudioContext(1, 1, VOICE_SAMPLE_RATE);
  const input = await context.decodeAudioData(await blob.arrayBuffer());
  const samples = Math.min(input.length, VOICE_SAMPLE_RATE * VOICE_MAX_SECONDS);
  if (samples < VOICE_SAMPLE_RATE / 4) throw new Error('录音太短，请重新录音。');
  const pcm = new ArrayBuffer(samples * 2);
  const values = new DataView(pcm);
  const channel = input.getChannelData(0);
  for (let i = 0; i < samples; i++) {
    const sample = Math.max(-1, Math.min(1, channel[i]));
    values.setInt16(i * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  }
  return pcm;
}

function release(recording: Recording) {
  window.clearInterval(recording.timer);
  recording.stream.getTracks().forEach((track) => track.stop());
}

export function VoiceCapture({ onBusy, ...props }: VoiceCaptureProps) {
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const reportBusy = useCallback((next: boolean) => { setBusy(next); onBusy?.(next); }, [onBusy]);
  return <div className="voice-tools">
    {offline ? <OfflineVoiceCapture {...props} onBusy={reportBusy} /> : <LiveVoiceCapture {...props} onBusy={reportBusy} />}
    <button type="button" className="plain voice-mode" disabled={busy || props.disabled} onClick={() => setOffline(!offline)}
      title={offline ? '切换到在线实时转写' : '切换到离线录音转写'}>{offline ? '在线' : '离线'}</button>
  </div>;
}

function OfflineVoiceCapture({ onText, onBusy, disabled, compact = false }: VoiceCaptureProps) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [notice, setNotice] = useState('');
  const [packageInfo, setPackageInfo] = useState<VoiceStatus>();
  const [progress, setProgress] = useState<VoiceProgress>();
  const [duration, setDuration] = useState(0);
  const [preview, setPreview] = useState<string>();
  const mounted = useRef(false);
  const recording = useRef<Recording | null>(null);
  const clip = useRef<Clip | null>(null);
  const previewUrl = useRef<string | undefined>(undefined);
  const apply = useRef(onText);
  apply.current = onText;

  function clearClip() {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = undefined;
    clip.current = null;
  }

  function stop() {
    const current = recording.current;
    if (current?.recorder.state === 'recording') current.recorder.stop();
  }

  useEffect(() => {
    mounted.current = true;
    const unsubscribe = api.onVoiceProgress(setProgress);
    const visibility = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', visibility);
    return () => {
      mounted.current = false;
      unsubscribe();
      document.removeEventListener('visibilitychange', visibility);
      const current = recording.current;
      recording.current = null;
      if (current) {
        if (current.recorder.state !== 'inactive') current.recorder.stop();
        release(current);
      }
      clearClip();
    };
  }, []);

  async function transcribe(current: Clip) {
    setNotice(''); setPhase('transcribing');
    try {
      current.pcm ??= await toPcm(current.blob);
      const text = await api.transcribeVoice(current.pcm);
      if (!mounted.current || clip.current !== current) return;
      apply.current(text);
      clearClip(); setPreview(undefined); setNotice('已追加到正文'); setPhase('idle');
    } catch (error) {
      if (!mounted.current || clip.current !== current) return;
      previewUrl.current ??= URL.createObjectURL(current.blob);
      setPreview(previewUrl.current);
      setNotice(message(error)); setPhase('retry');
    }
  }

  async function startRecording() {
    if (!mounted.current || document.hidden) return;
    setNotice(''); setPhase('starting'); setDuration(0);
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false });
      if (!mounted.current || document.hidden) {
        stream.getTracks().forEach((track) => track.stop());
        if (mounted.current) setPhase('idle');
        return;
      }
      const recorder = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus' });
      const current: Recording = { recorder, stream, chunks: [], started: performance.now() };
      recorder.ondataavailable = ({ data }) => { if (data.size) current.chunks.push(data); };
      recorder.onstop = () => {
        release(current);
        if (!mounted.current || recording.current !== current) return;
        recording.current = null;
        const recorded = { blob: new Blob(current.chunks, { type: recorder.mimeType }) };
        clip.current = recorded;
        void transcribe(recorded);
      };
      recorder.onerror = () => {
        release(current);
        if (!mounted.current || recording.current !== current) return;
        recording.current = null;
        setNotice('录音中断，请检查麦克风后重试。'); setPhase('idle');
      };
      recorder.start();
      recording.current = current;
      current.timer = window.setInterval(() => {
        const seconds = Math.floor((performance.now() - current.started) / 1_000);
        setDuration(Math.min(VOICE_MAX_SECONDS, seconds));
        if (seconds >= VOICE_MAX_SECONDS) stop();
      }, 200);
      setPhase('recording');
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      if (!mounted.current) return;
      setNotice(error instanceof DOMException && error.name === 'NotAllowedError'
        ? '请在 Windows 隐私设置中允许桌面应用访问麦克风。'
        : '无法打开麦克风，请检查设备连接后重试。');
      setPhase('idle');
    }
  }

  async function open() {
    setNotice(''); setPhase('checking');
    try {
      const status = await api.voiceStatus();
      if (!mounted.current) return;
      if (!status.supported) throw new Error('本地转写目前支持 Windows x64。');
      if (status.installed) await startRecording();
      else { setPackageInfo(status); setPhase('setup'); }
    } catch (error) {
      if (mounted.current) { setNotice(message(error)); setPhase('idle'); }
    }
  }

  async function prepare(importing: boolean) {
    setNotice(''); setProgress(undefined); setPhase('download');
    try {
      if (importing && !await api.importVoice()) {
        if (mounted.current) setPhase('setup');
        return;
      }
      if (!importing) await api.prepareVoice();
      if (mounted.current) {
        setPhase('idle'); setNotice('本地模型已就绪，点击「录音转文字」开始。');
      }
    } catch (error) {
      if (mounted.current) { setNotice(message(error)); setPhase('setup'); }
    }
  }

  function dismiss() {
    clearClip(); setPreview(undefined); setNotice(''); setPhase('idle');
  }

  useEffect(() => {
    onBusy?.(phase === 'starting' || phase === 'recording' || phase === 'transcribing' || phase === 'retry');
  }, [onBusy, phase]);

  const capturing = phase === 'recording';
  const elapsed = `${String(Math.floor(duration / 60)).padStart(2, '0')}:${String(duration % 60).padStart(2, '0')}`;
  const showPanel = phase === 'setup' || phase === 'download' || phase === 'retry' || phase === 'transcribing' || !!notice;
  return <div className="voice-capture">
    <button type="button" className={`${compact ? 'outline' : 'plain small-action'}${capturing ? ' voice-recording' : ''}`}
      aria-label={capturing ? '停止录音并转写' : '离线录音转文字'} title={capturing ? '停止录音并转写' : '本地录音转文字'}
      disabled={!capturing && (disabled || phase !== 'idle')} onClick={capturing ? stop : () => void open()}>
      {capturing ? <><Square size={14} fill="currentColor" />{elapsed}</> : <><Mic size={16} />录音</>}
    </button>
    {showPanel && <div className="voice-panel" aria-label="本地语音转写">
      {(phase === 'setup' || phase === 'download') && <strong>本地语音模型</strong>}
      {phase === 'setup' && <>
        <p>首次使用需下载约 {packageInfo?.downloadSize} MB。录音和转写都在这台电脑完成。</p>
        <div className="voice-actions"><button type="button" className="primary" onClick={() => void prepare(false)}><Download size={15} />下载模型</button><button type="button" className="outline" onClick={() => void prepare(true)}>导入离线包</button><button type="button" className="plain small-action" onClick={dismiss}>取消</button></div>
      </>}
      {phase === 'download' && <p role="status">{progress?.phase === 'extract' ? '正在安装语音组件…' : `正在下载语音组件… ${progress?.percent ?? 0}%`}</p>}
      {phase === 'transcribing' && <p role="status">正在本地转写…</p>}
      {notice && <p role={phase === 'retry' || phase === 'setup' ? 'alert' : 'status'}>{notice}</p>}
      {phase === 'idle' && notice && <button type="button" className="icon-button voice-dismiss" aria-label="关闭录音提示" onClick={dismiss}><X size={14} /></button>}
      {phase === 'retry' && <>
        {preview && <audio controls src={preview} />}
        <div className="voice-actions"><button type="button" className="outline" onClick={() => { if (clip.current) void transcribe(clip.current); }}><RotateCcw size={15} />重试转写</button><button type="button" className="plain small-action" onClick={dismiss}>丢弃录音</button></div>
      </>}
    </div>}
  </div>;
}
