import { addDays, isValidIsoDate } from '../lib/day.ts';
import { normalizeTitle, truncate } from '../lib/text.ts';

export const QUICK_NODE_TYPES = ['thought', 'idea', 'task', 'project', 'financial_entry'] as const;
export type QuickNodeType = (typeof QUICK_NODE_TYPES)[number];

export interface IntentAction {
  op: 'create' | 'complete' | 'update';
  title: string;
  match_title?: string;
  due?: string;
  notes?: string;
}

export interface IntentResult {
  node_type: QuickNodeType;
  title: string;
  due?: string;
  actions: IntentAction[];
}

export interface IntentInput {
  text: string;
  node_type?: QuickNodeType;
  open_reminders?: readonly string[];
  /** Local `YYYY-MM-DD` used to resolve "today" / "tomorrow". */
  today: string;
}

const TITLE_MAX = 120;
const NOTES_MAX = 500;
const TASK_PREFIX = /^(?:remind me to|to-?do|task)\b[\s:-]*(.+)$/i;
const DONE_PREFIX = /^(?:done|completed|finished)\b[\s:-]*(.+)$/i;
const ISO_DUE = /\s*\b(?:due|by|on)?\s*(\d{4}-\d{2}-\d{2})\b\.?\s*$/i;
const RELATIVE_DUE = /\s*\b(?:due|by)?\s*(today|tonight|tomorrow)\b\.?\s*$/i;

function extractDue(text: string, today: string): { rest: string; due?: string } {
  const iso = ISO_DUE.exec(text);
  if (iso?.[1] && isValidIsoDate(iso[1])) {
    return { rest: text.slice(0, iso.index).trim(), due: iso[1] };
  }
  const rel = RELATIVE_DUE.exec(text);
  if (rel?.[1]) {
    const due = rel[1].toLowerCase() === 'tomorrow' ? addDays(today, 1) : today;
    return { rest: text.slice(0, rel.index).trim(), due };
  }
  return { rest: text.trim() };
}

function findReminder(
  title: string,
  open: readonly string[],
  allowPartial: boolean,
): string | undefined {
  const key = normalizeTitle(title);
  if (key === '') return undefined;
  const exact = open.find((r) => normalizeTitle(r) === key);
  if (exact || !allowPartial) return exact;
  const partial = open.filter((r) => {
    const candidate = normalizeTitle(r);
    return candidate !== '' && (candidate.includes(key) || key.includes(candidate));
  });
  return partial.length === 1 ? partial[0] : undefined;
}

/**
 * Deterministic, local-only Intent Router: classifies a quick capture and proposes Apple
 * Reminders actions. Runs for every privacy tier because nothing leaves the process.
 */
export function routeIntent(input: IntentInput): IntentResult {
  const [firstLine = '', ...restLines] = input.text.trim().split(/\r?\n/);
  const headline = firstLine.trim();
  const notes = restLines.join('\n').trim();
  const open = input.open_reminders ?? [];

  const done = DONE_PREFIX.exec(headline);
  if (done?.[1] && (input.node_type === undefined || input.node_type === 'task')) {
    const match = findReminder(done[1], open, true);
    return {
      node_type: input.node_type ?? 'thought',
      title: truncate(headline, TITLE_MAX),
      actions: match ? [{ op: 'complete', title: match, match_title: match }] : [],
    };
  }

  const taskMatch = TASK_PREFIX.exec(headline);
  const nodeType = input.node_type ?? (taskMatch ? 'task' : 'thought');
  const { rest, due } = extractDue(
    nodeType === 'task' && taskMatch?.[1] ? taskMatch[1] : headline,
    input.today,
  );
  const title = truncate(rest === '' ? headline : rest, TITLE_MAX);
  const result: IntentResult = { node_type: nodeType, title, actions: [] };
  if (due) result.due = due;

  const wantsReminder = nodeType === 'task' || (nodeType === 'financial_entry' && due);
  if (wantsReminder) {
    const existing = findReminder(title, open, false);
    const action: IntentAction = existing
      ? { op: 'update', title, match_title: existing }
      : { op: 'create', title };
    if (due) action.due = due;
    if (notes) action.notes = truncate(notes, NOTES_MAX);
    result.actions.push(action);
  }
  return result;
}
