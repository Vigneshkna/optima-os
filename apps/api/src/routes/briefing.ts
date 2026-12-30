import type { PrivacyTier } from '@optima/core-schema';
import type { Hono } from 'hono';
import { requireScope } from '../auth/middleware.ts';
import { addDays, isValidIsoDate, localDate } from '../lib/day.ts';
import { openNode } from '../lib/node-codec.ts';
import type { BriefingSnapshot, StoredNode } from '../store/types.ts';
import type { AppEnv, ServiceDeps } from '../types.ts';

const TOP_TASKS = 5;
const MEETING_WINDOW_MS = 48 * 60 * 60 * 1000;
const FINANCE_HORIZON_DAYS = 7;
const EMPTY_SNAPSHOT: BriefingSnapshot = { tasks: [], meetings: [], financial: [] };

interface DecodedNode {
  node: StoredNode;
  title: string;
  due: string | undefined;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function greeting(now: Date, timeZone: string): string {
  const hour = Number(
    new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(now),
  );
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function byDueThenAge(a: DecodedNode, b: DecodedNode): number {
  if (a.due !== b.due) {
    if (a.due === undefined) return 1;
    if (b.due === undefined) return -1;
    return a.due < b.due ? -1 : 1;
  }
  return a.node.created_at.getTime() - b.node.created_at.getTime();
}

/**
 * GET /api/briefing — calm daily kickoff computed locally (no AI). Only tiers held by the token
 * are read; `private_health` contributes an anonymized recovery flag, never raw values.
 */
export function registerBriefingRoutes(app: Hono<AppEnv>, deps: ServiceDeps): void {
  app.get('/api/briefing', requireScope('briefing'), async (c) => {
    const dateParam = c.req.query('date');
    if (dateParam !== undefined && !isValidIsoDate(dateParam)) {
      return c.json(
        { error: 'invalid_request', issues: [{ path: 'date', message: 'YYYY-MM-DD' }] },
        400,
      );
    }
    const now = deps.now();
    const today = dateParam ?? localDate(now, deps.timeZone);
    const tiers: readonly PrivacyTier[] = c.var.auth.tiers;
    // A token without tier scopes may read nothing; answer with an empty, calm briefing.
    let snapshot = EMPTY_SNAPSHOT;
    if (tiers.length > 0) {
      deps.policyGuard.assertAllowed(tiers, 'local');
      snapshot = await deps.store.getBriefingSnapshot({
        tiers,
        meetingsSince: new Date(now.getTime() - MEETING_WINDOW_MS),
      });
    }

    const decode = (node: StoredNode): DecodedNode | null => {
      try {
        const { title, payload } = openNode(node, deps.cipher);
        const due =
          typeof payload.due === 'string' && isValidIsoDate(payload.due) ? payload.due : undefined;
        return { node, title, due };
      } catch {
        deps.logger.error(`[briefing] could not decrypt node ${node.id}; skipped`);
        return null;
      }
    };
    const isDecoded = (n: DecodedNode | null): n is DecodedNode => n !== null;

    const tasks = snapshot.tasks.map(decode).filter(isDecoded).sort(byDueThenAge);
    // Linked meetings are decoded too, so encrypted ones show their real (decrypted) title.
    const meetingTitles = new Map(
      snapshot.tasks.map((t) => [t.id, t.meeting ? (decode(t.meeting)?.title ?? null) : null]),
    );
    const meetings = snapshot.meetings.map(decode).filter(isDecoded);
    const horizon = addDays(today, FINANCE_HORIZON_DAYS);
    const financial = snapshot.financial
      .map(decode)
      .filter(isDecoded)
      .filter((f) => f.due !== undefined && f.due <= horizon)
      .sort(byDueThenAge);

    const overdue = tasks.filter((t) => t.due !== undefined && t.due < today).length;
    const top = tasks.slice(0, TOP_TASKS);
    const lines = [`${greeting(now, deps.timeZone)}.`];
    if (top[0]) {
      lines.push(`You have ${plural(tasks.length, 'open task')}; start with “${top[0].title}”.`);
      if (overdue > 0)
        lines.push(`${plural(overdue, 'task')} slipped past due — pick one, or let it go.`);
    } else {
      lines.push('Nothing is pressing — a good day to think, rest, or explore an idea.');
    }
    if (meetings.length > 0)
      lines.push(`${plural(meetings.length, 'recent meeting')} to follow up on.`);
    if (financial.length > 0) lines.push(`${plural(financial.length, 'payment')} due this week.`);
    lines.push('One step at a time.');

    return c.json({
      date: today,
      message: lines.join(' '),
      open_task_count: tasks.length,
      open_tasks: top.map((t) => ({
        node_id: t.node.id,
        title: t.title,
        due: t.due ?? null,
        overdue: t.due !== undefined && t.due < today,
        privacy_tier: t.node.privacy_tier,
        meeting_title: meetingTitles.get(t.node.id) ?? null,
      })),
      meetings: meetings.map((m) => ({
        node_id: m.node.id,
        title: m.title,
        created_at: m.node.created_at.toISOString(),
      })),
      financial_reminders: financial.map((f) => ({
        node_id: f.node.id,
        title: f.title,
        due: f.due ?? null,
      })),
      // Anonymized flag only; derived from telemetry once the Slice 6 recovery engine exists.
      recovery: tiers.includes('private_health') ? { state: 'unknown' } : null,
    });
  });
}
