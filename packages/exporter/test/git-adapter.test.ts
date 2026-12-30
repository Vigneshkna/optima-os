import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  GitExportAdapter,
  UnsafeVaultPathError,
  VaultLayoutError,
  writeVaultFiles,
  type VaultFile,
} from '../src/index.ts';

const git = promisify(execFile);
let repo: string;

function note(p: string, body: string): VaultFile {
  const content = `---\noptima_id: "00000000-0000-4000-8000-000000000001"\n---\n\n${body}\n`;
  return { path: p, content, node_id: null, modified_at: new Date() };
}

function adapter(dir = repo) {
  return new GitExportAdapter({
    repoDir: dir,
    authorName: 'Optima Test',
    authorEmail: 'optima@example.com',
  });
}

async function commitCount(): Promise<number> {
  const { stdout } = await git('git', ['rev-list', '--count', 'HEAD'], { cwd: repo });
  return Number(stdout.trim());
}

beforeEach(async () => {
  repo = await mkdtemp(path.join(tmpdir(), 'optima-git-'));
  await git('git', ['init', '-q', '-b', 'main'], { cwd: repo });
});
afterEach(async () => {
  await rm(repo, { recursive: true, force: true });
});

describe('GitExportAdapter', () => {
  it('writes the vault, auto-commits, and is a no-op when nothing changed', async () => {
    const files = [note('Daily/2026-12-18.md', '# Day'), note('People/Priya.md', '# Priya')];
    const first = await adapter().write({ files, cursor: '2026-12-18T03:00:00.000Z', full: true });
    expect(first).toMatchObject({ written: 2, pruned: 0, committed: true });
    expect(first.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(await readFile(path.join(repo, 'People/Priya.md'), 'utf8')).toContain('# Priya');
    const { stdout } = await git('git', ['log', '-1', '--format=%an <%ae> %s'], { cwd: repo });
    expect(stdout.trim()).toBe(
      'Optima Test <optima@example.com> optima: export 2026-12-18T03:00:00.000Z',
    );

    const again = await adapter().write({ files, cursor: 'x', full: true });
    expect(again.committed).toBe(false);
    expect(await commitCount()).toBe(1);
  });

  it('prunes stale exported notes on full exports but never hand-written notes', async () => {
    await adapter().write({
      files: [note('Ideas/Old title.md', '# Old'), note('Ideas/Keep.md', '# Keep')],
      cursor: 'c1',
      full: true,
    });
    await writeFile(path.join(repo, 'Ideas/Mine.md'), '# My own note\n');
    const result = await adapter().write({
      files: [note('Ideas/Keep.md', '# Keep')],
      cursor: 'c2',
      full: true,
    });
    expect(result).toMatchObject({ pruned: 1, committed: true });
    await expect(readFile(path.join(repo, 'Ideas/Old title.md'))).rejects.toThrow();
    expect(await readFile(path.join(repo, 'Ideas/Mine.md'), 'utf8')).toBe('# My own note\n');
  });

  it('rejects the whole batch on an unsafe path before writing anything', async () => {
    const files = [note('Daily/ok.md', 'ok'), note('Daily/../../escape.md', 'x')];
    await expect(adapter().write({ files, cursor: 'c', full: false })).rejects.toThrow(
      UnsafeVaultPathError,
    );
    await expect(readFile(path.join(repo, 'Daily/ok.md'))).rejects.toThrow();
  });

  it('refuses a directory that is not the root of its own repository', async () => {
    const sub = path.join(repo, 'nested');
    await mkdir(sub);
    await expect(adapter(sub).write({ files: [], cursor: 'c', full: true })).rejects.toThrow(
      /root of its own Git repository/,
    );
  });

  it('rejects option values that could be parsed as git flags', () => {
    expect(
      () =>
        new GitExportAdapter({
          repoDir: repo,
          authorName: 'x',
          authorEmail: 'x@example.com',
          remote: '--upload-pack=evil',
        }),
    ).toThrow();
  });
});

describe('writeVaultFiles', () => {
  it('refuses to write through a symlinked vault folder', async () => {
    const outside = await mkdtemp(path.join(tmpdir(), 'optima-outside-'));
    await symlink(outside, path.join(repo, 'People'));
    await expect(writeVaultFiles(repo, [note('People/Eve.md', 'x')])).rejects.toThrow(
      VaultLayoutError,
    );
    await expect(readFile(path.join(outside, 'Eve.md'))).rejects.toThrow();
    await rm(outside, { recursive: true, force: true });
  });
});
