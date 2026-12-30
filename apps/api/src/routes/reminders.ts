import type { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { requireScope } from '../auth/middleware.ts';
import { issuesOf, sourceDeviceSchema } from '../ingest/schemas.ts';
import { openNode } from '../lib/node-codec.ts';
import { normalizeTitle } from '../lib/text.ts';
import type { StoredNode, TaskCompletion } from '../store/types.ts';
import type { AppEnv, ServiceDeps } from '../types.ts';

export const REMINDERS_CURSOR_KEY = 'apple_reminders';

const reminderSchema = z
  .strictObject({
    id: z.string().trim().min(1).max(256).optional(),
    title: z.string().trim().min(1).max(500).optional(),
    completed_at: z.iso.datetime({ offset: true }).optional(),
  })
  .refine((r) => r.id !== undefined || r.title !== undefined, {
    error: 'id or title is required',
  });

export const remindersSyncSchema = z.strictObject({
  completed: z.array(reminderSchema).min(1).max(500),
  source_device: sourceDeviceSchema.optional(),
});

interface OpenTask {
  node: StoredNode;
  title: string;
  key: string;
}

/** POST /api/sync/reminders — marks tasks matching completed Apple Reminders as `done`. */
export function registerReminderRoutes(app: Hono<AppEnv>, deps: ServiceDeps): void {
  app.post(
    '/api/sync/reminders',
    requireScope('reminders'),
    bodyLimit({
      maxSize: 256 * 1024,
      onError: (c) => c.json({ error: 'payload_too_large' }, 413),
    }),
    async (c) => {
      let raw: unknown;
      try {
        raw = await c.req.json();
      } catch {
        return c.json({ error: 'invalid_json' }, 400);
      }
      const parsed = remindersSyncSchema.safeParse(raw);
      if (!parsed.success) {
        return c.json({ error: 'invalid_request', issues: issuesOf(parsed.error) }, 400);
      }

      const { tiers } = c.var.auth;
      const open: OpenTask[] = [];
      for (const node of await deps.store.listOpenTasks(tiers)) {
        try {
          const { title } = openNode(node, deps.cipher);
          open.push({ node, title, key: normalizeTitle(title) });
        } catch {
          deps.logger.error(`[reminders] could not decrypt task ${node.id}; skipped`);
        }
      }

      const used = new Set<string>();
      const completions: TaskCompletion[] = [];
      const completed: {
        node_id: string;
        title: string;
        matched_by: 'external_ref' | 'title';
        reminder_id?: string;
      }[] = [];
      const unmatched: { id?: string; title?: string }[] = [];

      for (const reminder of parsed.data.completed) {
        let matchedBy: 'external_ref' | 'title' = 'external_ref';
        let match =
          reminder.id === undefined
            ? undefined
            : open.find((t) => !used.has(t.node.id) && t.node.external_ref === reminder.id);
        if (!match && reminder.title !== undefined) {
          const key = normalizeTitle(reminder.title);
          matchedBy = 'title';
          match = open.find((t) => !used.has(t.node.id) && key !== '' && t.key === key);
        }
        if (!match) {
          unmatched.push({
            ...(reminder.id === undefined ? {} : { id: reminder.id }),
            ...(reminder.title === undefined ? {} : { title: reminder.title }),
          });
          continue;
        }
        used.add(match.node.id);
        const completion: TaskCompletion = { id: match.node.id };
        if (reminder.id !== undefined && match.node.external_ref === null) {
          completion.external_ref = reminder.id;
        }
        completions.push(completion);
        completed.push({
          node_id: match.node.id,
          title: match.title,
          matched_by: matchedBy,
          ...(reminder.id === undefined ? {} : { reminder_id: reminder.id }),
        });
      }

      const unblocked = completions.length === 0 ? [] : await deps.store.completeTasks(completions);
      const latest = parsed.data.completed
        .map((r) => (r.completed_at ? new Date(r.completed_at).toISOString() : undefined))
        .filter((v): v is string => v !== undefined)
        .sort()
        .at(-1);
      await deps.store.setSyncCursor(REMINDERS_CURSOR_KEY, latest ?? deps.now().toISOString());

      return c.json({
        completed,
        unmatched,
        unblocked: unblocked
          .filter((n) => tiers.includes(n.privacy_tier))
          .map((n) => ({ node_id: n.id })),
      });
    },
  );
}
