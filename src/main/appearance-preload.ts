import { contextBridge, ipcRenderer } from 'electron';
import { channels } from '../shared';
import { defaultTheme, isThemeId, themeArgument } from '../themes';
import type { ThemeId } from '../themes';

const theme = process.argv.find((arg) => arg.startsWith(themeArgument))?.slice(themeArgument.length);
contextBridge.exposeInMainWorld('appearance', {
  theme: isThemeId(theme) ? theme : defaultTheme,
  onThemeChanged: (callback: (theme: ThemeId) => void) => {
    ipcRenderer.on(channels.themeChanged, (_event, current: unknown) => {
      if (isThemeId(current)) callback(current);
    });
  },
});
