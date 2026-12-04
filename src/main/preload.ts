import { contextBridge, ipcRenderer } from 'electron';
import { channels } from '../shared';
import './appearance-preload';
import type { DesktopAPI } from '../shared';

function subscribe<T>(channel: string, listener: (value: T) => void) {
  const wrapped = (_: Electron.IpcRendererEvent, value: T) => listener(value);
  ipcRenderer.on(channel, wrapped);
  return () => { ipcRenderer.removeListener(channel, wrapped); };
}

const desktop: DesktopAPI = {
  snapshot: () => ipcRenderer.invoke(channels.snapshot), runtime: () => ipcRenderer.invoke(channels.runtime),
  ready: () => ipcRenderer.invoke(channels.ready), draft: () => ipcRenderer.invoke(channels.draft),
  saveDraft: (text) => ipcRenderer.invoke(channels.saveDraft, text),
  voiceStatus: () => ipcRenderer.invoke(channels.voiceStatus),
  prepareVoice: () => ipcRenderer.invoke(channels.voicePrepare),
  importVoice: () => ipcRenderer.invoke(channels.voiceImport),
  transcribeVoice: (audio) => ipcRenderer.invoke(channels.voiceTranscribe, audio),
  onVoiceProgress: (fn) => subscribe(channels.voiceProgress, fn),
  liveVoiceConfigured: () => ipcRenderer.invoke(channels.liveVoiceConfigured),
  saveLiveVoiceKey: (key) => ipcRenderer.invoke(channels.liveVoiceKey, key),
  startLiveVoice: (id) => ipcRenderer.invoke(channels.liveVoiceStart, id),
  sendLiveVoiceAudio: (id, pcm) => ipcRenderer.send(channels.liveVoiceAudio, id, pcm),
  finishLiveVoice: (id) => ipcRenderer.invoke(channels.liveVoiceFinish, id),
  cancelLiveVoice: (id) => ipcRenderer.invoke(channels.liveVoiceCancel, id),
  onLiveVoiceUpdate: (fn) => subscribe(channels.liveVoiceUpdate, fn),
  onWindowHidden: (fn) => subscribe(channels.windowHidden, fn),
  capture: (text, reminder) => ipcRenderer.invoke(channels.capture, text, reminder),
  updateNote: (id, title, body, createIfMissing) => ipcRenderer.invoke(channels.updateNote, id, title, body, createIfMissing),
  trash: (id, deleted) => ipcRenderer.invoke(channels.trash, id, deleted),
  createTask: (input) => ipcRenderer.invoke(channels.createTask, input),
  changeTask: (id, revision, change) => ipcRenderer.invoke(channels.changeTask, id, revision, change),
  settings: (value) => ipcRenderer.invoke(channels.settings, value),
  setTheme: (theme) => ipcRenderer.invoke(channels.setTheme, theme),
  backup: () => ipcRenderer.invoke(channels.backup), restore: () => ipcRenderer.invoke(channels.restore),
  exportMarkdown: () => ipcRenderer.invoke(channels.export),
  hide: () => ipcRenderer.invoke(channels.hide), showMain: (target) => ipcRenderer.invoke(channels.showMain, target),
  requestClose: () => ipcRenderer.invoke(channels.requestClose),
  finishClose: (action, remember) => ipcRenderer.invoke(channels.finishClose, action, remember),
  minimize: () => ipcRenderer.invoke(channels.minimize), maximize: () => ipcRenderer.invoke(channels.maximize),
  quit: () => ipcRenderer.invoke(channels.quit), openData: () => ipcRenderer.invoke(channels.openData),
  openAuthorLink: (link) => ipcRenderer.invoke(channels.openAuthorLink, link),
  onChanged: (fn) => subscribe(channels.changed, fn), onRuntimeChanged: (fn) => subscribe(channels.runtimeChanged, fn),
  onCloseRequested: (fn) => subscribe(channels.closeRequested, fn),
  onTarget: (fn) => subscribe(channels.target, fn), onCaptureFocus: (fn) => subscribe(channels.captureFocus, fn),
  onTick: (fn) => subscribe(channels.tick, fn), onDraftRestored: (fn) => subscribe(channels.draftRestored, fn),
};
contextBridge.exposeInMainWorld('desktop', desktop);