import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { _electron } from 'playwright';
import { WebSocketServer } from 'ws';

const root = resolve(import.meta.dirname, '..');
const profile = await mkdtemp(join(tmpdir(), '拾记-实时语音-'));
const executablePath = process.env.SHIJI_TEST_EXE;
const shots = process.env.SHIJI_SCREENSHOTS;
const key = 'sk-local-desktop-test';
const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
let app;
const sessions = [];
const failures = [];

async function eventually(check, label, timeout = 12_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (failures.length) throw failures[0];
    const result = await check();
    if (result) return result;
    await setTimeout(75);
  }
  throw new Error(`Timed out: ${label}`);
}

server.on('connection', (socket, request) => {
  const session = { socket, chunks: 0, nonzero: false, stopped: false, id: undefined };
  sessions.push(session);
  session.send = (event, sentence) => socket.send(JSON.stringify({
    header: { event, task_id: session.id }, payload: { output: { sentence } },
  }));
  session.result = (text, final, begin = 0, end = 1_000) => session.send('result-generated', {
    text, begin_time: begin, end_time: final ? end : null, sentence_end: final,
  });
  socket.on('message', (data, binary) => {
    try {
      assert.equal(request.headers.authorization, `Bearer ${key}`);
      if (binary) {
        assert.ok(session.id && !session.stopped);
        assert.equal(data.length, 3200);
        session.chunks += 1;
        session.nonzero ||= data.some((value) => value !== 0);
        if (session.chunks === 2) session.result('临时识别内容', false);
        return;
      }
      const { header, payload } = JSON.parse(data.toString());
      if (header.action === 'run-task') {
        assert.equal(payload.model, 'paraformer-realtime-v2');
        assert.deepEqual(payload.parameters, { format: 'pcm', sample_rate: 16000 });
        session.id = header.task_id;
        session.send('task-started');
      } else {
        assert.equal(header.action, 'finish-task');
        assert.equal(header.task_id, session.id);
        session.stopped = true;
        session.result('最后一句已定稿。', true, 1000, 1800);
        session.send('task-finished');
      }
    } catch (error) { failures.push(error); }
  });
});

try {
  await once(server, 'listening');
  const url = `ws://127.0.0.1:${server.address().port}`;
  app = await _electron.launch({ executablePath, args: [
    ...(executablePath ? [] : [root]), '--use-fake-device-for-media-stream',
  ], cwd: root, env: { ...process.env, SHIJI_TEST_PROFILE: profile, SHIJI_TEST_VOICE_WS: url } });
  const page = (kind) => eventually(() => app.windows().find((window) => window.url().endsWith(`#${kind}`)), `${kind} window`);
  const main = await page('main');
  main.on('console', (event) => { if (event.type() === 'error') console.error(event.text()); });
  await main.getByRole('button', { name: '记一条', exact: true }).click();
  const mainBody = main.getByRole('textbox', { name: '笔记正文' });
  const live = (window) => window.getByRole('button', { name: '实时录音转文字', exact: true });
  const stop = (window) => window.getByRole('button', { name: '停止实时录音', exact: true });
  await mainBody.fill('已有正文。');
  await live(main).click();
  await main.getByText('配置百炼实时转写').waitFor();
  await main.getByLabel('百炼 API Key').fill(key);
  await main.getByRole('button', { name: '保存密钥' }).click();
  await main.getByText('密钥已保存，点击「录音」开始。').waitFor();
  assert.equal(await main.evaluate(() => window.desktop.liveVoiceConfigured()), true);
  const encrypted = await readFile(join(profile, 'live-voice.key'), 'utf8');
  assert.ok(!encrypted.includes(key) && !Buffer.from(encrypted, 'base64').includes(key));
  assert.equal(sessions.length, 0);
  console.log('PASS the key was encrypted locally and saving it did not start audio streaming');

  async function record(window, index) {
    await live(window).click();
    await eventually(async () => {
      const error = await window.locator('.live-voice-panel [role=alert]').textContent({ timeout: 100 }).catch(() => '');
      if (error) throw new Error(error);
      return sessions[index]?.nonzero && await stop(window).isVisible();
    }, `streaming nonzero audio ${index}`);
    await window.getByText('临时识别内容', { exact: true }).waitFor();
    return sessions[index];
  }
  const first = await record(main, 0);
  assert.equal(await mainBody.inputValue(), '已有正文。');
  first.result('第一句已定稿。', true);
  await eventually(async () => (await main.evaluate(() => window.desktop.snapshot())).notes.some((note) => note.body === '已有正文。\n第一句已定稿。'), 'main autosave before stop');
  assert.equal(first.stopped, false);
  await stop(main).click();
  await main.getByText('实时转写已结束。').waitFor();
  await eventually(async () => (await main.evaluate(() => window.desktop.snapshot())).notes.some((note) => note.body === '已有正文。\n第一句已定稿。\n最后一句已定稿。'), 'main saves last sentence');
  console.log('PASS the main editor showed interim text, saved final text during recording, and flushed the last sentence');

  await main.getByRole('button', { name: '最小化' }).click();
  const ball = await page('floating');
  await ball.getByRole('button', { name: '打开速记' }).click();
  const capture = await page('capture');
  const captureWindow = await app.browserWindow(capture);
  const minimum = await captureWindow.evaluate((window) => {
    const [width, height] = window.getMinimumSize();
    window.setSize(width, height);
    return [width, height];
  });
  await eventually(() => capture.evaluate(([width, height]) => Math.abs(innerWidth - width) <= 2 && Math.abs(innerHeight - height) <= 2, minimum), 'minimum capture size reached');
  const draft = capture.getByRole('textbox', { name: '记下一点什么' });
  await draft.fill('已有草稿。');
  const second = await record(capture, 1);
  const captionsFit = await capture.locator('.live-voice-panel').evaluate((element) => {
    const { left, top, right, bottom } = element.getBoundingClientRect();
    return left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight;
  });
  assert.ok(captionsFit, 'live captions fit inside the minimum capture window');
  if (shots) await capture.screenshot({ path: join(shots, '拾记-实时语音.png') });
  second.result('浮窗已定稿。', true);
  await eventually(async () => await capture.evaluate(() => window.desktop.draft()) === '已有草稿。\n浮窗已定稿。', 'floating draft saved during recording');
  await stop(capture).click();
  await capture.getByText('实时转写已结束。').waitFor();
  assert.equal(await capture.evaluate(() => window.desktop.draft()), '已有草稿。\n浮窗已定稿。\n最后一句已定稿。');
  await draft.press('Control+Enter');
  await eventually(async () => (await main.evaluate(() => window.desktop.snapshot())).notes.some((note) => note.body === '已有草稿。\n浮窗已定稿。\n最后一句已定稿。'), 'floating note saved');
  console.log('PASS the floating editor streamed and saved both its live draft and final note');

  await ball.getByRole('button', { name: '打开速记' }).click();
  await draft.fill('断线测试。');
  const third = await record(capture, 2);
  third.result('断线前已定稿。', true);
  await eventually(async () => await capture.evaluate(() => window.desktop.draft()) === '断线测试。\n断线前已定稿。', 'confirmed text before disconnect');
  third.result('未定稿但可以保留', false);
  await capture.getByText('未定稿但可以保留').waitFor();
  third.socket.terminate();
  await capture.getByRole('button', { name: '保留临时字幕' }).click();
  assert.equal(await capture.evaluate(() => window.desktop.draft()), '断线测试。\n断线前已定稿。\n未定稿但可以保留');
  console.log('PASS a disconnect kept final text and allowed recovery of interim text');

  await draft.fill('收起速记测试。');
  const fourth = await record(capture, 3);
  await draft.press('Escape');
  await eventually(() => fourth.stopped, 'hiding capture finishes the recording');
  await eventually(async () => await capture.evaluate(() => window.desktop.draft()) === '收起速记测试。\n最后一句已定稿。', 'hiding capture saves the final sentence');
  console.log('PASS hiding the floating editor finished the stream and preserved the final sentence');
  assert.equal(failures.length, 0);
} finally {
  await app?.close().catch(() => {});
  for (const client of server.clients) client.terminate();
  await new Promise((resolve) => server.close(resolve));
  await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
}
