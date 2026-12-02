import assert from 'node:assert/strict';
import test from 'node:test';
import { appendVoiceText, BODY_LIMIT, VOICE_SAMPLE_RATE, VOICE_MAX_SECONDS } from '../src/shared';
import { voiceWave } from '../src/main/voice';

const pcm = (samples: number) => new ArrayBuffer(samples * 2);

test('voice audio is written as mono 16 kHz little-endian PCM WAV', () => {
  const samples = pcm(VOICE_SAMPLE_RATE);
  new DataView(samples).setInt16(0, -1234, true);
  const wave = voiceWave(samples);
  assert.equal(wave.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wave.readUInt32LE(4), wave.length - 8);
  assert.equal(wave.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wave.readUInt16LE(22), 1);
  assert.equal(wave.readUInt32LE(24), 16_000);
  assert.equal(wave.readUInt16LE(34), 16);
  assert.equal(wave.readUInt32LE(40), samples.byteLength);
  assert.equal(wave.readInt16LE(44), -1234);
});

test('voice IPC rejects empty, invalid and oversized recordings', () => {
  for (const input of [null, {}, pcm(0), new ArrayBuffer(5_001), pcm(VOICE_SAMPLE_RATE * VOICE_MAX_SECONDS + 1)]) {
    assert.throws(() => voiceWave(input), /录音/);
  }
});

test('a transcript appends to the latest draft without discarding text', () => {
  assert.equal(appendVoiceText('之前写下的内容', '  今天开会。 '), '之前写下的内容\n今天开会。');
  assert.equal(appendVoiceText('已有换行\n', '下一行。'), '已有换行\n下一行。');
  assert.equal(appendVoiceText('', '   '), null);
  assert.equal(appendVoiceText('原'.repeat(BODY_LIMIT), '录音'), null);
});
