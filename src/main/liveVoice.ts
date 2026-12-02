import WebSocket from 'ws';
import { LIVE_VOICE_CHUNK_BYTES, LIVE_VOICE_MAX_SECONDS, VOICE_SAMPLE_RATE } from '../shared';
import type { LiveVoiceUpdate } from '../shared';

export const dashScopeVoiceUrl = 'wss://dashscope.aliyuncs.com/api-ws/v1/inference';
const networkError = '实时转写连接中断，请检查网络后重试。';
const keyError = '百炼未接受此 API Key。请检查密钥和北京地域设置。';

function serviceError(code: unknown) {
  const value = typeof code === 'string' ? code : '';
  if (/401|403|auth|access.denied|forbidden|invalid.api.key/i.test(value)) return keyError;
  if (/limit|quota|throttl|overdue|insufficient/i.test(value)) return '百炼暂时无法转写，请检查额度或稍后再试。';
  return '百炼实时转写失败，请检查模型权限和网络后重试。';
}

export class LiveVoiceSession {
  private socket?: WebSocket;
  private phase: 'connecting' | 'streaming' | 'finishing' | 'closed' = 'connecting';
  private timer?: ReturnType<typeof setTimeout>;
  private ready?: () => void;
  private rejected?: (error: Error) => void;
  private readonly finalized = new Set<string>();

  constructor(private readonly id: string, private readonly url: string, private readonly key: string,
    private readonly update: (value: LiveVoiceUpdate) => void) {}

  start(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.ready = resolve;
      this.rejected = reject;
      const socket = new WebSocket(this.url, {
        headers: { Authorization: `Bearer ${this.key}` }, handshakeTimeout: 10_000, maxPayload: 1_048_576,
        perMessageDeflate: false,
      });
      this.socket = socket;
      socket.on('open', () => this.command('run-task', {
        task_group: 'audio', task: 'asr', function: 'recognition', model: 'paraformer-realtime-v2',
        parameters: { format: 'pcm', sample_rate: VOICE_SAMPLE_RATE }, input: {},
      }));
      socket.on('message', (raw, binary) => { if (!binary) this.receive(raw.toString()); });
      socket.on('error', (error) => this.fail(/\b(?:401|403)\b/.test(error.message) ? keyError : networkError));
      socket.on('close', () => this.fail(networkError));
      this.timer = setTimeout(() => this.fail('连接百炼超时，请检查网络后重试。'), 12_000);
    });
  }

  push(value: unknown) {
    if (this.phase !== 'streaming' || !(value instanceof ArrayBuffer) || value.byteLength !== LIVE_VOICE_CHUNK_BYTES) return false;
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN || this.socket.bufferedAmount > 256 * 1024) {
      this.fail(networkError);
      return false;
    }
    this.send(Buffer.from(value));
    return true;
  }

  finish() {
    if (this.phase !== 'streaming') return;
    this.phase = 'finishing';
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.fail('等待转写定稿超时，已确认的文字已保留。'), 12_000);
    this.command('finish-task', { input: {} });
  }

  cancel() {
    const reject = this.rejected;
    this.close();
    reject?.(new Error('实时录音已取消。'));
  }

  private send(data: string | Buffer) {
    this.socket?.send(data, (error) => { if (error) this.fail(networkError); });
  }

  private command(action: string, payload: object) {
    this.send(JSON.stringify({ header: { action, task_id: this.id, streaming: 'duplex' }, payload }));
  }

  private receive(raw: string) {
    if (this.phase === 'closed') return;
    let message: {
      header?: { event?: unknown; task_id?: unknown; error_code?: unknown };
      payload?: { output?: { sentence?: { text?: unknown; begin_time?: unknown; end_time?: unknown; sentence_end?: unknown; heartbeat?: unknown } } };
    };
    try { message = JSON.parse(raw); } catch { return; }
    if (message?.header?.task_id !== this.id) return;
    switch (message.header.event) {
      case 'task-started':
        if (this.phase !== 'connecting') return;
        clearTimeout(this.timer);
        this.phase = 'streaming';
        this.timer = setTimeout(() => this.finish(), (LIVE_VOICE_MAX_SECONDS + 5) * 1000);
        this.ready?.();
        this.ready = this.rejected = undefined;
        break;
      case 'result-generated': {
        if (this.phase === 'connecting') return;
        const sentence = message.payload?.output?.sentence;
        if (sentence?.heartbeat || typeof sentence?.text !== 'string' || !sentence.text.trim()) return;
        const end = sentence.sentence_end === true || (sentence.sentence_end !== false && typeof sentence.end_time === 'number');
        if (end && typeof sentence.begin_time === 'number' && typeof sentence.end_time === 'number') {
          const range = `${sentence.begin_time}:${sentence.end_time}`;
          if (this.finalized.has(range)) return;
          this.finalized.add(range);
        }
        this.update({ id: this.id, kind: end ? 'final' : 'partial', text: sentence.text });
        break;
      }
      case 'task-finished':
        if (this.phase === 'connecting') { this.fail(networkError); return; }
        this.close(1000);
        this.update({ id: this.id, kind: 'finished' });
        break;
      case 'task-failed':
        this.fail(serviceError(message.header.error_code));
        break;
    }
  }

  private fail(error: string) {
    if (this.phase === 'closed') return;
    const reject = this.rejected;
    this.close();
    if (reject) reject(new Error(error));
    else this.update({ id: this.id, kind: 'error', text: error });
  }

  private close(code?: number) {
    this.phase = 'closed';
    clearTimeout(this.timer);
    this.ready = this.rejected = undefined;
    if (code === undefined) this.socket?.terminate();
    else this.socket?.close(code);
  }
}
