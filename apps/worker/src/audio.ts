import { execFile } from 'node:child_process';
import { lstat, mkdtemp, readdir, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { Queryable } from '@optima/core-schema';
import { MAX_DIARIZATION_CHUNK_SECONDS, type AudioMimeType } from '@optima/providers';
import { z } from 'zod';

const run = promisify(execFile);
const seconds = String(MAX_DIARIZATION_CHUNK_SECONDS);

export async function validateAudio(root: string, path: string | null): Promise<string> {
  if (
    !path ||
    resolve(root, basename(path)) !== path ||
    !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\.(m4a|wav|mp3)$/i.test(basename(path))
  ) {
    throw new Error('Invalid audio path');
  }
  if (!(await lstat(path)).isFile()) throw new Error('Expected regular audio file');
  return path;
}

export function mimeType(path: string): AudioMimeType {
  if (path.endsWith('.wav')) return 'audio/wav';
  if (path.endsWith('.mp3')) return 'audio/mp3';
  return 'audio/m4a';
}

export async function withChunks<T>(
  path: string,
  processChunks: (paths: string[]) => Promise<T>,
): Promise<T> {
  const { stdout } = await run('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=nw=1:nk=1',
    path,
  ]);
  const duration = z.coerce.number().positive().parse(stdout.trim());
  if (duration <= MAX_DIARIZATION_CHUNK_SECONDS) return processChunks([path]);

  const dir = await mkdtemp(join(tmpdir(), 'optima-chunks-'));
  try {
    const split = async (codec: 'copy' | 'aac') => {
      await run('ffmpeg', [
        '-nostdin',
        '-loglevel',
        'error',
        '-i',
        path,
        '-f',
        'segment',
        '-segment_time',
        seconds,
        '-reset_timestamps',
        '1',
        '-c',
        codec,
        join(dir, `${codec}-%06d.m4a`),
      ]);
      const files = (await readdir(dir)).filter((file) => file.startsWith(`${codec}-`)).sort();
      if (files.length < 2) throw new Error('Incomplete audio split');
      return files.map((file) => join(dir, file));
    };
    const chunks = await split('copy').catch(() => split('aac'));
    return await processChunks(chunks);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function createThrottle() {
  const starts: number[] = [];
  return async () => {
    while (starts.length >= 2) {
      const delay = Math.min(...starts) + 60000 - performance.now();
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, Math.ceil(delay)));
      else starts.shift();
    }
    starts.push(performance.now());
  };
}

export async function cleanExpired(db: Queryable, root: string): Promise<void> {
  const { rows } = await db.query<{ id: string; raw_path: string }>(
    'SELECT id,raw_path FROM ingest_events WHERE raw_expires_at < now() AND raw_path IS NOT NULL',
  );
  let failures = 0;
  for (const { id, raw_path } of rows) {
    try {
      try {
        await unlink(await validateAudio(root, raw_path));
      } catch (error) {
        // A previous sweep may have unlinked the file just before a DB outage.
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
      }
      await db.query(
        'UPDATE ingest_events SET raw_path=NULL, updated_at=now() WHERE id=$1 AND raw_path=$2',
        [id, raw_path],
      );
    } catch {
      console.error('[worker] retention failed for event', id);
      failures++;
    }
  }
  if (failures) throw new Error(`Retention failed for ${failures} events`);
}
