import { contextBridge, ipcRenderer } from 'electron';
import { channels } from '../shared';

contextBridge.exposeInMainWorld('clickFloatingButton', (clickCount: number) => ipcRenderer.send(channels.floatingClick, clickCount));
