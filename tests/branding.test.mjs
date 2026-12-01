import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

const config = createRequire(import.meta.url)('../forge.config.cjs');
const maker = config.makers.find(({ name }) => name === '@electron-forge/maker-squirrel');

test('Squirrel does not use Electron\'s default remote icon', () => {
  assert.doesNotMatch(readFileSync(maker.config.nuspecTemplate, 'utf8'), /<iconUrl>/i);
  assert.ok(config.packagerConfig.extraResource.some((path) => path.endsWith('reminder.png')));
});

test('app and setup use distinct multiscale Windows icons', () => {
  const app = readFileSync(new URL('../assets/icon.ico', import.meta.url));
  const setup = readFileSync(new URL('../assets/setup.ico', import.meta.url));
  assert.notDeepEqual(app, setup);
  for (const image of [app, setup]) {
    assert.equal(image.readUInt32LE(0), 0x00010000);
    const widths = Array.from({ length: image.readUInt16LE(4) }, (_, i) => image[6 + i * 16] || 256);
    for (const size of [16, 24, 32, 48, 256]) assert.ok(widths.includes(size), `Missing ${size}px ICO frame`);
  }
});
