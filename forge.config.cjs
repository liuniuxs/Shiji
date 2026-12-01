module.exports = {
  packagerConfig: {
    name: 'Shiji', executableName: 'Shiji', asar: true, icon: 'assets/icon',
    ignore: [/^\/(?:src|tests|docs|scripts|out|\.git)(?:\/|$)/, /^\/(?:tsconfig\.json|vite\.config\.ts|index\.html|package-lock\.json|forge\.config\.cjs)$/],
    win32metadata: { CompanyName: 'Shiji', ProductName: '拾记', FileDescription: '拾记 · 本地桌面速记' },
  },
  makers: [{ name: '@electron-forge/maker-squirrel', config: { name: 'Shiji', setupExe: 'Shiji-Setup-x64.exe', setupIcon: 'assets/icon.ico', noMsi: true } }],
};