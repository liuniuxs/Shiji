import { contextBridge, ipcRenderer } from 'electron';
import { channels } from '../shared';
import './appearance-preload';
import type { FloatingDragPhase } from '../shared';

contextBridge.exposeInMainWorld('floatingButton', {
  click: (clickCount: number) => ipcRenderer.send(channels.floatingClick, clickCount),
  drag: (phase: FloatingDragPhase) => ipcRenderer.send(channels.floatingDrag, phase),
  onDocked: (callback: (docked: boolean) => void) => {
    ipcRenderer.on(channels.floatingDocked, (_event, docked: boolean) => callback(docked));
  },
});
