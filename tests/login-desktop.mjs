import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { _electron } from 'playwright';

const root = resolve(import.meta.dirname, '..');
const profile = await mkdtemp(join(tmpdir(), 'shiji-login-'));
const executablePath = process.env.SHIJI_TEST_EXE;
const verifyRegistry = process.platform === 'win32' && Boolean(executablePath);
const launcher = process.env.SHIJI_TEST_INSTALL_LAUNCHER ?? executablePath;
const loginName = `com.squirrel.Shiji.Shiji.${basename(profile)}`;
const runKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const approvalKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run';
let app;

async function launch(args = []) {
  app = await _electron.launch({ executablePath, args: [...(executablePath ? [] : [root]), ...args], cwd: root,
    env: { ...process.env, SHIJI_TEST_PROFILE: profile, SHIJI_TEST_LOGIN: verifyRegistry ? '1' : '0' } });
}

async function close() {
  await app?.close();
  app = undefined;
}

function page(kind) {
  return app.windows().find((window) => window.url().endsWith(`#${kind}`));
}

function isVisible(kind) {
  return app.evaluate(({ BrowserWindow }, kind) => BrowserWindow.getAllWindows().some((window) =>
    window.webContents.getURL().endsWith(`#${kind}`) && window.isVisible()), kind);
}

async function eventually(check, label) {
  const end = Date.now() + 10_000;
  while (Date.now() < end) {
    const result = await check();
    if (result) return result;
    await setTimeout(80);
  }
  assert.fail(label);
}

function registry(action, key, ...args) {
  const result = spawnSync('reg.exe', [action, key, '/v', loginName, ...args], { encoding: 'utf8', windowsHide: true });
  if (result.error) throw result.error;
  return result;
}

function loginCommand() {
  const { stdout, status } = registry('query', runKey);
  return status === 0 ? stdout.match(/\bREG_SZ\s+([^\r\n]+)/)?.[1].trim() : undefined;
}

async function setAutoLaunch(enabled, openSettings = false) {
  const main = page('main');
  if (openSettings) await main.getByRole('button', { name: '设置', exact: true }).click();
  await main.getByRole('checkbox', { name: /登录 Windows 后启动/ }).setChecked(enabled);
  await main.getByRole('button', { name: '保存设置' }).click();
  const feedback = main.getByRole('status').getByText('设置已保存。').or(main.getByRole('alert'));
  await feedback.waitFor({ timeout: 5000 });
  assert.equal(await feedback.innerText(), '设置已保存。');
}

try {
  let loginArgs = ['--background'];
  let registeredCommand;
  await launch();
  await eventually(() => isVisible('main'), 'Normal launch shows the main window');
  assert.equal(await isVisible('floating'), false);
  console.log('PASS normal launch opens the main window');
  if (verifyRegistry) {
    await setAutoLaunch(true, true);
    registeredCommand = loginCommand();
    assert.equal(registeredCommand, `"${launcher}" -- --background`);
    loginArgs = registeredCommand.slice(`"${launcher}" `.length).split(' ');
    console.log(`PASS saving the preference registers ${registeredCommand}`);
  }
  await close();

  await launch(loginArgs);
  const floating = await eventually(() => page('floating'), 'Login launch creates the floating button window');
  await eventually(() => isVisible('floating'), 'Login launch shows the floating button');
  assert.equal(await isVisible('main'), false, 'Login launch keeps the main window hidden');
  const ball = floating.getByRole('button', { name: '打开速记' });
  await ball.click();
  await eventually(() => isVisible('capture'), 'Single-click from login startup opens quick capture');
  await page('capture').getByRole('textbox', { name: '记下一点什么' }).press('Escape');
  await eventually(() => isVisible('floating'), 'The floating button returns after capture');
  await ball.dblclick();
  await eventually(() => isVisible('main'), 'Double-click from login startup opens the main window');
  assert.equal(await isVisible('floating'), false);
  console.log('PASS login launch shows the floating button, opens capture and restores the main window');

  if (verifyRegistry) {
    await close();
    assert.equal(registry('delete', runKey, '/f').status, 0);
    await launch();
    await eventually(() => isVisible('main'), 'Normal launch repairs a missing Run value');
    assert.equal(loginCommand(), registeredCommand);
    console.log('PASS a saved startup preference repairs a missing Run value');

    await app.evaluate(({ app }, { name, path }) =>
      app.setLoginItemSettings({ name, path, args: ['--background'], openAtLogin: true, enabled: false }),
    { name: loginName, path: launcher });
    assert.equal(loginCommand(), `"${launcher}" --background`);
    await close();
    await launch();
    await eventually(() => isVisible('main'), 'Normal launch upgrades a Windows-disabled legacy entry');
    assert.equal(loginCommand(), registeredCommand);
    const enabled = await app.evaluate(({ app }, { name, path }) =>
      app.getLoginItemSettings({ path }).launchItems.find((item) => item.scope === 'user' && item.name === name)?.enabled,
    { name: loginName, path: launcher });
    assert.equal(enabled, false);
    console.log('PASS upgrading a legacy Run value preserves the Windows-disabled state');

    await setAutoLaunch(false, true);
    assert.equal(loginCommand(), undefined);
    await close();
    await launch();
    await eventually(() => isVisible('main'), 'Normal launch with automatic startup off');
    assert.equal(loginCommand(), undefined);
    console.log('PASS turning off the preference removes the Run value and leaves it absent after restart');
  }
} finally {
  await close().catch(() => {});
  if (verifyRegistry) {
    registry('delete', runKey, '/f');
    registry('delete', approvalKey, '/f');
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
}
