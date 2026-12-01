import { build } from 'esbuild';
await build({
  entryPoints: { index: 'src/main/index.ts', preload: 'src/main/preload.ts', 'floating-preload': 'src/main/floating-preload.ts' },
  outdir: 'dist/main', bundle: true, platform: 'node', format: 'cjs', target: 'node22',
  external: ['electron'], outExtension: { '.js': '.cjs' }, logLevel: 'info',
});