import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { join, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { promisify } from 'node:util';
import { _electron } from 'playwright';

const run = promisify(execFile);
const root = resolve(import.meta.dirname, '..');
const path = process.env.SHIJI_TEST_EXE;
if (!path || process.env.SHIJI_ALLOW_REAL_PROFILE !== '1') throw new Error('Use this test only on an installed disposable Windows profile.');
const app = await _electron.launch({ executablePath: path, args: [], env: { ...process.env, ELECTRON_ENABLE_LOGGING: '1' }, cwd: root, timeout: 35_000 });

async function until(test, error) {
  for (let i = 0; i < 60; i++) { const value = await test(); if (value) return value; await setTimeout(200); }
  throw new Error(error);
}
async function invokeToast(body, button) {
  const shell = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
  const result = await run(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(root, 'tests', 'click-toast.ps1'), '-Body', body, '-Button', button], { windowsHide: true, timeout: 25_000 });
  console.log(result.stdout.trim());
}
try {
  const main = await until(() => app.windows().find((candidate) => candidate.url().endsWith('#main')), 'main window unavailable');
  const runtime = await main.evaluate(() => window.desktop.runtime());
  assert.equal(runtime.nativeActions, true);
  console.log('Registered Windows notification protocol');
  for (const [button, action] of [['打开原文', 'open'], ['稍后 10 分钟', 'snooze'], ['完成', 'complete']]) {
    const body = `拾记测试 ${action} ${Date.now()}`;
    const note = await main.evaluate(({ body }) => window.desktop.capture(body, { start: 0, end: body.length, dueAt: Date.now() }), { body });
    const task = await until(async () => (await main.evaluate(() => window.desktop.snapshot())).tasks.find(({ noteId, notifiedAt }) => noteId === note.id && notifiedAt !== null), 'task not handed to Windows');
    await invokeToast(body, button);
    if (action === 'open') await main.locator('.source-context').getByText(body, { exact: true }).waitFor({ timeout: 8000 });
    else {
      const changed = await until(async () => (await main.evaluate(() => window.desktop.snapshot())).tasks.find((item) => item.id === task.id && item.revision !== task.revision), `toast ${action} did not update the task`);
      if (action === 'complete') assert.ok(changed.completedAt);
      if (action === 'snooze') assert.ok(changed.dueAt > Date.now() + 9 * 60_000);
    }
    console.log(`PASS actual Windows toast ${action}`);
  }
} finally { await app.close(); }