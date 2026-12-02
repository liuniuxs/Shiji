import { LIVE_VOICE_CHUNK_BYTES, VOICE_SAMPLE_RATE } from '../shared';
import workletUrl from './liveVoiceWorklet.js?url&no-inline';

export async function openLiveMicrophone(send: (pcm: ArrayBuffer) => void, ended: () => void) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false });
  let context: AudioContext | undefined;
  try {
    context = new AudioContext({ sampleRate: VOICE_SAMPLE_RATE });
    const audio = context;
    await audio.audioWorklet.addModule(workletUrl);
    const source = audio.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(audio, 'shiji-live-voice', {
      channelCount: 1, channelCountMode: 'explicit', processorOptions: { frameSamples: LIVE_VOICE_CHUNK_BYTES / 2 },
    });
    let closed = false;
    let flush: (() => void) | undefined;
    const close = () => {
      if (closed) return;
      closed = true;
      for (const track of stream.getTracks()) track.stop();
      node.port.close();
      void audio.close().catch(() => {});
      flush?.();
    };
    for (const track of stream.getAudioTracks()) track.addEventListener('ended', ended, { once: true });
    node.onprocessorerror = ended;
    node.port.onmessage = ({ data }) => {
      if (data === 'flushed') flush?.();
      else if (!closed && data instanceof ArrayBuffer) send(data);
    };
    return {
      async start() {
        await audio.resume();
        if (!closed) source.connect(node).connect(audio.destination);
      },
      async stop() {
        if (closed) return;
        await new Promise<void>((resolve) => {
          const timeout = window.setTimeout(() => flush?.(), 500);
          flush = () => { window.clearTimeout(timeout); flush = undefined; resolve(); };
          node.port.postMessage('flush');
        });
        close();
      },
      close,
    };
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    void context?.close().catch(() => {});
    throw error;
  }
}
