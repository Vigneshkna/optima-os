import type { Hono } from 'hono';
import { requireScope } from '../auth/middleware.ts';
import { isValidIsoDate, localDate } from '../lib/day.ts';
import { openNode } from '../lib/node-codec.ts';
import { truncate } from '../lib/text.ts';
import type { DashboardSnapshot, StoredNode } from '../store/types.ts';
import type { AppEnv, ServiceDeps } from '../types.ts';

/** Hard ceiling for the Scriptable widget payload (SPEC §6: < 5 KB). */
export const DASHBOARD_MAX_BYTES = 5_000;
const TOP_TASKS = 5;
const TITLE_MAX = 60;
const RECENT_MOM_MS = 7 * 24 * 60 * 60 * 1000;
const FAILED_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const EMPTY: DashboardSnapshot = {
  meetings: [],
  ingest: { queued: 0, processing: 0, failed: 0 },
  proposed: 0,
};

interface DashboardBody {
  date: string;
  generated_at: string;
  open_task_count: number;
  tasks: { id: string; title: string; due: string | null; overdue: boolean }[];
  moms: { id: string; title: string; created_at: string }[];
  ingest: { queued: number; processing: number; failed: number };
  proposed_count: number;
}

function byteLength(body: DashboardBody): number {
  return Buffer.byteLength(JSON.stringify(body), 'utf8');
}

/** `GET /api/dashboard` — compact widget payload, computed locally and capped below 5 KB. */
export function registerDashboardRoutes(app: Hono<AppEnv>, deps: ServiceDeps): void {
  app.get('/api/dashboard', requireScope('dashboard'), async (c) => {
    const now = deps.now();
    const today = localDate(now, deps.timeZone);
    const { tiers } = c.var.auth;
    let snapshot = EMPTY;
    let openTasks: StoredNode[] = [];
    if (tiers.length > 0) {
      deps.policyGuard.assertAllowed(tiers, 'local');
      [snapshot, openTasks] = await Promise.all([
        deps.store.getDashboardSnapshot({
          tiers,
          meetingsSince: new Date(now.getTime() - RECENT_MOM_MS),
          failedSince: new Date(now.getTime() - FAILED_WINDOW_MS),
        }),
        deps.store.listOpenTasks(tiers),
      ]);
    }

    const decode = (node: StoredNode) => {
      if (!tiers.includes(node.privacy_tier)) return null;
      try {
        const { title, payload } = openNode(node, deps.cipher);
        const due =
          typeof payload.due === 'string' && isValidIsoDate(payload.due) ? payload.due : null;
        return { node, title: truncate(title.replace(/\s+/g, ' ').trim(), TITLE_MAX), due };
      } catch {
        deps.logger.error(`[dashboard] could not decrypt node ${node.id}; skipped`);
        return null;
      }
    };
    const tasks = openTasks
      .map(decode)
      .filter((t) => t !== null)
      .sort((a, b) => {
        if (a.due !== b.due)
          return a.due === null ? 1 : b.due === null ? -1 : a.due < b.due ? -1 : 1;
        return a.node.created_at.getTime() - b.node.created_at.getTime();
      });
    const moms = snapshot.meetings.map(decode).filter((m) => m !== null);

    const body: DashboardBody = {
      date: today,
      generated_at: now.toISOString(),
      open_task_count: tasks.length,
      tasks: tasks.slice(0, TOP_TASKS).map((t) => ({
        id: t.node.id,
        title: t.title,
        due: t.due,
        overdue: t.due !== null && t.due < today,
      })),
      moms: moms.map((m) => ({
        id: m.node.id,
        title: m.title,
        created_at: m.node.created_at.toISOString(),
      })),
      ingest: snapshot.ingest,
      proposed_count: snapshot.proposed,
    };
    // Defensive: drop the least important items until the payload fits the widget budget.
    while (
      byteLength(body) >= DASHBOARD_MAX_BYTES &&
      (body.moms.length > 0 || body.tasks.length > 0)
    ) {
      if (body.moms.length > 0) body.moms.pop();
      else body.tasks.pop();
    }
    return c.json(body);
  });
}
