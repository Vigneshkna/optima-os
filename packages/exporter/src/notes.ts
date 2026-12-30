import type { JsonValue, NodeType } from '@optima/core-schema';
import { renderFrontmatter, toTag, type FrontmatterValue } from './frontmatter.ts';
import { escapeInline, isoDay, type Neighbor, type VaultGraph } from './graph.ts';
import type { OpenedNode } from './scope.ts';
import type { VaultFile } from './types.ts';

const PROJECT_TYPES = new Set<NodeType>(['project', 'plan']);
const IDEA_TYPES = new Set<NodeType>(['idea', 'thought', 'insight']);

function strings(value: JsonValue | undefined): string[] {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string' && v.trim() !== '')
    : [];
}

function text(value: JsonValue | undefined): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function section(heading: string, lines: readonly string[]): string[] {
  return lines.length === 0 ? [] : [`## ${heading}`, '', ...lines, ''];
}

/** Tracks the newest change among everything a note reads, for delta export. */
class Usage {
  at: Date;

  constructor(start: Date) {
    this.at = start;
  }

  touch(date: Date): void {
    if (date.getTime() > this.at.getTime()) this.at = date;
  }

  use(n: Neighbor): Neighbor {
    this.touch(n.edge.created_at);
    this.touch(n.other.node.updated_at);
    return n;
  }
}

function taskLine(g: VaultGraph, task: OpenedNode, usage: Usage): string {
  const assignees = g
    .neighbors(task.node.id)
    .filter(
      (n) => n.outgoing && n.edge.relation === 'assigned_to' && n.other.node.type === 'person',
    )
    .map((n) => g.label(usage.use(n).other.node.id));
  const named = text(task.payload.assignee);
  if (assignees.length === 0 && named) assignees.push(escapeInline(named));
  const due = isoDay(task.payload.due);
  const box = task.node.status === 'done' ? 'x' : ' ';
  const who = assignees.length > 0 ? ` — ${assignees.join(', ')}` : '';
  return `- [${box}] ${escapeInline(task.title)}${who}${due ? ` (due ${due})` : ''}`;
}

function bullets(g: VaultGraph, items: readonly Neighbor[]): string[] {
  return items.map((n) => `- ${g.label(n.other.node.id)}`);
}

function links(g: VaultGraph, items: readonly Neighbor[]): string[] {
  return items.map((n) => g.link(n.other.node.id)).filter((l): l is string => l !== null);
}

function transcriptCallout(transcript: string | undefined): string[] {
  if (!transcript) return [];
  const quoted = transcript.split(/\r?\n/).map((line) => (line === '' ? '>' : `> ${line}`));
  return ['> [!quote]- Transcript', ...quoted, ''];
}

function tagsFor(opened: OpenedNode): string[] {
  const tags = [`optima/${opened.node.type}`, ...strings(opened.payload.tags)]
    .map(toTag)
    .filter((t): t is string => t !== null);
  return [...new Set(tags)];
}

function renderDaily(g: VaultGraph, opened: OpenedNode, usage: Usage): string[] {
  const items = g
    .neighbors(opened.node.id)
    .filter((n) => !n.outgoing && n.edge.relation === 'occurred_on')
    .map((n) => usage.use(n));
  const of = (pred: (t: NodeType) => boolean) => items.filter((n) => pred(n.other.node.type));
  return [
    ...section(
      'Meetings',
      bullets(
        g,
        of((t) => t === 'meeting'),
      ),
    ),
    ...section(
      'Tasks',
      of((t) => t === 'task').map((n) => taskLine(g, n.other, usage)),
    ),
    ...section(
      'Ideas & notes',
      bullets(
        g,
        of((t) => IDEA_TYPES.has(t)),
      ),
    ),
    ...section(
      'Projects',
      bullets(
        g,
        of((t) => PROJECT_TYPES.has(t)),
      ),
    ),
    ...section(
      'People',
      bullets(
        g,
        of((t) => t === 'person'),
      ),
    ),
    ...section(
      'Finance',
      bullets(
        g,
        of((t) => t === 'financial_entry'),
      ),
    ),
    ...section(
      'Well-being',
      bullets(
        g,
        of((t) => t === 'wellbeing_log'),
      ),
    ),
    ...section(
      'Other',
      bullets(
        g,
        of((t) => t === 'tool_ref'),
      ),
    ),
  ];
}

/** Renders one node into an Obsidian note: flat YAML frontmatter + body `[[WikiLinks]]`. */
export function renderNote(g: VaultGraph, opened: OpenedNode): VaultFile {
  const { node, payload } = opened;
  const path = g.pathOf(node.id);
  if (!path) throw new Error('node has no vault note');
  const usage = new Usage(node.updated_at);
  const isDaily = node.type === 'day_node';
  const linked = isDaily
    ? []
    : g
        .neighbors(node.id)
        .filter((n) => n.edge.relation !== 'occurred_on')
        .map((n) => usage.use(n));
  const of = (pred: (t: NodeType) => boolean) => linked.filter((n) => pred(n.other.node.type));
  const people = of((t) => t === 'person');
  const projects = of((t) => PROJECT_TYPES.has(t));
  const tasks = of((t) => t === 'task');
  const meetings = of((t) => t === 'meeting');
  const related = of(
    (t) => t !== 'person' && t !== 'task' && t !== 'meeting' && !PROJECT_TYPES.has(t),
  );

  const dayNodeId = g.dayNodeOf(node.id);
  const stem = path.slice(path.indexOf('/') + 1, -3);
  const aliases = [...strings(payload.aliases), ...(stem === opened.title ? [] : [opened.title])];
  const entries: [string, FrontmatterValue][] = [
    ['optima_id', node.id],
    ['type', node.type],
    ['privacy_tier', node.privacy_tier],
    ['status', node.status],
    ['created_by', node.created_by],
    ['confidence', Math.round(node.confidence * 100) / 100],
    ['date', { day: g.dayOf(node.id) }],
    ['created', node.created_at],
    ['updated', node.updated_at],
    ['day', !isDaily && dayNodeId ? g.link(dayNodeId) : null],
    ['project', links(g, projects)[0] ?? null],
    ['people', links(g, people)],
    ['related', links(g, [...projects.slice(1), ...meetings, ...related])],
    ['due', isoDay(payload.due) ? { day: isoDay(payload.due) ?? '' } : null],
    ['amount', typeof payload.amount === 'number' ? payload.amount : null],
    ['currency', text(payload.currency) ?? null],
    ['tags', tagsFor(opened)],
    ['aliases', [...new Set(aliases)]],
  ];

  const body: string[] = [`# ${escapeInline(opened.title)}`, ''];
  if (isDaily) {
    body.push(...renderDaily(g, opened, usage));
  } else {
    if (dayNodeId) body.push(`Date: ${g.label(dayNodeId)}`, '');
    if (opened.content_md?.trim()) {
      if (node.type === 'meeting') body.push('## Minutes', '');
      body.push(opened.content_md.trim(), '');
    }
    body.push(
      ...section(
        'Decisions',
        strings(payload.decisions).map((d) => `- ${escapeInline(d)}`),
      ),
      ...section(
        node.type === 'meeting' ? 'Action items' : 'Tasks',
        tasks.map((n) => taskLine(g, n.other, usage)),
      ),
      ...section('Meetings', bullets(g, meetings)),
      ...section('People', bullets(g, people)),
      ...section('Projects', bullets(g, projects)),
      ...section('Related', bullets(g, related)),
      ...(node.type === 'meeting' ? transcriptCallout(text(payload.transcript)) : []),
    );
  }

  const content = `${renderFrontmatter(entries)}\n\n${body.join('\n').trimEnd()}\n`;
  return { path, content, node_id: node.id, modified_at: usage.at };
}
