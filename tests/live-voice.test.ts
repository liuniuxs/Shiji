import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import { LiveVoiceSession } from '../src/main/liveVoice';
import type { LiveVoiceUpdate } from '../src/shared';

const id = '37dd2010-8099-4fa1-8bee-c71246f513c6';
const key = 'sk-local-test-key';

async function fixture() {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return {
    url: `ws://127.0.0.1:${address.port}`,
    server,
    close: () => new Promise<void>((resolve) => {
      for (const client of server.clients) client.terminate();
      server.close(() => resolve());
    }),
  };
}

function send(socket: WebSocket, event: string, sentence?: object, taskId = id) {
  socket.send(JSON.stringify({ header: { event, task_id: taskId }, payload: { output: { sentence } } }));
}

test('streams PCM and returns interim text before finishing, then emits final sentences once', { timeout: 8_000 }, async (t) => {
  const { url, server, close } = await fixture();
  t.after(close);
  const updates: LiveVoiceUpdate[] = [];
  const session = new LiveVoiceSession(id, url, key, (update) => updates.push(update));
  const peer = once(server, 'connection');
  const connected = session.start();
  const [socket, request] = await peer as [WebSocket, { headers: Record<string, unknown> }];
  assert.equal(request.headers.authorization, `Bearer ${key}`);
  const [start] = await once(socket, 'message');
  const task = JSON.parse(start.toString());
  assert.equal(task.header.action, 'run-task');
  assert.equal(task.header.task_id, id);
  assert.equal(task.header.streaming, 'duplex');
  assert.equal(task.payload.model, 'paraformer-realtime-v2');
  assert.equal(task.payload.parameters.sample_rate, 16_000);
  assert.equal(task.payload.parameters.format, 'pcm');
  assert.equal(session.push(new ArrayBuffer(3200)), false);
  send(socket, 'task-started');
  await connected;

  const audio = once(socket, 'message');
  assert.equal(session.push(new ArrayBuffer(3200)), true);
  const [chunk, binary] = await audio;
  assert.equal(binary, true);
  assert.equal(chunk.length, 3200);
  send(socket, 'result-generated', { text: '会议', begin_time: 0, sentence_end: false });
  send(socket, 'result-generated', { text: '忽略', heartbeat: true }, id);
  send(socket, 'result-generated', { text: '忽略', sentence_end: true }, 'other');
  send(socket, 'result-generated', { text: '会议改期。', begin_time: 0, end_time: 1300, sentence_end: true });
  send(socket, 'result-generated', { text: '会议改期。', begin_time: 0, end_time: 1300, sentence_end: true });
  await t.waitFor(() => assert.deepEqual(updates, [
    { id, kind: 'partial', text: '会议' }, { id, kind: 'final', text: '会议改期。' },
  ]));

  const finish = once(socket, 'message');
  session.finish();
  const [finishJson] = await finish;
  assert.equal(JSON.parse(finishJson.toString()).header.action, 'finish-task');
  assert.equal(session.push(new ArrayBuffer(3200)), false);
  send(socket, 'result-generated', { text: '改到周五。', begin_time: 1400, end_time: 1900, sentence_end: true });
  send(socket, 'task-finished');
  await t.waitFor(() => assert.deepEqual(updates.slice(2), [
    { id, kind: 'final', text: '改到周五。' }, { id, kind: 'finished' },
  ]));
});

test('reports a broken connection after confirmed text without replaying it', { timeout: 8_000 }, async (t) => {
  const { url, server, close } = await fixture();
  t.after(close);
  const updates: LiveVoiceUpdate[] = [];
  const session = new LiveVoiceSession(id, url, key, (update) => updates.push(update));
  const peer = once(server, 'connection');
  const connected = session.start();
  const [socket] = await peer as [WebSocket];
  await once(socket, 'message');
  send(socket, 'task-started');
  await connected;
  send(socket, 'result-generated', { text: '已保存。', begin_time: 0, end_time: 800, sentence_end: true });
  await t.waitFor(() => assert.equal(updates[0]?.kind, 'final'));
  socket.terminate();
  await t.waitFor(() => assert.equal(updates[1]?.kind, 'error'));
  assert.equal(updates.length, 2);
});

test('returns a useful error for an unauthorized WebSocket handshake', { timeout: 8_000 }, async (t) => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0, verifyClient: (_, respond) => respond(false, 401) });
  await once(server, 'listening');
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const session = new LiveVoiceSession(id, `ws://127.0.0.1:${address.port}`, key, () => assert.fail('start errors reject the start call'));
  await assert.rejects(session.start(), /API Key/);
});
