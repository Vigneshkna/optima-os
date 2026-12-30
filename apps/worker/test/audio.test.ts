import { execFile } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it, vi } from 'vitest';
import { createThrottle, withChunks } from '../src/audio.ts';

it('limits starts across jobs in a rolling minute, including concurrent waiters', async () => {
  vi.useFakeTimers();
  try {
    const wait = createThrottle();
    const start = Date.now();
    const times: number[] = [];
    const call = async () => {
      await wait();
      times.push(Date.now() - start);
    };
    await call();
    await vi.advanceTimersByTimeAsync(10000);
    const pending = Promise.all([call(), call(), call(), call()]);
    await vi.advanceTimersByTimeAsync(49999);
    expect(times).toEqual([0, 10000]);
    await vi.runAllTimersAsync();
    await pending;
    expect(times).toEqual([0, 10000, 60000, 70000, 120000]);
  } finally {
    vi.useRealTimers();
  }
});

it('falls back from PCM to AAC and removes chunks even on provider failure', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'optima-wav-'));
  const wav = join(dir, 'test.wav');
  try {
    await promisify(execFile)('ffmpeg', [
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=8000:cl=mono',
      '-t',
      '960',
      wav,
    ]);
    let chunk = '';
    await expect(
      withChunks(wav, async (paths) => {
        expect(paths).toHaveLength(2);
        if (!paths[0]) throw new Error('Missing segment');
        chunk = paths[0];
        const { stdout } = await promisify(execFile)('ffprobe', [
          '-v',
          'error',
          '-show_entries',
          'stream=codec_name',
          chunk,
        ]);
        expect(stdout).toContain('codec_name=aac');
        throw new Error('provider failure');
      }),
    ).rejects.toThrow('provider failure');
    expect(chunk).not.toBe('');
    await expect(stat(chunk)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 30000);
