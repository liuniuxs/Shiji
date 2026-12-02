import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { _electron } from 'playwright';

const root = resolve(import.meta.dirname, '..');
const assets = resolve(process.env.SHIJI_VOICE_TEST_ASSETS ?? '.');
const fixture = process.env.SHIJI_VOICE_TEST_WAV;
assert.ok(process.env.SHIJI_VOICE_TEST_ASSETS && fixture, 'Set SHIJI_VOICE_TEST_ASSETS and SHIJI_VOICE_TEST_WAV.');
const engine = join(assets, 'sherpa-onnx-v1.13.7-win-x64-shared-MT-MinSizeRel-no-tts.tar.bz2');
const model = join(assets, 'sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2');
const profile = await mkdtemp(join(tmpdir(), '拾记-语音-'));
const executablePath = process.env.SHIJI_TEST_EXE;
let app;

async function eventually(check, label, timeout = 15_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await check();
    if (result) return result;
    await setTimeout(100);
  }
  throw new Error(`Timed out: ${label}`);
}

try {
  app = await _electron.launch({ executablePath, args: [
    ...(executablePath ? [] : [root]), '--use-fake-device-for-media-stream',
    `--use-file-for-fake-audio-capture=${resolve(fixture)}`,
  ], cwd: root, env: { ...process.env, SHIJI_TEST_PROFILE: profile } });
  const page = (kind) => eventually(() => app.windows().find((window) => window.url().endsWith(`#${kind}`)), `${kind} window`);
  const main = await page('main');
  await main.getByRole('button', { name: '记一条', exact: true }).click();
  const mainBody = main.getByRole('textbox', { name: '笔记正文' });
  await mainBody.fill('已有正文。');
  await main.getByRole('button', { name: '离线', exact: true }).click();
  await main.getByRole('button', { name: '离线录音转文字', exact: true }).click();
  await main.getByText('首次使用需下载约 183 MB', { exact: false }).waitFor();
  await app.evaluate(({ dialog }, filePaths) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths }); }, [engine, model]);
  await main.getByRole('button', { name: '导入离线包' }).click();
  await main.getByText('本地模型已就绪', { exact: false }).waitFor({ timeout: 75_000 });
  assert.equal((await main.evaluate(() => window.desktop.voiceStatus())).installed, true);
  const cameraDenied = await main.evaluate(async () => {
    try { const stream = await navigator.mediaDevices.getUserMedia({ video: true }); stream.getTracks().forEach((track) => track.stop()); }
    catch (error) { return error.name === 'NotAllowedError'; }
    return false;
  });
  assert.equal(cameraDenied, true);
  await app.evaluate(({ session }) => {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_request, done) => done({ cancel: true }));
  });
  console.log('PASS offline asset import verified both archives and permissions deny the camera');

  async function record(window, duration) {
    await window.getByRole('button', { name: '离线录音转文字', exact: true }).click();
    const stop = window.getByRole('button', { name: '停止录音并转写' });
    await stop.waitFor();
    await setTimeout(duration);
    await stop.click();
  }
  await record(main, 6_000);
  await main.getByText('已追加到正文', { exact: true }).waitFor({ timeout: 45_000 });
  const first = await mainBody.inputValue();
  assert.match(first, /^已有正文。\n[\p{Script=Han}]/u);
  assert.match(first, /早上[9九]点.*下午[5五]点/u);
  await eventually(async () => (await main.evaluate(() => window.desktop.snapshot())).notes.some((note) => note.body === first), 'voice note saved');
  console.log('PASS main editor recorded, transcribed Chinese and automatically saved the appended text');

  await main.getByRole('button', { name: '最小化' }).click();
  const ball = await page('floating');
  await ball.getByRole('button', { name: '打开速记' }).click();
  const capture = await page('capture');
  const draft = capture.getByRole('textbox', { name: '记下一点什么' });
  await draft.fill('已有草稿。');
  await capture.getByRole('button', { name: '离线', exact: true }).click();
  await record(capture, 6_000);
  await capture.getByText('已追加到正文', { exact: true }).waitFor({ timeout: 45_000 });
  const second = await draft.inputValue();
  assert.match(second, /^已有草稿。\n[^\n]*早上[9九]点.*下午[5五]点/u);
  assert.equal(await capture.evaluate(() => window.desktop.draft()), second);
  await draft.press('Control+Enter');
  await eventually(async () => (await main.evaluate(() => window.desktop.snapshot())).notes.some((note) => note.body === second), 'capture saved as a note');
  console.log('PASS floating capture recorded and saved the local transcript as a draft and a note');
} finally {
  await app?.close().catch(() => {});
  await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
}
