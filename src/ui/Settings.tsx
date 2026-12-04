import { useEffect, useRef, useState } from 'react';
import { ArchiveRestore, Bell, Check, Download, FolderOpen, HardDrive, Info, Keyboard, Mic, Palette, Save, ShieldCheck } from 'lucide-react';
import { authorLinks } from '../shared';
import type { AuthorLink, CloseBehavior, Runtime, Settings as Preferences } from '../shared';
import { themeIds, themes } from '../themes';
import type { ThemeId } from '../themes';
import { api, message } from './common';
import { LiveVoiceKeyForm } from './LiveVoiceCapture';

export function Settings({ initial, runtime, onRestored }: { initial: Preferences; runtime: Runtime; onRestored: () => void }) {
  const [value, setValue] = useState<Omit<Preferences, 'theme'>>(initial);
  const [pendingTheme, setPendingTheme] = useState<ThemeId>();
  const [themeError, setThemeError] = useState('');
  const themeRequest = useRef(0);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [voiceConfigured, setVoiceConfigured] = useState<boolean>();
  useEffect(() => { void api.liveVoiceConfigured().then(setVoiceConfigured).catch(() => setVoiceConfigured(false)); }, []);
  const changed = value.hotkey !== initial.hotkey || value.autoLaunch !== initial.autoLaunch || value.morningHour !== initial.morningHour || value.hidePreview !== initial.hidePreview || value.closeBehavior !== initial.closeBehavior;
  useEffect(() => {
    setValue((current) => ({ ...current, closeBehavior: initial.closeBehavior }));
  }, [initial.closeBehavior]);
  async function run(action: () => Promise<string | undefined>) {
    if (busy) return;
    setBusy(true); setFeedback(''); setError(false);
    try { setFeedback(await action() ?? ''); }
    catch (issue) { setError(true); setFeedback(message(issue)); }
    finally { setBusy(false); }
  }
  async function changeTheme(theme: ThemeId) {
    const request = ++themeRequest.current;
    setPendingTheme(theme);
    setThemeError('');
    try {
      await api.setTheme(theme);
    } catch (issue) {
      if (request === themeRequest.current) setThemeError(message(issue));
    } finally {
      if (request === themeRequest.current) setPendingTheme(undefined);
    }
  }
  return <div className="full-view"><div className="view-width settings-width">
    <header className="view-heading"><div><div className="view-kicker"><ShieldCheck size={16} /> 数据保存在这台电脑</div><h1>设置</h1></div>
      <button className="primary" disabled={busy || !changed} onClick={() => void run(async () => { setValue(await api.settings(value)); return '设置已保存。'; })}><Save size={16} />保存设置</button></header>
    {feedback && <div className={error ? 'feedback feedback-error' : 'feedback'} role={error ? 'alert' : 'status'}>{feedback}</div>}
    <section className="settings-card appearance-card" aria-labelledby="appearance-heading">
      <h2 id="appearance-heading"><Palette size={19} />外观</h2>
      <p className="appearance-description" id="appearance-description">配色即时生效，浅色和深色外观跟随 Windows。</p>
      <div className="theme-grid" role="radiogroup" aria-labelledby="appearance-heading" aria-describedby="appearance-description">
        {themeIds.map((id) => (
          <label className="theme-option" key={id}>
            <input type="radio" name="theme" value={id} checked={(pendingTheme ?? initial.theme) === id} onChange={() => void changeTheme(id)} />
            <span className="theme-preview">
              <span className="theme-swatches" aria-hidden="true">{themes[id].colors.map((color) => <span key={color} style={{ backgroundColor: color }} />)}</span>
              <span className="theme-label">{themes[id].name}<Check size={16} aria-hidden="true" /></span>
            </span>
          </label>
        ))}
      </div>
      {themeError && <p className="form-error" role="alert">{themeError}</p>}
    </section>
    <section className="settings-card"><h2><Keyboard size={19} />速记与窗口</h2>
      <label className="setting-row"><span><strong>全局速记快捷键</strong><small>{runtime.hotkeyActive ? '在其他应用中也能打开主窗口并开始记录。' : '快捷键当前不可用，可改键或从托盘打开。'}</small></span>
        <input aria-label="全局速记快捷键" value={value.hotkey} maxLength={50} onChange={(event) => setValue({ ...value, hotkey: event.currentTarget.value })} placeholder="Ctrl+Alt+N" /></label>
      <label className="setting-row"><span><strong>登录 Windows 后启动</strong><small>登录后自动打开悬浮球，并在后台检查到期事项。</small></span><input type="checkbox" className="switch" checked={value.autoLaunch} onChange={(event) => setValue({ ...value, autoLaunch: event.currentTarget.checked })} /></label>
      <label className="setting-row"><span><strong>关闭主窗口时</strong><small>收起后继续在后台提醒，完全退出后暂停提醒。</small></span>
        <select aria-label="关闭主窗口时" value={value.closeBehavior} onChange={(event) => setValue({ ...value, closeBehavior: event.currentTarget.value as CloseBehavior })}>
          <option value="ask">每次询问</option><option value="minimize">最小化到悬浮球</option><option value="quit">退出拾记</option>
        </select></label>
    </section>
    <section className="settings-card"><h2><Bell size={19} />任务提醒</h2>
      <label className="setting-row"><span><strong>「明天早上」的默认时间</strong></span><select aria-label="明天早上的默认时间" value={value.morningHour} onChange={(event) => setValue({ ...value, morningHour: Number(event.currentTarget.value) })}>
        {Array.from({ length: 24 }, (_, hour) => <option key={hour} value={hour}>{String(hour).padStart(2, '0')}:00</option>)}
      </select></label>
      <label className="setting-row"><span><strong>隐藏通知内容</strong><small>Windows 通知只显示通用提醒。</small></span><input type="checkbox" className="switch" checked={value.hidePreview} onChange={(event) => setValue({ ...value, hidePreview: event.currentTarget.checked })} /></label>
    </section>
    <section className="settings-card"><h2><Mic size={19} />实时语音转写</h2>
      <div className="setting-row data-row voice-setting"><span><strong>阿里云百炼 · 北京地域</strong>
        <small>在线录音会将麦克风音频发送给阿里云。密钥加密保存在这台电脑。</small>
        {voiceConfigured && <small role="status">已配置密钥</small>}</span>
        {voiceConfigured !== undefined && <LiveVoiceKeyForm configured={voiceConfigured} onSaved={setVoiceConfigured} />}
      </div>
    </section>
    <section className="settings-card"><h2><HardDrive size={19} />本地数据</h2>
      <div className="setting-row data-row"><span><strong>完整备份</strong><small>包含笔记、任务、草稿和设置。</small></span><div className="setting-actions">
        <button className="outline" disabled={busy} onClick={() => void run(async () => await api.backup() ? '备份已保存。' : undefined)}><Download size={15} />备份</button>
        <button className="outline" disabled={busy} onClick={() => void run(async () => { if (await api.restore()) { setValue((await api.snapshot()).settings); onRestored(); return '已从备份恢复数据。'; } })}><ArchiveRestore size={15} />恢复</button>
      </div></div>
      <div className="setting-row data-row"><span><strong>导出正常笔记</strong><small>将每条笔记保存为一个 Markdown 文件。</small></span>
        <button className="outline" disabled={busy} onClick={() => void run(async () => { const result = await api.exportMarkdown(); return result ? `已导出 ${result.count} 条笔记到 ${result.folder}` : undefined; })}><Download size={15} />Markdown</button></div>
      <div className="setting-row"><span><strong>数据位置</strong></span><button className="outline" disabled={busy} onClick={() => void run(async () => { await api.openData(); return undefined; })}><FolderOpen size={15} />打开文件夹</button></div>
    </section>
    <section className="settings-card" aria-labelledby="about-shiji">
      <h2 id="about-shiji"><Info size={19} />关于拾记</h2>
      <div className="setting-row"><strong>版本</strong><span>{runtime.version}</span></div>
      <div className="setting-row"><strong>作者</strong><span>liuniuxs@163.com</span></div>
      {([['website', '网站'], ['github', 'GitHub']] satisfies [AuthorLink, string][]).map(([link, label]) => (
        <div className="setting-row" key={link}>
          <strong>{label}</strong>
          <a className="setting-link" href={authorLinks[link]} onClick={(event) => {
            event.preventDefault();
            void run(async () => { await api.openAuthorLink(link); return undefined; });
          }}>{authorLinks[link]}</a>
        </div>
      ))}
    </section>
    <button className="plain quit-button" onClick={() => void api.quit()}>完全退出拾记</button>
  </div></div>;
}