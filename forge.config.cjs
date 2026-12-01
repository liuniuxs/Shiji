const { resolve } = require('node:path');

const asset = (name) => resolve(__dirname, 'assets', name);

module.exports = {
  packagerConfig: {
    name: 'Shiji', executableName: 'Shiji', asar: true, icon: asset('icon.ico'),
    download: { checksums: require('electron/checksums.json') },
    extraResource: [asset('reminder.png')],
    ignore: [/^\/(?:src|tests|docs|scripts|out|\.git)(?:\/|$)/, /^\/(?:tsconfig\.json|vite\.config\.ts|index\.html|package-lock\.json|forge\.config\.cjs)$/],
    win32metadata: { CompanyName: 'Shiji', ProductName: '拾记', FileDescription: '拾记 · 本地桌面速记' },
  },
  makers: [{
    name: '@electron-forge/maker-squirrel',
    config: {
      name: 'Shiji', setupExe: 'Shiji-Setup-x64.exe', noMsi: true,
      setupIcon: asset('setup.ico'), loadingGif: asset('setup-loading.gif'),
      nuspecTemplate: resolve(__dirname, 'scripts/squirrel.nuspec'),
    },
  }],
};
