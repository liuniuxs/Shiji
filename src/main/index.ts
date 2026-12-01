import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, Notification, powerMonitor, screen, shell, Tray } from 'electron';
import type { IpcMainInvokeEvent, OpenDialogOptions, SaveDialogOptions } from 'electron';
import { execFile, execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { existsSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { authorLinks, channels, noteTitle, SNOOZE_MS } from '../shared';
import type { CaptureReminder, NewTask, OpenTarget, Runtime, Settings, Task, TaskChange } from '../shared';
import { Store, validateSettings } from './store';
import { appUserModelId, parseReminderUri, scheme, toastXml } from './notifications';

const testProfile = process.env.SHIJI_TEST_PROFILE;
const testNative = process.env.SHIJI_TEST_NATIVE === '1';
if (testProfile) app.setPath('userData', resolve(testProfile));
app.setAppUserModelId(appUserModelId);
app.setName('拾记');

const asset = (name: string) => join(app.getAppPath(), 'assets', name);
const reminderIcon = app.isPackaged ? join(process.resourcesPath, 'reminder.png') : asset('reminder.png');
const pagePath = join(__dirname, '../ui/index.html');
const pageUrl = pathToFileURL(pagePath).href;
const recentNotifications = new Map<string, Notification>();
const pendingNotifications = new Set<number>();
const backupSizeLimit = 256 * 1024 * 1024;
const runtime: Runtime = { version: app.getVersion(), hotkeyActive: false, nativeActions: false, notificationStatus: 'unavailable' };
let store: Store;
let main: BrowserWindow | null = null;
let capture: BrowserWindow | null = null;
let floating: BrowserWindow | null = null;
let floatingReady = false;
let floatingMode = false;
let floatingClickTimer: NodeJS.Timeout | undefined;
let doubleClickTime = 500;
let tray: Tray | null = null;
let quitting = false;
let runningHotkey: string | undefined;
let pendingTarget: OpenTarget | undefined;
let mainReady = false;
let captureReady = false;
let requestedCapture = false;
let lastBatchTime = 0;
let retryAfter = 0;
let dueTimer: NodeJS.Timeout | undefined;
let clockTimer: NodeJS.Timeout | undefined;

function emit(channel: string, ...args: unknown[]) {
  for (const window of [main, capture]) {
    if (window && !window.isDestroyed()) window.webContents.send(channel, ...args);
  }
}

function broadcast() { emit(channels.changed, store.snapshot()); }
function runtimeChanged() { emit(channels.runtimeChanged, { ...runtime }); }

function makeWindow(kind: 'main' | 'capture') {
  const small = kind === 'capture';
  const window = new BrowserWindow({
    width: small ? 590 : 1180, height: small ? 410 : 760,
    minWidth: small ? 440 : 930, minHeight: small ? 350 : 620,
    show: false, frame: false, autoHideMenuBar: true, skipTaskbar: small, alwaysOnTop: small,
    backgroundColor: small ? '#ffffff' : '#f7f8fc', icon: asset('icon.ico'),
    title: small ? '速记 · 拾记' : '拾记',
    webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    if (small || !mainReady) hideWindow(window);
    else window.webContents.send(channels.closeRequested, store.settings().closeBehavior);
  });
  if (small) {
    window.on('hide', updateFloating);
  } else {
    window.on('minimize', enterFloatingMode);
    window.on('restore', leaveFloatingMode);
    window.on('show', leaveFloatingMode);
  }
  window.on('closed', () => {
    if (small) { capture = null; captureReady = false; requestedCapture = false; updateFloating(); }
    else { main = null; mainReady = false; leaveFloatingMode(); }
  });
  void window.loadFile(pagePath, { hash: kind }).catch((error) => console.error('窗口载入失败', error));
  return window;
}

function makeFloatingWindow() {
  const window = new BrowserWindow({
    width: 64, height: 64, show: false, frame: false, transparent: true,
    resizable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, icon: asset('icon.ico'),
    title: '拾记 · 打开速记',
    webPreferences: { preload: join(__dirname, 'floating-preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.once('ready-to-show', () => { floatingReady = true; updateFloating(); });
  window.on('hide', cancelFloatingClick);
  window.on('closed', () => { cancelFloatingClick(); floating = null; floatingReady = false; });
  void window.loadFile(pagePath, { hash: 'floating' }).catch((error) => console.error('悬浮球载入失败', error));
  return window;
}

function readDoubleClickTime() {
  if (process.platform !== 'win32') return;
  const registry = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
  execFile(registry, ['query', 'HKCU\\Control Panel\\Mouse', '/v', 'DoubleClickSpeed'], { windowsHide: true, timeout: 2000 }, (error, stdout) => {
    if (error) return;
    const interval = Number(stdout.match(/\bDoubleClickSpeed\s+REG_SZ\s+(\d+)\s*$/im)?.[1]);
    if (interval > 0 && interval <= 5000) doubleClickTime = interval;
  });
}

function cancelFloatingClick() {
  clearTimeout(floatingClickTimer);
  floatingClickTimer = undefined;
}

function updateFloating() {
  if (quitting || !floatingMode || !main || requestedCapture || capture?.isVisible()) {
    floating?.hide();
    return;
  }
  if (!floating) floating = makeFloatingWindow();
  if (!floatingReady) return;
  const { x, y, width, height } = screen.getDisplayMatching(main.getNormalBounds()).workArea;
  const [w, h] = floating.getSize();
  floating.setPosition(x + Math.max(0, width - w - 16), y + Math.max(0, height - h - 24));
  if (!floating.isVisible()) floating.showInactive();
}

function enterFloatingMode() {
  floatingMode = true;
  updateFloating();
}

function leaveFloatingMode() {
  floatingMode = false;
  updateFloating();
}

function hideWindow(window: BrowserWindow) {
  window.hide();
  if (window === main) enterFloatingMode();
}

function reveal(window: BrowserWindow) {
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function deliverTarget() {
  if (!main || !mainReady || !pendingTarget) return;
  main.webContents.send(channels.target, pendingTarget);
  pendingTarget = undefined;
}

function showMain(target?: OpenTarget) {
  leaveFloatingMode();
  if (target) pendingTarget = target;
  if (!main) main = makeWindow('main');
  if (mainReady) { reveal(main); deliverTarget(); }
}

function showMainNote() {
  requestedCapture = false;
  showMain({ newNote: true });
  capture?.hide();
}

function revealCapture() {
  if (!capture || !captureReady || !requestedCapture) return;
  requestedCapture = false;
  const { x, y, width, height } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const [w, h] = capture.getSize();
  if (!capture.isVisible()) capture.setPosition(x + Math.max(0, Math.floor((width - w) / 2)), y + Math.max(0, Math.floor((height - h) * 0.27)));
  reveal(capture);
  capture.webContents.send(channels.captureFocus);
}

function showCapture() {
  if (!capture) capture = makeWindow('capture');
  requestedCapture = true;
  updateFloating();
  revealCapture();
}

function applyHotkey(hotkey: string, strict: boolean) {
  if (runningHotkey?.toLowerCase() === hotkey.toLowerCase()) return;
  let registered = false;
  try { registered = globalShortcut.register(hotkey, showMainNote); } catch { /* displayed as unavailable */ }
  if (!registered && strict) throw new Error('这个快捷键无法注册，可能已被其他应用占用。');
  if (runningHotkey) globalShortcut.unregister(runningHotkey);
  runningHotkey = registered ? hotkey : undefined;
  runtime.hotkeyActive = registered;
}

function installedExe() {
  return join(dirname(dirname(process.execPath)), basename(process.execPath));
}

function registerInstalledIcon() {
  if (process.platform !== 'win32' || !app.isPackaged || testProfile) return;
  const executable = installedExe();
  if (!existsSync(executable) || !existsSync(join(dirname(executable), 'Update.exe'))) return;
  const registry = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
  const uninstall = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Shiji';
  try {
    // The stable Squirrel launcher already embeds the app icon and survives upgrades.
    execFileSync(registry, ['add', uninstall, '/v', 'DisplayIcon', '/t', 'REG_SZ', '/d', `${executable},0`, '/f'],
      { windowsHide: true, timeout: 2000, stdio: 'ignore' });
  } catch (error) {
    console.warn('Could not register the Windows installed-app icon', error);
  }
}

function loginOptions() {
  return { path: installedExe(), args: ['--background'] };
}

function applyLogin(settings: Settings) {
  if (testProfile || process.platform !== 'win32' || !app.isPackaged) return;
  app.setLoginItemSettings({ ...loginOptions(), openAtLogin: settings.autoLaunch });
}

function windowFor(event: IpcMainInvokeEvent) {
  const window = BrowserWindow.fromWebContents(event.sender);
  const frame = event.senderFrame;
  if (!frame || frame.parent || (window !== main && window !== capture) || !frame.url.startsWith(`${pageUrl}#`)) throw new Error('无法访问此操作。');
  return window!;
}

function handle<Args extends unknown[], Result>(channel: string, fn: (window: BrowserWindow, ...args: Args) => Result) {
  ipcMain.handle(channel, (event, ...args) => fn(windowFor(event), ...args as Args));
}

async function atomicWrite(path: string, content: string) {
  const temp = join(dirname(path), `.shiji-${randomUUID()}.tmp`);
  try {
    await writeFile(temp, content, { encoding: 'utf8', flag: 'wx' });
    await rename(temp, path);
  } finally {
    await unlink(temp).catch(() => {});
  }
}

function backupJson() {
  const content = JSON.stringify(store.backup());
  if (Buffer.byteLength(content) > backupSizeLimit) throw new Error('??????????????? 256 MB?');
  return content;
}

function createRestorePoint() {
  const content = backupJson();
  const folder = join(app.getPath('userData'), 'restore-points');
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `before-restore-${Date.now()}-${randomUUID()}.json`);
  const temp = `${file}.tmp`;
  try {
    writeFileSync(temp, content, { encoding: 'utf8', flag: 'wx', flush: true });
    renameSync(temp, file);
  } catch (error) {
    try { unlinkSync(temp); } catch { /* an unsuccessful write may leave no file */ }
    throw error;
  }
}

function safeName(title: string) {
  return Array.from(title.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/^[. ]+|[. ]+$/g, '').trim()).slice(0, 55).join('') || '笔记';
}

function closeToast(id: string) {
  const old = recentNotifications.get(id);
  recentNotifications.delete(id);
  old?.close();
}

function taskTarget(task: Task): OpenTarget { return { noteId: task.noteId ?? undefined, taskId: task.id, view: task.noteId ? 'notes' : 'today' }; }

function applyReminderLaunch(args: string[]): boolean {
  const value = args.find((arg) => arg.startsWith(`${scheme}://`));
  if (!value) return false;
  const action = parseReminderUri(value);
  if (!action) return true;
  const task = store.task(action.id);
  if (!task) { if (action.action === 'open') showMain({ view: 'today' }); return true; }
  if (action.action === 'open') { showMain(taskTarget(task)); return true; }
  if (store.changeTask(task.id, action.revision, action.action === 'complete' ? { kind: 'complete' } : { kind: 'schedule', dueAt: Date.now() + SNOOZE_MS })) {
    closeToast(task.id);
    broadcast();
  }
  return true;
}

function sendReminder(tasks: Task[], now: number) {
  const single = tasks.length === 1 ? tasks[0] : undefined;
  const privatePreview = store.settings().hidePreview;
  const text = single ? (privatePreview ? '打开拾记处理这条提醒。' : single.title) : `有 ${tasks.length} 项待办已到期。`;
  const title = single ? '拾记 · 待办提醒' : '拾记 · 到期事项';
  const key = single?.id ?? `batch-${now}`;
  const notification = new Notification({ title, body: text, icon: reminderIcon,
    ...(runtime.nativeActions && single ? { toastXml: toastXml(single, title, text, pathToFileURL(reminderIcon).href) } : {}) });
  recentNotifications.set(key, notification);
  for (const task of tasks) pendingNotifications.add(task.revision);
  let awaitingConfirmation = true;
  const confirmedAt = now;
  const settle = () => {
    if (!awaitingConfirmation) return;
    awaitingConfirmation = false;
    clearTimeout(deadline);
    for (const task of tasks) pendingNotifications.delete(task.revision);
  };
  const release = () => {
    settle();
    clearTimeout(expiry);
    if (recentNotifications.get(key) === notification) recentNotifications.delete(key);
  };
  const fail = (error: unknown) => {
    release();
    if (quitting) return;
    try {
      for (const task of tasks) store.clearNotification(task.id, task.revision, confirmedAt);
      broadcast();
    } catch (storeError) { console.error('????????', storeError); }
    console.error('Windows ??????', error);
    runtime.notificationStatus = 'error';
    retryAfter = Date.now() + 60_000;
    runtimeChanged();
  };
  const deadline = setTimeout(() => {
    fail(new Error('?? Windows ???????'));
    notification.close();
  }, 20_000);
  // Keep the object alive for clicks on notifications retained in Windows history.
  const expiry = setTimeout(release, 24 * 60 * 60_000);
  notification.once('show', () => {
    if (!awaitingConfirmation || quitting) return;
    settle();
    try {
      for (const task of tasks) store.markNotified(task.id, task.revision, confirmedAt);
      if (runtime.notificationStatus !== 'ready') { runtime.notificationStatus = 'ready'; runtimeChanged(); }
      broadcast();
    } catch (error) { fail(error); }
  });
  notification.on('click', () => { showMain(single ? taskTarget(single) : { view: 'today' }); release(); });
  notification.on('close', release);
  notification.once('failed', (_, error) => fail(error));
  try { notification.show(); } catch (error) { fail(error); }
}

function checkReminders() {
  if (quitting) return;
  const now = Date.now();
  if (!Notification.isSupported() || now < retryAfter || now - lastBatchTime < 5_000) return;
  const tasks = store.due(now, 100).filter(({ revision }) => !pendingNotifications.has(revision));
  if (!tasks.length) return;
  lastBatchTime = now;
  try {
    if (testProfile && !testNative) {
      for (const task of tasks) store.markNotified(task.id, task.revision, now);
      broadcast();
    } else {
      sendReminder(tasks, now);
    }
  } catch (error) {
    runtime.notificationStatus = 'error';
    retryAfter = now + 60_000;
    runtimeChanged();
    console.error('??????', error);
  }
}

function setupIPC() {
  ipcMain.on(channels.floatingClick, (event, clickCount: unknown) => {
    const frame = event.senderFrame;
    if (!floating?.isVisible() || event.sender !== floating.webContents || !frame || frame.parent || frame.url !== `${pageUrl}#floating`) return;
    if (clickCount !== 0 && clickCount !== 1 && clickCount !== 2) return;

    cancelFloatingClick();
    if (clickCount === 2) {
      showMain();
    } else if (clickCount === 0) {
      showCapture();
    } else {
      // Mouse clicks are counted by Chromium. Defer the first click so the second can cancel it.
      floatingClickTimer = setTimeout(() => {
        floatingClickTimer = undefined;
        if (floating?.isVisible()) showCapture();
      }, doubleClickTime);
    }
  });
  handle(channels.ready, (window) => {
    if (window === main) { mainReady = true; reveal(window); deliverTarget(); }
    if (window === capture) { captureReady = true; revealCapture(); }
  });
  handle(channels.snapshot, () => store.snapshot());
  handle(channels.runtime, () => ({ ...runtime }));
  handle(channels.draft, () => store.draft());
  handle(channels.saveDraft, (_, text: string) => store.saveDraft(text));
  handle(channels.capture, (_, text: string, reminder?: CaptureReminder) => {
    const note = store.capture(text, reminder); broadcast(); checkReminders(); return note;
  });
  handle(channels.updateNote, (window, id: string, title: string, body: string, createIfMissing?: boolean) => {
    const note = store.updateNote(id, title, body, window === main && createIfMissing === true);
    broadcast();
    return note;
  });
  handle(channels.trash, (_, id: string, deleted: boolean) => {
    store.setTrashed(id, deleted);
    if (deleted) for (const task of store.snapshot().tasks.filter((item) => item.noteId === id)) closeToast(task.id);
    broadcast(); checkReminders();
  });
  handle(channels.createTask, (_, input: NewTask) => { const result = store.createTask(input); broadcast(); checkReminders(); return result; });
  handle(channels.changeTask, (_, id: string, revision: number, change: TaskChange) => {
    const task = store.changeTask(id, revision, change);
    if (task) { closeToast(id); broadcast(); checkReminders(); }
    return task;
  });
  handle(channels.settings, (_, input: Settings) => {
    const settings = validateSettings(input);
    const previous = store.settings();
    applyHotkey(settings.hotkey, true);
    try { applyLogin(settings); store.updateSettings(settings); }
    catch (error) { applyHotkey(previous.hotkey, false); applyLogin(previous); throw error; }
    broadcast(); runtimeChanged();
    return settings;
  });
  handle(channels.backup, async (window) => {
    const options: SaveDialogOptions = { title: '保存拾记备份', defaultPath: `拾记备份-${new Date().toISOString().slice(0, 10)}.json`, filters: [{ name: '拾记备份', extensions: ['json'] }] };
    const { filePath } = await dialog.showSaveDialog(window, options);
    if (!filePath) return false;
    await atomicWrite(filePath, backupJson());
    return true;
  });
  handle(channels.restore, async (window) => {
    const options: OpenDialogOptions = { title: '选择拾记备份', properties: ['openFile'], filters: [{ name: '拾记备份', extensions: ['json'] }] };
    const { filePaths: [path] } = await dialog.showOpenDialog(window, options);
    if (!path) return false;
    if ((await stat(path)).size > backupSizeLimit) throw new Error('这个备份文件超过 256 MB。');
    let backup: unknown;
    try { backup = JSON.parse(await readFile(path, 'utf8')); } catch { throw new Error('无法读取这个备份文件。'); }
    const choice = await dialog.showMessageBox(window, { type: 'warning', title: '恢复拾记备份', message: '用备份覆盖此电脑上的拾记数据？', detail: '现有笔记、任务、草稿和设置将被替换。可以取消并先创建一份备份。', buttons: ['取消', '覆盖并恢复'], cancelId: 0, defaultId: 0, noLink: true });
    if (choice.response !== 1) return false;
    // Persist the recovery point and replace the database in the same main-process turn.
    createRestorePoint();
    store.restore(backup);
    for (const id of recentNotifications.keys()) closeToast(id);
    const settings = store.settings();
    applyHotkey(settings.hotkey, false);
    try { applyLogin(settings); } catch (error) { console.error('无法恢复开机启动选项', error); }
    emit(channels.draftRestored, store.draft());
    broadcast(); runtimeChanged(); checkReminders();
    return true;
  });
  handle(channels.export, async (window) => {
    const notes = store.snapshot().notes.filter((note) => note.deletedAt === null);
    if (!notes.length) throw new Error('目前没有可导出的笔记。');
    const { filePaths: [directory] } = await dialog.showOpenDialog(window, { title: '选择 Markdown 导出位置', properties: ['openDirectory', 'createDirectory'] });
    if (!directory) return null;
    const folder = await mkdtemp(join(directory, '拾记导出-'));
    for (const note of notes) {
      await writeFile(join(folder, `${safeName(noteTitle(note))}-${note.id}.md`), note.title.trim() ? `# ${note.title.trim()}\n\n${note.body}` : note.body, { encoding: 'utf8', flag: 'wx' });
    }
    return { folder, count: notes.length };
  });
  handle(channels.hide, hideWindow);
  handle(channels.requestClose, (window) => { window.close(); });
  handle(channels.finishClose, (window, action: unknown, remember: unknown) => {
    if (window !== main || (action !== 'minimize' && action !== 'quit') || typeof remember !== 'boolean') throw new Error('关闭窗口的操作无效。');
    if (remember) {
      store.updateSettings({ ...store.settings(), closeBehavior: action });
      broadcast();
    }
    if (action === 'minimize') hideWindow(window);
    else quitApp();
  });
  handle(channels.showMain, (_, target?: OpenTarget) => showMain(target));
  handle(channels.minimize, (window) => window.minimize());
  handle(channels.maximize, (window) => window.isMaximized() ? window.unmaximize() : window.maximize());
  handle(channels.quit, () => confirmQuit());
  handle(channels.openAuthorLink, (_, link: unknown) => {
    if (link !== 'website' && link !== 'github') throw new Error('Unsupported author link');
    return shell.openExternal(authorLinks[link]);
  });
  handle(channels.openData, async () => {
    const error = await shell.openPath(app.getPath('userData'));
    if (error) throw new Error('无法打开本地数据目录。');
  });
}

function quitApp() {
  quitting = true;
  app.quit();
}

async function confirmQuit() {
  const options = { type: 'question' as const, title: '退出拾记', message: '完全退出拾记？', detail: '退出后将暂停提醒，下次打开拾记时会检查到期事项。', buttons: ['取消', '退出拾记'], defaultId: 0, cancelId: 0, noLink: true };
  const result = main?.isVisible() ? await dialog.showMessageBox(main, options) : await dialog.showMessageBox(options);
  if (result.response !== 1) return;
  if (main && mainReady) main.webContents.send(channels.closeRequested, 'quit');
  else quitApp();
}

function setupTray() {
  tray = new Tray(nativeImage.createFromPath(asset('tray.ico')));
  tray.setToolTip('拾记 · 桌面速记');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '写一条速记', click: showMainNote },
    { label: '打开拾记', click: () => showMain() },
    { label: '查看今日待办', click: () => showMain({ view: 'today' }) },
    { type: 'separator' }, { label: '退出拾记', click: () => { void confirmQuit(); } },
  ]));
  tray.on('click', showMainNote);
  tray.on('double-click', () => showMain());
}

const earlyArgs: string[][] = [];
function handleLaunch(args: string[]) {
  if (!applyReminderLaunch(args) && !args.includes('--background')) showMain();
}
if (process.argv.includes('--squirrel-install') || process.argv.includes('--squirrel-updated')) registerInstalledIcon();
// Squirrel invokes the installed executable for shortcut installation and removal.
const squirrelStartup: boolean = require('electron-squirrel-startup');
if (squirrelStartup) app.quit();
else if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_, args) => {
    if (!store) { earlyArgs.push(args); return; }
    handleLaunch(args);
  });
  app.on('window-all-closed', () => {});
  app.on('before-quit', () => { quitting = true; });
  app.on('will-quit', () => {
    if (dueTimer) clearInterval(dueTimer);
    if (clockTimer) clearInterval(clockTimer);
    globalShortcut.unregisterAll();
    tray?.destroy();
    store?.close();
  });
  void app.whenReady().then(async () => {
    if (process.argv.includes('--squirrel-firstrun')) registerInstalledIcon();
    Menu.setApplicationMenu(null);
    readDoubleClickTime();
    const dataDir = app.getPath('userData');
    await mkdir(dataDir, { recursive: true });
    store = new Store(join(dataDir, 'shiji.sqlite'));
    runtime.notificationStatus = Notification.isSupported() ? 'ready' : 'unavailable';
    if ((!testProfile || testNative) && app.isPackaged) {
      const executable = installedExe();
      runtime.nativeActions = app.isDefaultProtocolClient(scheme, executable) || app.setAsDefaultProtocolClient(scheme, executable);
    }
    setupIPC();
    applyHotkey(store.settings().hotkey, false);
    setupTray();
    screen.on('display-added', updateFloating);
    screen.on('display-removed', updateFloating);
    screen.on('display-metrics-changed', updateFloating);
    capture = makeWindow('capture');
    handleLaunch(process.argv);
    for (const args of earlyArgs.splice(0)) handleLaunch(args);
    checkReminders();
    dueTimer = setInterval(checkReminders, 2_000);
    clockTimer = setInterval(() => emit(channels.tick), 30_000);
    powerMonitor.on('resume', () => { lastBatchTime = 0; checkReminders(); emit(channels.tick); });
  }).catch((error) => {
    console.error(error);
    dialog.showErrorBox('拾记无法启动', error instanceof Error ? error.message : String(error));
    app.exit(1);
  });
}