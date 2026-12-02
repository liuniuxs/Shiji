import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { VOICE_MAX_SECONDS, VOICE_SAMPLE_RATE } from '../shared';
import type { VoiceProgress } from '../shared';

const run = promisify(execFile);
const repository = 'https://github.com/k2-fsa/sherpa-onnx/releases/download';
const assets = [
  { folder: 'engine', tag: 'v1.13.7', name: 'sherpa-onnx-v1.13.7-win-x64-shared-MT-MinSizeRel-no-tts.tar.bz2',
    assetId: 539236266, size: 19_845_054, sha256: '55c9869d5c8272bdc876b11fd3e18b3184062356c32370bb6f4b0f0ebbc98f0c' },
  { folder: 'model', tag: 'asr-models', name: 'sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2',
    assetId: 288366523, size: 163_002_883, sha256: '7d1efa2138a65b0b488df37f8b89e3d91a60676e416f515b952358d83dfd347e' },
];
const total = assets.reduce((sum, asset) => sum + asset.size, 0);
const downloadSize = Math.ceil(total / 1_000_000);
const nativeOptions = { windowsHide: true, timeout: 180_000, maxBuffer: 1_048_576 };

export function voiceWave(audio: unknown) {
  if (!(audio instanceof ArrayBuffer) || audio.byteLength % 2 !== 0 ||
      audio.byteLength < VOICE_SAMPLE_RATE / 2 || audio.byteLength > VOICE_SAMPLE_RATE * VOICE_MAX_SECONDS * 2) {
    throw new Error('录音无效或太短，请重新录音。');
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + audio.byteLength, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(VOICE_SAMPLE_RATE, 24);
  header.writeUInt32LE(VOICE_SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(audio.byteLength, 40);
  return Buffer.concat([header, Buffer.from(audio)]);
}

export class VoiceService {
  private readonly installed: string;
  private installation?: Promise<void>;
  private transcribing = false;

  constructor(private readonly dataDir: string, private readonly fetchAsset: (url: string, options: RequestInit) => Promise<Response>) {
    this.installed = join(dataDir, 'sensevoice-v1');
  }

  private files(root = this.installed) {
    return {
      exe: join(root, 'engine', 'bin', 'sherpa-onnx-offline.exe'),
      model: join(root, 'model', 'model.int8.onnx'),
      tokens: join(root, 'model', 'tokens.txt'),
    };
  }

  private async verify(root?: string) {
    await Promise.all(Object.values(this.files(root)).map((file) => access(file)));
  }

  async status() {
    const supported = process.platform === 'win32' && process.arch === 'x64';
    const installed = supported && await this.verify().then(() => true, () => false);
    return { supported, installed, downloadSize };
  }

  async prepare(progress: (value: VoiceProgress) => void, archives?: string[]) {
    const { supported, installed } = await this.status();
    if (!supported) throw new Error('本地转写目前支持 Windows x64。');
    if (installed) return;
    const selected = archives && assets.map((asset) => archives.find((path) => basename(path) === asset.name));
    if (selected?.some((path) => !path) || (archives && archives.length !== assets.length)) {
      throw new Error('请选择完整的 Windows 语音引擎和 SenseVoiceSmall 模型压缩包。');
    }
    this.installation ??= this.install(progress, selected).finally(() => { this.installation = undefined; });
    await this.installation;
  }

  private async install(progress: (value: VoiceProgress) => void, archives?: (string | undefined)[]) {
    await mkdir(this.dataDir, { recursive: true });
    const stage = await mkdtemp(join(this.dataDir, 'download-'));
    try {
      let completed = 0;
      for (const [index, asset] of assets.entries()) {
        const archive = join(stage, `${asset.folder}.tar.bz2`);
        let lastPercent = -1;
        const report = (bytes: number) => {
          const percent = Math.floor((completed + bytes) * 100 / total);
          if (percent === lastPercent) return;
          lastPercent = percent;
          progress({ phase: 'download', percent });
        };
        const source = archives?.[index];
        if (source) {
          progress({ phase: 'extract' });
          await this.writeVerified(asset, createReadStream(source), archive, () => {});
        } else {
          try {
            await this.download(asset, `${repository}/${asset.tag}/${asset.name}`, archive, report);
          } catch {
            const fallback = `https://api.github.com/repos/k2-fsa/sherpa-onnx/releases/assets/${asset.assetId}?download=${Date.now()}`;
            await this.download(asset, fallback, archive, report);
          }
        }
        completed += asset.size;
        progress({ phase: 'extract' });
        const destination = join(stage, asset.folder);
        await mkdir(destination);
        const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
        await run(tar, ['-xjf', archive, '-C', destination, '--strip-components', '1'], nativeOptions);
        await rm(archive);
      }
      await this.verify(stage);
      await rm(this.installed, { recursive: true, force: true });
      await rename(stage, this.installed);
    } catch (error) {
      console.error('无法准备本地语音模型', error);
      throw new Error(archives ? '无法导入语音组件，请确认两个压缩包完整且有足够磁盘空间。' : '无法下载语音组件，请检查网络连接和磁盘空间，或导入离线包。');
    } finally {
      await rm(stage, { recursive: true, force: true }).catch(() => {});
    }
  }

  private async download(asset: typeof assets[number], url: string, file: string, report: (bytes: number) => void) {
    const controller = new AbortController();
    const idle = setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await this.fetchAsset(url, {
        signal: controller.signal, headers: { Accept: 'application/octet-stream' },
      });
      if (!response.ok || !response.body) throw new Error(`模型下载失败 (${response.status})`);
      await this.writeVerified(asset, Readable.from(response.body as unknown as AsyncIterable<Uint8Array>), file, (bytes) => {
        idle.refresh();
        report(bytes);
      }, controller.signal);
    } finally {
      clearTimeout(idle);
      controller.abort();
    }
  }

  private async writeVerified(asset: typeof assets[number], input: Readable, file: string, report: (bytes: number) => void, signal?: AbortSignal) {
      let bytes = 0;
      const hash = createHash('sha256');
      const verify = new Transform({ transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.length;
        if (bytes > asset.size) return callback(new Error('模型文件大小无效。'));
        hash.update(chunk);
        report(bytes);
        callback(null, chunk);
      } });
      await pipeline(input, verify, createWriteStream(file), { signal });
      if (bytes !== asset.size || hash.digest('hex') !== asset.sha256) throw new Error('模型文件校验失败。');
  }

  async transcribe(audio: unknown) {
    const wave = voiceWave(audio);
    if (this.transcribing) throw new Error('另一段录音正在转写，请稍后重试。');
    this.transcribing = true;
    let stage: string | undefined;
    try {
      await this.verify().catch(() => { throw new Error('请先下载本地语音模型。'); });
      stage = await mkdtemp(join(this.dataDir, 'recording-'));
      const wav = join(stage, 'recording.wav');
      await writeFile(wav, wave);
      const { exe, model, tokens } = this.files();
      const cwd = stage;
      const text = await run(exe, [
        `--sense-voice-model=${relative(cwd, model)}`, `--tokens=${relative(cwd, tokens)}`, '--sense-voice-language=auto',
        '--sense-voice-use-itn=true', '--provider=cpu', '--num-threads=2', basename(wav),
      ], { ...nativeOptions, cwd, encoding: 'utf8' }).then(({ stdout }) => {
        const result: { text?: unknown } = JSON.parse(stdout.trim());
        if (typeof result.text !== 'string') throw new Error('转写结果无效。');
        return result.text.trim();
      }).catch((error) => {
        console.error('本地转写失败', error);
        throw new Error('本地转写失败，可重试这段录音。');
      });
      if (!text) throw new Error('没有识别到语音，可以试听后重录。');
      return text;
    } finally {
      if (stage) await rm(stage, { recursive: true, force: true }).catch(() => {});
      this.transcribing = false;
    }
  }
}
