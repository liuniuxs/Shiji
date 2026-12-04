import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { _electron } from 'playwright';

const root = resolve(import.meta.dirname, '..');
const profile = await mkdtemp(join(tmpdir(), 'shiji-ui-'));
const executablePath = process.env.SHIJI_TEST_EXE;
const shots = process.env.SHIJI_SCREENSHOTS;
const electronEnv = { ...process.env, SHIJI_TEST_PROFILE: profile, ELECTRON_ENABLE_LOGGING: '1' };
let app;

function expectTheme(windows, theme) {
  return Promise.all(windows.map((window) => eventually(() => window.evaluate((id) => document.documentElement.dataset.theme === id, theme), `renderer applies ${theme} theme`)));
}

async function checkThemeContrast(window, theme, scheme) {
  const pairs = await window.evaluate(() => {
    const variables = getComputedStyle(document.documentElement);
    const ctx = document.createElement('canvas').getContext('2d');
    const luminance = (color) => {
      ctx.fillStyle = color.startsWith('--') ? variables.getPropertyValue(color).trim() : color;
      ctx.fillRect(0, 0, 1, 1);
      const rgb = [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).map((value) => value / 255);
      const [red, green, blue] = rgb.map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    };
    return [['--ink', '--canvas'], ['--ink', '--paper'], ['--ink', '--panel'], ['--subtle', '--chrome'], ['--subtle', '--hover'], ['--primary', '--tint'], ['white', '--action'], ['white', '--action-hover']].map(([ink, paper]) => {
      const [low, high] = [luminance(ink), luminance(paper)].sort((a, b) => a - b);
      return { ink, paper, ratio: (high + 0.05) / (low + 0.05) };
    });
  });
  for (const { ink, paper, ratio } of pairs) assert.ok(ratio >= 4.5, `${theme} ${scheme}: ${ink} on ${paper} has ${ratio.toFixed(2)}:1 contrast`);
}

async function eventually(fn, label, timeout = 12_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await fn();
    if (result) return result;
    await setTimeout(70);
  }
  throw new Error(`Timed out: ${label}`);
}

async function start() {
  app = await _electron.launch({ executablePath, args: executablePath ? [] : [root], env: electronEnv, cwd: root, timeout: 35_000 });
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'light'; });
  return eventually(() => app.windows().find((window) => window.url().endsWith('#main')), 'main window loaded');
}

async function protocol(task, action) {
  const uri = `shiji-desktop://reminder/${task.id}/${action}?revision=${task.revision}`;
  const program = executablePath ?? await app.evaluate(() => process.execPath);
  await new Promise((success, fail) => {
    const child = spawn(program, executablePath ? [uri] : [root, uri], { env: electronEnv, windowsHide: true, cwd: root });
    child.on('error', fail);
    child.on('exit', (code) => code === 0 ? success() : fail(new Error(`second instance exited ${code}`)));
  });
}

try {
  if (shots) await mkdir(shots, { recursive: true });
  let main = await start();
  const isVisible = (kind) => app.evaluate(({ BrowserWindow }, kind) => BrowserWindow.getAllWindows().some((window) => window.webContents.getURL().endsWith(`#${kind}`) && window.isVisible()), kind);
  const snapshot = () => main.evaluate(() => window.desktop.snapshot());
  await main.getByRole('heading', { name: '最近还没有速记' }).waitFor();
  const emptyCapture = await eventually(() => app.windows().find((window) => window.url().endsWith('#capture')), 'empty capture window ready');
  await emptyCapture.locator('#capture-body:enabled').waitFor();
  assert.equal(await emptyCapture.getByRole('region', { name: '最近记录' }).count(), 0);
  const closeDialog = () => main.getByRole('dialog', { name: '关闭拾记' });
  const closeMain = () => main.getByRole('button', { name: '关闭拾记', exact: true }).click({ timeout: 5000 });
  const nativeClose = () => app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().endsWith('#main')).close();
  });
  await closeMain();
  await closeDialog().waitFor({ timeout: 5000 });
  const minimizeChoice = () => closeDialog().getByRole('button', { name: '最小化到悬浮球' });
  const rememberChoice = () => closeDialog().getByRole('checkbox', { name: '记住我的选择' });
  await eventually(() => minimizeChoice().evaluate((el) => document.activeElement === el), 'minimize is the default close action');
  if (shots) await main.screenshot({ path: join(shots, '拾记-关闭确认.png') });
  await nativeClose();
  assert.equal(await closeDialog().count(), 1);
  await rememberChoice().check();
  await main.keyboard.press('Escape');
  await closeDialog().waitFor({ state: 'hidden' });
  assert.equal(await isVisible('main'), true);
  assert.equal(await isVisible('floating'), false);
  assert.equal((await snapshot()).settings.closeBehavior, 'ask');
  await nativeClose();
  await closeDialog().waitFor();
  assert.equal(await rememberChoice().isChecked(), false);
  await minimizeChoice().click();
  await eventually(async () => !await isVisible('main') && await isVisible('floating'), 'one-time minimize shows the floating ball');
  assert.equal((await snapshot()).settings.closeBehavior, 'ask');
  await main.evaluate(() => window.desktop.showMain());
  await eventually(() => isVisible('main'), 'main restored after one-time minimize');
  await closeMain();
  await rememberChoice().check();
  await minimizeChoice().click();
  await eventually(async () => !await isVisible('main') && await isVisible('floating'), 'remembered minimize shows the floating ball');
  assert.equal((await snapshot()).settings.closeBehavior, 'minimize');
  await main.evaluate(() => window.desktop.showMain());
  await eventually(() => isVisible('main'), 'main restored after testing the close prompt');
  console.log('PASS first close asks, native close uses the same prompt, and Escape or one-time minimize leaves the choice unset');
  const defaultHotkeyRegistered = await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Ctrl+Alt+N'));
  if (process.env.SHIJI_TEST_SHARED_DESKTOP === '1' && !defaultHotkeyRegistered) {
    await main.getByText('可从托盘速记', { exact: true }).waitFor();
  } else {
    assert.equal(defaultHotkeyRegistered, true);
  }
  const body = main.getByRole('textbox', { name: '笔记正文' });
  const title = main.getByRole('textbox', { name: '笔记标题' });
  await main.getByRole('button', { name: /记一条 Ctrl/ }).click();
  await body.waitFor({ timeout: 5_000 });
  await eventually(() => body.evaluate((el) => document.activeElement === el), 'new note focuses the main editor');
  assert.equal(await isVisible('capture'), false);
  assert.equal((await snapshot()).notes.length, 0);
  await main.getByRole('button', { name: /今日待办/ }).click();
  assert.equal((await snapshot()).notes.length, 0, 'leaving a blank editor does not create a note');
  await main.keyboard.press('Control+n');
  await eventually(() => body.evaluate((el) => document.activeElement === el), 'Ctrl+N from a different page focuses the main editor');
  const initialBody = '供应商例会\n报价按照 200 套核算。\n明早发新版报价';
  await body.fill(initialBody);
  await main.getByText('已保存到本机', { exact: true }).waitFor();
  const saved = (await snapshot()).notes[0];
  assert.equal(saved.body, initialBody);
  assert.equal(await body.evaluate((el) => document.activeElement === el), true);
  assert.equal(await isVisible('capture'), false);

  await body.evaluate((el) => el.setSelectionRange(el.value.lastIndexOf('明早'), el.value.length));
  await main.getByRole('button', { name: '设提醒' }).click();
  if (shots) await main.screenshot({ path: join(shots, '拾记-提醒选择器.png') });
  await main.getByRole('button', { name: /明天早上/ }).click();
  const first = await eventually(async () => (await snapshot()).tasks[0], 'inline reminder saved');
  assert.equal(first.quote, '明早发新版报价');
  assert.equal(first.noteId, saved.id);
  assert.equal(await main.evaluate(() => window.desktop.draft()), '');

  await body.press('Control+End');
  await body.press('Enter');
  await body.pressSequentially('cc sourcing team', { delay: 90 });
  const interim = (await snapshot()).notes.find((note) => note.id === saved.id);
  assert.match(interim.body, /cc sourcing/);
  await title.fill('客户报价跟进');
  await body.fill(`${initialBody}\n请抄送采购`);
  await main.getByRole('button', { name: '设置', exact: true }).click();
  const floatingPage = await eventually(() => app.windows().find((window) => window.url().endsWith('#floating')), 'floating renderer ready');
  const themedWindows = [main, emptyCapture, floatingPage];
  await Promise.all(themedWindows.map((window) => window.emulateMedia({ colorScheme: null })));
  const expectScheme = (scheme) => Promise.all(themedWindows.map((window) => eventually(() => window.evaluate((expected) => getComputedStyle(document.documentElement).colorScheme === expected, scheme), `renderer follows ${scheme} system appearance`)));
  const appearance = main.getByRole('radiogroup', { name: '外观' });
  const themeOptions = appearance.getByRole('radio');
  assert.equal(await themeOptions.count(), 8);
  assert.ok(await themeOptions.first().isChecked());
  await expectTheme(themedWindows, 'classic');
  const accent = () => main.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--primary').trim());
  const classicAccent = await accent();
  const finalTheme = await themeOptions.evaluateAll(async ([first, second]) => {
    second.click();
    first.click();
    return (await window.desktop.snapshot()).settings.theme;
  });
  assert.equal(finalTheme, 'classic', 'two selections before an IPC response preserve the last choice');
  await expectTheme(themedWindows, 'classic');
  const hotkeyDraft = main.getByRole('textbox', { name: '全局速记快捷键' });
  const savedHotkey = await hotkeyDraft.inputValue();
  await hotkeyDraft.fill('Ctrl+Alt+K');
  await themeOptions.first().press('ArrowRight');
  await expectTheme(themedWindows, 'ink-blue');
  await eventually(() => themeOptions.nth(1).isChecked(), 'keyboard selects the next palette');
  assert.equal((await snapshot()).settings.theme, 'ink-blue');
  assert.notEqual(await accent(), classicAccent);
  assert.equal(await hotkeyDraft.inputValue(), 'Ctrl+Alt+K');
  assert.equal((await snapshot()).settings.hotkey, savedHotkey);
  await hotkeyDraft.fill(savedHotkey);
  const labels = await appearance.locator('.theme-label').allTextContents();
  const ids = await themeOptions.evaluateAll((options) => options.map((option) => option.value));
  for (const scheme of ['dark', 'light']) {
    await app.evaluate(({ nativeTheme }, scheme) => { nativeTheme.themeSource = scheme; }, scheme);
    await expectScheme(scheme);
    for (const [index, id] of ids.entries()) {
      await appearance.getByText(labels[index], { exact: true }).click();
      await expectTheme(themedWindows, id);
      await checkThemeContrast(main, id, scheme);
    }
    await appearance.getByText('珊瑚红', { exact: true }).click();
    await expectTheme(themedWindows, 'coral');
    assert.ok(await floatingPage.locator('.floating-capture').evaluate((ball) => getComputedStyle(ball).backgroundImage.startsWith('linear-gradient')));
    if (shots) await main.screenshot({ path: join(shots, `拾记-换肤-${scheme}.png`) });
  }
  await Promise.all([main, floatingPage].map((window) => window.emulateMedia({ forcedColors: 'active' })));
  try {
    assert.ok(await appearance.locator('input:checked + .theme-preview svg').isVisible());
    const highContrastBall = await floatingPage.locator('.floating-capture').evaluate((button) => {
      const style = getComputedStyle(button);
      return style.backgroundImage === 'none' && style.color !== style.backgroundColor && getComputedStyle(button.querySelector('svg')).display === 'block';
    });
    assert.ok(highContrastBall);
  } finally {
    await Promise.all([main, floatingPage].map((window) => window.emulateMedia({ forcedColors: null })));
  }
  console.log('PASS keyboard theme selection, immediate persistence, unsaved setting protection, all window themes, and contrast in both modes');
  const changed = await eventually(async () => (await snapshot()).notes.find((note) => note.id === saved.id && note.title === '客户报价跟进' && note.body.endsWith('请抄送采购')), 'latest edit saved after leaving the editor');
  assert.equal(changed.id, saved.id);
  await main.getByRole('button', { name: /全部笔记/ }).click();
  await main.getByRole('option', { name: /客户报价跟进/ }).click();
  assert.equal(await body.inputValue(), `${initialBody}\n请抄送采购`);
  console.log('PASS new note autofocus, no blank notes, automatic SQLite saves, and editing without a capture window');

  await body.evaluate((el) => el.setSelectionRange(el.value.indexOf('报价按照'), el.value.indexOf('。') + 1));
  await main.getByRole('button', { name: '设提醒' }).click();
  await main.getByRole('button', { name: '1 小时后' }).click();
  await eventually(async () => (await snapshot()).tasks.length === 2, 'second task attached to same note');
  const search = main.getByRole('textbox', { name: '搜索笔记' });
  await search.fill('２００ 套');
  await main.getByRole('option', { name: /客户报价跟进/ }).waitFor();
  await main.getByRole('button', { name: '清除搜索' }).click();
  await main.getByRole('button', { name: '今日待办' }).click();
  await main.getByRole('button', { name: '打开原文 明早发新版报价' }).click();
  const selection = await eventually(() => body.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd)), 'quote selected');
  assert.equal(selection, first.quote);
  console.log('PASS autosave, normalized search, multiple reminders and source selection');

  await main.getByRole('button', { name: '今日待办' }).click();
  if (shots) await main.screenshot({ path: join(shots, '拾记-今日待办.png') });
  await main.getByRole('button', { name: '新建待办' }).click();
  await main.getByRole('textbox', { name: '待办内容' }).fill('回拨客户电话');
  await main.getByRole('button', { name: '提醒时间' }).click();
  await main.getByRole('button', { name: '1 小时后' }).click();
  await main.getByRole('button', { name: '保存待办' }).click();
  await eventually(async () => (await snapshot()).tasks.length === 3, 'standalone task');
  await main.getByRole('button', { name: '稍后 10 分钟 回拨客户电话' }).click();
  assert.ok((await snapshot()).tasks.find(({ title }) => title === '回拨客户电话').dueAt < Date.now() + 11 * 60_000);
  await main.getByRole('button', { name: '完成 回拨客户电话' }).click();
  await main.getByRole('button', { name: /已完成/ }).click();
  await main.getByRole('button', { name: '重新打开 回拨客户电话' }).waitFor();
  console.log('PASS standalone task, 10-minute snooze and completion');

  await main.getByRole('button', { name: /全部笔记/ }).click();
  const originalNote = (await snapshot()).notes[0];
  await main.getByRole('option').first().click();
  const otherNote = await main.evaluate(() => window.desktop.capture('列表删除测试'));
  const noteBody = main.getByRole('textbox', { name: '笔记正文' });
  const deleteFromList = main.getByRole('button', { name: '删除笔记：列表删除测试', exact: true });
  await deleteFromList.click({ timeout: 5000 });
  const trashDialog = main.getByRole('dialog', { name: '移至回收站', exact: true });
  if (shots) await main.screenshot({ path: join(shots, '拾记-移至回收站.png') });
  assert.equal(await trashDialog.getByText('列表删除测试', { exact: true }).count(), 1);
  await trashDialog.getByRole('button', { name: '取消' }).click();
  assert.equal((await snapshot()).notes.find(({ id }) => id === otherNote.id).deletedAt, null);
  assert.equal(await noteBody.inputValue(), originalNote.body, 'opening delete for another row keeps the current editor');
  await main.getByRole('option', { name: /列表删除测试/ }).click();
  await noteBody.fill('列表删除测试\n删除前的最新编辑');
  await deleteFromList.click();
  await trashDialog.getByRole('button', { name: '移至回收站', exact: true }).click();
  await deleteFromList.waitFor({ state: 'detached' });
  assert.equal(await noteBody.inputValue(), originalNote.body, 'a remaining note opens after the selected note is deleted');
  await main.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: /^回收站/ }).click();
  assert.equal(await main.getByRole('button', { name: /^删除笔记：/ }).count(), 0);
  await main.locator('.markdown').getByText('删除前的最新编辑', { exact: true }).waitFor();
  await main.getByRole('button', { name: '恢复笔记' }).click();
  await eventually(async () => (await snapshot()).notes.find(({ id }) => id === otherNote.id).deletedAt === null, 'list-deleted note restored');
  await main.getByRole('button', { name: '设置', exact: true }).click();
  if (shots) await main.screenshot({ path: join(shots, '拾记-设置.png') });
  const about = main.getByRole('region', { name: '关于拾记' });
  await about.waitFor({ timeout: 5_000 });
  await about.getByText('liuniuxs@163.com', { exact: true }).waitFor();
  const version = await app.evaluate(({ app }) => app.getVersion());
  await about.getByText(version, { exact: true }).waitFor();
  const openedLinks = await app.evaluateHandle(({ shell }) => {
    const original = shell.openExternal;
    const urls = [];
    shell.openExternal = async (url) => { urls.push(url); };
    return { urls, restore: () => { shell.openExternal = original; } };
  });
  try {
    const links = ['http://knowledgebook.cn', 'https://github.com/liuniuxs'];
    for (const url of links) {
      const link = about.getByRole('link', { name: url });
      assert.equal(await link.getAttribute('href'), url);
      await link.click();
    }
    await eventually(async () => await openedLinks.evaluate(({ urls }) => urls.length) === links.length, 'author links reach the system browser');
    assert.deepEqual(await openedLinks.evaluate(({ urls }) => urls), links);
    await assert.rejects(main.evaluate(() => window.desktop.openAuthorLink('https://example.invalid')), /Unsupported author link/);
  } finally {
    await openedLinks.evaluate(({ restore }) => restore());
    await openedLinks.dispose();
  }
  console.log('PASS settings show author, application version and approved external links');
  const nativeRegistration = await app.evaluateHandle(({ globalShortcut }) => {
    const original = globalShortcut.register;
    const registration = { activate: undefined, restore: () => { globalShortcut.register = original; } };
    globalShortcut.register = (hotkey, callback) => {
      if (hotkey === 'Ctrl+Alt+J') registration.activate = callback;
      return original.call(globalShortcut, hotkey, callback);
    };
    return registration;
  });
  try {
    await main.getByRole('textbox', { name: '全局速记快捷键' }).fill('Ctrl+Alt+J');
    await main.getByRole('button', { name: '保存设置' }).click();
    await main.getByRole('status').getByText('设置已保存。').waitFor();
    assert.equal(await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Ctrl+Alt+J')), true);
    const noteCountBeforeShortcut = (await snapshot()).notes.length;
    await closeMain();
    await eventually(() => isVisible('floating'), 'floating ball shown before global quick note');
    await nativeRegistration.evaluate(({ activate }) => activate());
    await eventually(async () => await isVisible('main') && !await isVisible('floating') && !await isVisible('capture'), 'global shortcut shows only the main window');
    await eventually(() => body.evaluate((el) => document.activeElement === el), 'global shortcut focuses the main editor');
    assert.equal(await body.inputValue(), '');
    assert.equal((await snapshot()).notes.length, noteCountBeforeShortcut);
  } finally {
    await nativeRegistration.evaluate(({ restore }) => restore());
    await nativeRegistration.dispose();
  }
  console.log('PASS trash, recovery, and global shortcut opening a fresh inline note');

  const late = await main.evaluate(() => window.desktop.createTask({ title: '离线到期待办', dueAt: Date.now() - 60_000 }));
  await eventually(async () => (await snapshot()).tasks.find(({ id }) => id === late.id)?.notifiedAt, 'overdue scheduler');
  await closeMain();
  await eventually(async () => !(await isVisible('main')) && !(await isVisible('capture')) && await isVisible('floating'), 'close to tray shows the ball');
  await protocol(first, 'open');
  await main.getByText('来自这条笔记').waitFor();
  await eventually(async () => await isVisible('main') && !(await isVisible('floating')), 'protocol open hides the ball');
  await protocol(first, 'snooze');
  await eventually(async () => (await snapshot()).tasks.find(({ id }) => id === first.id)?.revision !== first.revision, 'protocol snooze');
  await protocol(first, 'complete');
  assert.equal((await snapshot()).tasks.find(({ id }) => id === first.id).completedAt, null);
  console.log('PASS overdue scheduler, tray persistence, protocol open/snooze and stale action rejection');

  if (shots) {
    await main.getByRole('button', { name: /记一条 Ctrl/ }).click();
    await body.fill('周末阅读清单\n整理读到的产品设计案例。');
    await main.getByText('已保存到本机', { exact: true }).waitFor();
    await main.getByRole('button', { name: /记一条 Ctrl/ }).click();
    await body.fill('下次版本讨论\n先验证快捷键唤起时间和提醒到点回原文。');
    await main.getByText('已保存到本机', { exact: true }).waitFor();
    await main.getByRole('button', { name: /全部笔记/ }).click();
    await main.getByRole('option', { name: /客户报价跟进/ }).click();
    await main.screenshot({ path: join(shots, '拾记-主界面.png') });
    const mainWindow = await app.browserWindow(main);
    const original = await mainWindow.evaluate((window) => window.getSize());
    try {
      const minimum = await mainWindow.evaluate((window) => {
        const [width, height] = window.getMinimumSize();
        window.setSize(width, height);
        return [width, height];
      });
      await eventually(() => main.evaluate(([width, height]) => Math.abs(innerWidth - width) <= 2 && Math.abs(innerHeight - height) <= 2, minimum), 'minimum main window size reached');
      await main.screenshot({ path: join(shots, '拾记-最小主窗口.png') });
    } finally {
      await mainWindow.evaluate((window, [width, height]) => window.setSize(width, height), original);
    }
  }

  await app.close(); app = undefined;
  main = await start();
  await main.getByRole('option', { name: /客户报价跟进/ }).waitFor();
  assert.equal((await snapshot()).settings.hotkey, 'Ctrl+Alt+J');
  assert.equal((await snapshot()).settings.closeBehavior, 'minimize');
  assert.equal((await snapshot()).settings.theme, 'coral');
  assert.equal(await main.evaluate(() => window.appearance.theme), 'coral');
  await expectTheme([main], 'coral');
  const sqlite = await readFile(join(profile, 'shiji.sqlite'));
  assert.equal(sqlite.subarray(0, 16).toString(), 'SQLite format 3\x00');
  console.log('PASS restart persistence and SQLite file format');

  assert.equal(await isVisible('floating'), false);
  await main.getByRole('button', { name: '最小化' }).click();
  const floating = await eventually(() => app.windows().find((window) => window.url().endsWith('#floating')), 'floating button window created');
  await eventually(() => isVisible('floating'), 'floating button visible after minimize');
  const placement = await app.evaluate(({ BrowserWindow, screen }) => {
    const windows = BrowserWindow.getAllWindows();
    const main = windows.find((window) => window.webContents.getURL().endsWith('#main'));
    const ball = windows.find((window) => window.webContents.getURL().endsWith('#floating'));
    return { bounds: ball.getBounds(), workArea: screen.getDisplayMatching(main.getNormalBounds()).workArea, alwaysOnTop: ball.isAlwaysOnTop() };
  });
  assert.equal(placement.alwaysOnTop, true);
  const rightInset = placement.workArea.x + placement.workArea.width - placement.bounds.x - placement.bounds.width;
  const bottomInset = placement.workArea.y + placement.workArea.height - placement.bounds.y - placement.bounds.height;
  // Windows rounds between physical pixels and Electron's display coordinates.
  assert.ok(Math.abs(rightInset - 16) <= 2, `unexpected right inset ${rightInset}`);
  assert.ok(Math.abs(bottomInset - 24) <= 2, `unexpected bottom inset ${bottomInset}`);
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().endsWith('#main')).isMinimized()), true);
  const ball = floating.getByRole('button', { name: '打开速记' });
  const quick = await eventually(() => app.windows().find((window) => window.url().endsWith('#capture')), 'quick capture window ready');
  const floatingBounds = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().endsWith('#floating')).getBounds());
  // Playwright sends renderer mouse events without moving the OS cursor.
  const cursor = await app.evaluateHandle(({ screen }) => {
    const original = screen.getCursorScreenPoint;
    let point;
    screen.getCursorScreenPoint = () => point ?? original.call(screen);
    return { set: (next) => { point = next; }, restore: () => { screen.getCursorScreenPoint = original; } };
  });
  async function dragBall(x, y, expectedX = x) {
    const from = await floatingBounds();
    const box = await ball.boundingBox();
    const center = { x: Math.floor(box.x + box.width / 2), y: Math.floor(box.y + box.height / 2) };
    await cursor.evaluate(({ set }, point) => set(point), { x: from.x + center.x, y: from.y + center.y });
    await floating.mouse.move(center.x, center.y);
    await floating.mouse.down();
    await cursor.evaluate(({ set }, point) => set(point), { x: x + center.x, y: y + center.y });
    await floating.mouse.move(center.x + 1, center.y);
    await eventually(async () => {
      const bounds = await floatingBounds();
      return Math.abs(bounds.x - x) <= 2 && Math.abs(bounds.y - y) <= 2;
    }, 'floating ball follows the cursor during drag', 3_000);
    await floating.mouse.up();
    return eventually(async () => {
      const bounds = await floatingBounds();
      return Math.abs(bounds.x - expectedX) <= 2 && Math.abs(bounds.y - y) <= 2 && bounds;
    }, 'floating ball settles at the released position', 3_000);
  }
  async function expectBallShape(docked) {
    await eventually(() => ball.evaluate((button, docked) => {
      const { width, height, right, top, left } = button.getBoundingClientRect();
      const style = getComputedStyle(button);
      const hits = (x, y) => button.contains(document.elementFromPoint(x, y));
      if (!docked) return width === 48 && height === 48 && style.borderTopRightRadius === '50%';
      return width === 24 && height === 48 && Math.abs(right - innerWidth) <= 1 &&
        style.borderTopLeftRadius === '24px' && style.borderBottomLeftRadius === '24px' &&
        style.borderTopRightRadius === '0px' && style.borderBottomRightRadius === '0px' &&
        hits(right - 2, top + 2) && hits(left + 2, top + 24) && !hits(left + 2, top + 2);
    }, docked), docked ? 'docked button is a clickable left semicircle' : 'floating button is a full circle', 3_000);
  }
  async function dockBall(workArea, y) {
    const right = workArea.x + workArea.width - 64;
    const docked = await dragBall(right - 14, y, right - 2);
    await expectBallShape(true);
    const icon = await ball.boundingBox();
    const rightInset = workArea.x + workArea.width - docked.x - icon.x - icon.width;
    assert.ok(rightInset >= 0 && rightInset <= 4, `the semicircle stays inside the right edge, inset ${rightInset}`);
    assert.ok(docked.x + icon.x >= workArea.x);
    assert.ok(docked.y + icon.y >= workArea.y);
    assert.ok(docked.y + icon.y + icon.height <= workArea.y + workArea.height);
    assert.equal(await isVisible('floating'), true);
    return docked;
  }

  let releasedBounds;
  try {
    const { bounds, workArea } = placement;
    const left = workArea.x + 8;
    const top = workArea.y + 8;
    const bottom = workArea.y + workArea.height - bounds.height - 8;
    const centerX = workArea.x + Math.floor((workArea.width - bounds.width) / 2);
    const centerY = workArea.y + Math.floor((workArea.height - bounds.height) / 2);
    await expectBallShape(false);
    await dragBall(centerX, centerY);
    await dragBall(left, top);
    await dockBall(workArea, top);
    await dragBall(left, bottom);
    for (const area of await app.evaluate(({ screen }) => screen.getAllDisplays().map(({ workArea }) => workArea))) {
      await dockBall(area, area.y + Math.floor(area.height / 2));
    }
    const docked = await dockBall(workArea, bottom);
    await expectTheme([floating], 'coral');
    assert.equal(await floating.evaluate(() => window.appearance.theme), 'coral');
    assert.ok(await ball.evaluate((button) => getComputedStyle(button).backgroundImage.startsWith('linear-gradient') && getComputedStyle(button.querySelector('svg')).display === 'block'));
    if (shots) await floating.screenshot({ path: join(shots, '拾记-换肤半球.png'), omitBackground: true });
    await ball.click();
    await eventually(() => isVisible('capture'), 'single click on a docked ball opens capture');
    await quick.locator('textarea').press('Escape');
    await eventually(() => isVisible('floating'), 'docked ball returns after capture');
    assert.deepEqual(await floatingBounds(), docked);
    await expectBallShape(true);
    await ball.dblclick();
    await eventually(() => isVisible('main'), 'double click on a docked ball restores main');
    await main.locator('.window-controls button').first().click();
    await eventually(() => isVisible('floating'), 'docked ball returns after minimizing main');
    assert.deepEqual(await floatingBounds(), docked);
    await expectBallShape(true);
    releasedBounds = await dragBall(centerX, centerY);
    await expectBallShape(false);
  } finally {
    await cursor.evaluate(({ restore }) => restore());
    await cursor.dispose();
  }
  assert.ok(Math.abs(releasedBounds.width - placement.bounds.width) <= 2, 'repeated moves preserve the window size');
  await setTimeout(600);
  assert.deepEqual(await floatingBounds(), releasedBounds, 'floating ball stays at the center after release');
  assert.equal(await isVisible('capture'), false, 'dragging does not open quick capture');
  assert.equal(await isVisible('main'), false, 'dragging does not restore the main window');
  console.log('PASS floating button becomes a clickable semicircle on each display and undocks as a circle');
  const text = quick.getByRole('textbox', { name: '记下一点什么' });
  if (shots) {
    await floating.screenshot({ path: join(shots, '拾记-悬浮球.png'), omitBackground: true });
  }
  const recentBodies = [
    '更早的记录\n这条应被排除',
    '速记预览一\n第一条的摘要',
    '速记预览二\n第二条的摘要',
    '速记预览三\n第一段\n\n' + '很长的一行 '.repeat(140) + '\n结尾',
    '速记预览四\n第四条的摘要',
    '删除的速记\n这条应被排除',
  ];
  await main.evaluate(async (bodies) => {
    for (const body of bodies) {
      const note = await window.desktop.capture(body);
      if (body === bodies.at(-1)) await window.desktop.trash(note.id, true);
      await new Promise((resolve) => setTimeout(resolve, 16));
    }
  }, recentBodies);
  await ball.click();
  await eventually(() => isVisible('capture'), 'capture opened by floating button');
  await eventually(() => text.evaluate((el) => document.activeElement === el), 'floating capture focused');
  await eventually(async () => !(await isVisible('floating')), 'ball hidden while writing');
  const recent = quick.getByRole('region', { name: '最近记录' });
  const rows = recent.getByRole('listitem');
  await recent.waitFor({ timeout: 5000 });
  assert.deepEqual(await rows.locator('strong').allTextContents(), ['速记预览四', '速记预览三', '速记预览二', '速记预览一']);
  assert.equal(await rows.first().getByText('第四条的摘要', { exact: true }).count(), 1);
  assert.match(await rows.first().locator('time').innerText(), /\S/);
  await text.fill('悬浮球速记测试');
  await recent.locator('.capture-note').filter({ hasText: '速记预览三' }).click();
  const preview = quick.getByRole('region', { name: '速记预览三' });
  await preview.waitFor();
  assert.equal(await preview.getByRole('heading', { name: '速记预览三' }).count(), 1);
  assert.equal(await preview.locator('p').textContent(), recentBodies[3].slice('速记预览三\n'.length));
  assert.equal(await text.isVisible(), false);
  await quick.keyboard.press('Control+Enter');
  assert.equal(await quick.evaluate(() => window.desktop.draft()), '悬浮球速记测试');
  assert.equal(await isVisible('capture'), true);
  if (shots) await quick.screenshot({ path: join(shots, '拾记-小窗预览.png') });
  const previewScroller = preview.locator('.capture-preview-body');
  assert.ok(await previewScroller.evaluate((element) => element.scrollHeight > element.clientHeight), 'long preview scrolls independently of its footer');
  await quick.keyboard.press('End');
  await eventually(() => previewScroller.evaluate((element) => element.scrollTop > 0), 'the preview is keyboard-scrollable');
  await quick.keyboard.press('Escape');
  await eventually(() => text.evaluate((el) => document.activeElement === el), 'Escape from preview restores the editor focus');
  assert.equal(await text.inputValue(), '悬浮球速记测试');
  const captureSize = await app.browserWindow(quick);
  const originalSize = await captureSize.evaluate((window) => window.getSize());
  const minimumSize = await captureSize.evaluate((window) => {
    const [width, height] = window.getMinimumSize();
    window.setSize(width, height);
    return [width, height];
  });
  try {
    await eventually(() => quick.evaluate(([width, height]) => Math.abs(innerWidth - width) <= 2 && Math.abs(innerHeight - height) <= 2, minimumSize), 'minimum capture size reached');
    await recent.getByRole('list').evaluate((list) => list.scrollTo(0, 0));
    if (shots) await quick.screenshot({ path: join(shots, '拾记-最小速记窗.png') });
    await recent.locator('.capture-note').filter({ hasText: '速记预览一' }).click();
    await quick.getByRole('button', { name: '返回速记' }).click();
    await eventually(() => text.evaluate((el) => document.activeElement === el), 'back button restores editor focus');
    assert.equal(await text.inputValue(), '悬浮球速记测试');
    const deleteRecent = recent.getByRole('button', { name: '删除笔记：速记预览四', exact: true });
    const quickTrash = quick.getByRole('dialog', { name: '移至回收站', exact: true });
    await deleteRecent.click();
    await quickTrash.waitFor();
    await quick.keyboard.press('Escape');
    await quickTrash.waitFor({ state: 'hidden' });
    assert.equal(await isVisible('capture'), true, 'Escape cancels deletion without hiding capture');
    await deleteRecent.click();
    await quickTrash.getByRole('button', { name: '移至回收站', exact: true }).click();
    await deleteRecent.waitFor({ state: 'detached' });
    assert.equal(await rows.last().locator('strong').innerText(), '更早的记录');
    assert.equal(await text.inputValue(), '悬浮球速记测试');
    assert.ok((await snapshot()).notes.find(({ body }) => body === recentBodies[4]).deletedAt);
    await quick.getByRole('button', { name: '提醒', exact: true }).click();
    const reminder = quick.getByRole('dialog', { name: '设置提醒时间' });
    await reminder.getByRole('button', { name: '自定义时间' }).click();
    const reminderFits = await reminder.evaluate((element) => {
      const { left, top, right, bottom } = element.getBoundingClientRect();
      return left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight;
    });
    assert.ok(reminderFits, 'custom reminder popover fits the minimum capture window');
    if (shots) await quick.screenshot({ path: join(shots, '拾记-小窗提醒.png') });
    await reminder.getByRole('button', { name: '取消设置提醒' }).click();
    const saveBounds = await quick.getByRole('button', { name: /保存/ }).evaluate((element) => {
      const { right, bottom } = element.getBoundingClientRect();
      return { right, bottom, width: innerWidth, height: innerHeight };
    });
    assert.ok(saveBounds.right <= saveBounds.width && saveBounds.bottom <= saveBounds.height, `save remains in the viewport at minimum size ${JSON.stringify(saveBounds)}`);
  } finally {
    await captureSize.evaluate((window, [width, height]) => window.setSize(width, height), originalSize);
  }
  await text.press('Escape');
  await eventually(() => isVisible('floating'), 'ball returns after dismissing capture');
  assert.deepEqual(await floatingBounds(), releasedBounds);
  await ball.click();
  await eventually(() => isVisible('capture'), 'capture reopened by floating button');
  assert.equal(await text.inputValue(), '悬浮球速记测试');
  await text.press('Control+Enter');
  await eventually(() => isVisible('floating'), 'ball returns after saving');
  if (shots) {
    await ball.click();
    await eventually(() => isVisible('capture'), 'reopen for capture screenshot');
    await text.fill('会议速记\n周五前确认新版报价。');
    await quick.screenshot({ path: join(shots, '拾记-悬浮速记.png') });
    await text.press('Escape');
    await eventually(() => isVisible('floating'), 'ball visible again');
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().endsWith('#main')).restore());
  await eventually(async () => !(await isVisible('floating')), 'ball hidden when main restored from taskbar');
  await main.getByRole('option', { name: /悬浮球速记测试/ }).waitFor();
  await main.getByRole('button', { name: '最小化' }).click();
  await eventually(() => isVisible('floating'), 'ball visible on repeat minimize');
  assert.deepEqual(await floatingBounds(), releasedBounds);
  await ball.click();
  await quick.getByRole('button', { name: '打开拾记' }).click();
  await eventually(async () => await isVisible('main') && !(await isVisible('capture')) && !(await isVisible('floating')), 'capture can return to main without leaving the ball');
  await closeMain();
  await eventually(async () => !(await isVisible('main')) && await isVisible('floating'), 'ball visible after close to tray');
  await ball.click();
  await eventually(async () => await isVisible('capture') && !(await isVisible('floating')) && await text.evaluate((element) => document.activeElement === element), 'ball from close to tray opens and focuses capture');
  await text.press('Escape');
  await eventually(() => isVisible('floating'), 'ball from close to tray returns after dismissing capture');
  await ball.click();
  await quick.getByRole('button', { name: '打开拾记' }).click();
  await eventually(async () => await isVisible('main') && !(await isVisible('capture')) && !(await isVisible('floating')), 'reopening a hidden main window hides the ball');
  console.log('PASS floating capture on minimize and close to tray, editor focus, drafts, saving, and main window return');

  await main.getByRole('button', { name: '设置', exact: true }).click();
  await main.getByRole('button', { name: '最小化' }).click();
  await eventually(() => isVisible('floating'), 'ball visible before testing preview navigation');
  await ball.click();
  await recent.locator('.capture-note').filter({ hasText: '悬浮球速记测试' }).waitFor();
  assert.match(await rows.first().innerText(), /悬浮球速记测试/);
  assert.equal(await rows.first().getByText('悬浮球速记测试', { exact: true }).count(), 1);
  await recent.locator('.capture-note').filter({ hasText: '速记预览三' }).click();
  await quick.getByRole('button', { name: '在主窗口编辑' }).click();
  await eventually(async () => await isVisible('main') && !await isVisible('capture'), 'preview returns to the main window');
  await main.getByRole('option', { name: /速记预览三/, selected: true }).waitFor();
  assert.equal(await main.getByRole('textbox', { name: '笔记正文' }).inputValue(), recentBodies[3]);
  await main.getByRole('button', { name: '设置', exact: true }).click();
  await main.getByRole('button', { name: '最小化' }).click();
  await eventually(() => isVisible('floating'), 'ball visible before opening all notes');
  await ball.click();
  await recent.getByRole('button', { name: '全部笔记' }).click();
  await eventually(async () => await isVisible('main') && !await isVisible('capture') && await main.getByRole('button', { name: /全部笔记/ }).getAttribute('aria-current') === 'page', 'all notes opens the notes page');
  console.log('PASS four latest active notes, full preview, shortcut isolation, draft focus, and navigation to the main window');

  await main.getByRole('button', { name: '设置', exact: true }).click();
  const selectedPage = main.getByRole('button', { name: '设置', exact: true });
  await eventually(async () => await selectedPage.getAttribute('aria-current') === 'page', 'settings selected before minimizing');
  const mainWindowState = () => app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().endsWith('#main'));
    return { id: window.id, bounds: window.getNormalBounds(), minimized: window.isMinimized(), focused: window.isFocused() };
  });
  const original = await mainWindowState();
  const captureWindow = await app.browserWindow(quick);
  const captureShows = await captureWindow.evaluateHandle((window) => {
    const events = { count: 0 };
    window.on('show', () => { events.count += 1; });
    return events;
  });
  for (const control of ['最小化', '关闭拾记']) {
    await main.getByRole('button', { name: control, exact: true }).click();
    await eventually(() => isVisible('floating'), `ball visible after ${control}`);
    await ball.dblclick({ delay: 120 });
    await eventually(async () => await isVisible('main') && !(await isVisible('floating')) && (await mainWindowState()).focused, `double-click restores and focuses main after ${control}`);
    const restored = await mainWindowState();
    assert.equal(restored.id, original.id);
    assert.deepEqual(restored.bounds, original.bounds);
    assert.equal(restored.minimized, false);
    assert.equal(await selectedPage.getAttribute('aria-current'), 'page');
    assert.equal(await isVisible('capture'), false);
    assert.equal(await captureShows.evaluate((events) => events.count), 0);
  }
  console.log('PASS double-click restores the same main window from minimize and close without opening capture');

  const closeSetting = () => main.getByRole('combobox', { name: '关闭主窗口时' });
  assert.equal(await closeSetting().inputValue(), 'minimize');
  await closeSetting().selectOption('ask');
  await main.getByRole('button', { name: '保存设置' }).click();
  await main.getByRole('status').getByText('设置已保存。').waitFor();
  await closeMain();
  await closeDialog().waitFor();
  await closeDialog().getByRole('button', { name: '取消' }).click();
  await closeDialog().waitFor({ state: 'hidden' });
  await main.getByRole('button', { name: /记一条 Ctrl/ }).click();
  const exitNote = '退出前立刻编辑的内容';
  const exitEditor = () => main.getByRole('textbox', { name: '笔记正文' });
  await exitEditor().fill('先保存这条笔记');
  await main.getByText('已保存到本机', { exact: true }).waitFor();
  await exitEditor().fill(exitNote);
  await nativeClose();
  await rememberChoice().check();
  await Promise.all([app.waitForEvent('close', { timeout: 12_000 }), closeDialog().getByRole('button', { name: '退出拾记' }).click()]);
  app = undefined;
  main = await start();
  assert.equal((await snapshot()).settings.closeBehavior, 'quit');
  assert.ok((await snapshot()).notes.some((note) => note.body === exitNote));
  await main.getByRole('option', { name: /退出前立刻编辑的内容/ }).click();
  await main.evaluate(() => {
    const schedule = window.setTimeout.bind(window);
    window.setTimeout = (callback, delay, ...args) => schedule(callback, delay === 350 ? 60_000 : delay, ...args);
  });
  await exitEditor().fill(exitNote + '，再次编辑');
  assert.ok((await snapshot()).notes.some((note) => note.body === exitNote), 'the debounced update is still pending before close');
  await Promise.all([app.waitForEvent('close', { timeout: 12_000 }), nativeClose()]);
  app = undefined;
  main = await start();
  assert.ok((await snapshot()).notes.some((note) => note.body === exitNote + '，再次编辑'));
  console.log('PASS settings restore the prompt, both exit paths save pending edits, and remembered quit survives restart');
} finally {
  await app?.close().catch(() => {});
  await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
}