import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { ExportAdapter, ExportBatch, ExportResult } from './types.ts';
import { existingManagedDirs, pruneExportedNotes, writeVaultFiles } from './vault-fs.ts';

export type GitRunner = (args: readonly string[], cwd: string) => Promise<string>;

const run = promisify(execFile);

/** Runs `git` with an argument array (never a shell) and no interactive credential prompts. */
export const defaultGitRunner: GitRunner = async (args, cwd) => {
  const { stdout } = await run('git', [...args], {
    cwd,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout;
};

// Names/refs must not start with `-` so they can never be parsed as git options.
const refName = z.string().regex(/^[A-Za-z0-9._][A-Za-z0-9._/-]{0,99}$/);
const singleLine = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^\r\n<>]+$/);

export const gitExportOptionsSchema = z.strictObject({
  repoDir: z.string().min(1),
  authorName: singleLine,
  authorEmail: z.email(),
  /** Configured remote *name* (e.g. `origin`), not a URL. */
  remote: refName.optional(),
  branch: refName.optional(),
});

export type GitExportOptions = z.infer<typeof gitExportOptionsSchema>;

/**
 * Writes the rendered vault into a local clone of a private Git repo and auto-commits it
 * (optionally pushing to a configured remote). For open-source users without Helumi.
 */
export class GitExportAdapter implements ExportAdapter {
  readonly name = 'git';
  readonly #options: GitExportOptions;
  readonly #git: GitRunner;

  constructor(options: GitExportOptions, git: GitRunner = defaultGitRunner) {
    this.#options = gitExportOptionsSchema.parse(options);
    this.#git = git;
  }

  async #assertRepoRoot(): Promise<string> {
    const repo = await realpath(this.#options.repoDir);
    const top = (await this.#git(['rev-parse', '--show-toplevel'], repo)).trim();
    if ((await realpath(top)) !== repo) {
      throw new Error('GIT export directory must be the root of its own Git repository');
    }
    return repo;
  }

  async write(batch: ExportBatch): Promise<ExportResult> {
    const repo = await this.#assertRepoRoot();
    const written = await writeVaultFiles(repo, batch.files);
    const pruned = batch.full
      ? await pruneExportedNotes(repo, new Set(batch.files.map((f) => f.path)))
      : 0;
    const dirs = await existingManagedDirs(repo);
    if (dirs.length === 0) return { written, pruned, committed: false };

    await this.#git(['add', '--all', '--', ...dirs], repo);
    const staged = await this.#git(['diff', '--cached', '--name-only', '--', ...dirs], repo);
    if (staged.trim() === '') return { written, pruned, committed: false };

    const { authorName, authorEmail, remote, branch } = this.#options;
    await this.#git(
      [
        '-c',
        `user.name=${authorName}`,
        '-c',
        `user.email=${authorEmail}`,
        'commit',
        '--no-verify',
        '--quiet',
        '-m',
        `optima: export ${batch.cursor}`,
        '--',
        ...dirs,
      ],
      repo,
    );
    const commit = (await this.#git(['rev-parse', 'HEAD'], repo)).trim();
    if (remote) {
      await this.#git(['push', '--quiet', remote, `HEAD:${branch ?? 'main'}`], repo);
    }
    return { written, pruned, committed: true, commit };
  }
}
