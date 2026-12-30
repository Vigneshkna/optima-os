import { describe, expect, it, vi } from 'vitest';
import {
  BACKUP_PATH,
  ExportScopeError,
  isSafeVaultPath,
  parseGraphBackup,
  renderFrontmatter,
  renderVault,
  sanitizeStem,
  ScopedNodeOpener,
  selectDelta,
  toTag,
  type GraphEdge,
  type GraphNode,
} from '../src/index.ts';
import { edge, node, splitNote, T0, testCipher, wikiLinkTargets } from './fixtures.ts';

const OPTS = { timeZone: 'Asia/Kolkata', now: new Date('2026-12-19T00:00:00Z') };
const ALL = [
  'standard',
  'work_confidential',
  'personal_private',
  'private_health',
  'financial',
] as const;

function sampleGraph() {
  const cipher = testCipher();
  const day = node(cipher, {
    type: 'day_node',
    title: '2026-12-18',
    payload: { date: '2026-12-18' },
  });
  const project = node(cipher, { type: 'project', title: 'Optima OS' });
  const priya = node(cipher, { type: 'person', title: 'Priya', payload: { aliases: ['Pri'] } });
  const meeting = node(cipher, {
    type: 'meeting',
    title: 'Design sync',
    content_md: 'We agreed to ship the exporter.',
    payload: {
      decisions: ['Ship Slice 4'],
      tags: ['Roadmap', 'Q4 planning'],
      transcript: '[0s] Speaker 1: Hello\n[2s] Speaker 2: Hi',
    },
  });
  const task = node(cipher, {
    type: 'task',
    title: 'Ship exporter',
    payload: { due: '2026-12-20', assignee: 'Priya' },
  });
  const idea = node(cipher, { type: 'idea', title: 'Q1: "Plan" [draft] #1 / v2' });
  const bill = node(cipher, {
    type: 'financial_entry',
    title: 'Electricity bill',
    content_md: 'INR 4,200 due',
    payload: { due: '2026-12-20', amount: 4200, currency: 'INR' },
    privacy_tier: 'financial',
  });
  const health = node(cipher, {
    type: 'wellbeing_log',
    title: 'Oncology follow-up',
    privacy_tier: 'private_health',
  });
  const nodes: GraphNode[] = [day, project, priya, meeting, task, idea, bill, health];
  const edges: GraphEdge[] = [
    edge(meeting, day, 'occurred_on'),
    edge(task, day, 'occurred_on'),
    edge(idea, day, 'occurred_on'),
    edge(bill, day, 'occurred_on'),
    edge(health, day, 'occurred_on'),
    edge(meeting, project, 'relates_to'),
    edge(meeting, priya, 'mentions'),
    edge(task, meeting, 'belongs_to'),
    edge(task, priya, 'assigned_to'),
    edge(idea, meeting, 'inspired_by'),
    edge(meeting, bill, 'relates_to', { privacy_tier: 'financial' }),
  ];
  return { cipher, nodes, edges, day, project, priya, meeting, task, idea, bill, health };
}

function fileMap(files: { path: string; content: string }[]) {
  return new Map(files.map((f) => [f.path, f.content]));
}

describe('renderVault — Obsidian Markdown', () => {
  it('writes valid flat YAML frontmatter with quoted WikiLinks, ISO dates, tags, and aliases', () => {
    const g = sampleGraph();
    const { files } = renderVault(g, g.cipher, { ...OPTS, tiers: ['standard'] });
    const notes = fileMap(files);
    const meeting = notes.get('Meetings/2026-12-18 Design sync.md');
    expect(meeting).toBeDefined();
    const { data, body } = splitNote(meeting ?? '');
    expect(data).toMatchObject({
      optima_id: g.meeting.id,
      type: 'meeting',
      privacy_tier: 'standard',
      date: '2026-12-18',
      created: '2026-12-18T03:00:00Z',
      day: '[[2026-12-18]]',
      project: '[[Optima OS]]',
      people: ['[[Priya]]'],
      tags: ['optima/meeting', 'roadmap', 'q4-planning'],
      aliases: ['Design sync'],
    });
    expect(data.related).toEqual(['[[Q1 Plan draft 1 v2|Q1: "Plan" draft #1 / v2]]']);
    // Flat: every property is a scalar or a list of scalars.
    for (const value of Object.values(data)) {
      const items: unknown[] = Array.isArray(value) ? value : [value];
      for (const item of items) expect(['string', 'number', 'boolean']).toContain(typeof item);
    }
    expect(body).toContain('# Design sync');
    expect(body).toContain('Date: [[2026-12-18]]');
    expect(body).toContain('## Minutes\n\nWe agreed to ship the exporter.');
    expect(body).toContain('- [ ] Ship exporter — [[Priya]] (due 2026-12-20)');
    expect(body).toContain('## People\n\n- [[Priya]]');
    expect(body).toContain('> [!quote]- Transcript\n> [0s] Speaker 1: Hello');
  });

  it('renders Daily, Projects, Ideas, and People notes whose WikiLinks all resolve', () => {
    const g = sampleGraph();
    const { files } = renderVault(g, g.cipher, { ...OPTS, tiers: [...ALL] });
    const paths = files.map((f) => f.path);
    expect(paths).toEqual([
      'Daily/2026-12-18.md',
      'Finance/2026-12-18 Electricity bill.md',
      'Ideas/Q1 Plan draft 1 v2.md',
      'Meetings/2026-12-18 Design sync.md',
      'People/Priya.md',
      'Projects/Optima OS.md',
      BACKUP_PATH,
    ]);
    expect(paths.every((p) => isSafeVaultPath(p))).toBe(true);
    const stems = new Set(paths.map((p) => p.slice(p.indexOf('/') + 1).replace(/\.md$/, '')));
    for (const file of files.filter((f) => f.path.endsWith('.md'))) {
      splitNote(file.content);
      for (const target of wikiLinkTargets(file.content)) expect(stems).toContain(target);
    }
    const notes = fileMap(files);
    const daily = notes.get('Daily/2026-12-18.md') ?? '';
    expect(daily).toContain('## Meetings\n\n- [[2026-12-18 Design sync|Design sync]]');
    expect(daily).toContain('- [ ] Ship exporter — [[Priya]] (due 2026-12-20)');
    expect(daily).toContain('## Well-being\n\n- Oncology follow-up');
    const person = splitNote(notes.get('People/Priya.md') ?? '');
    expect(person.data.aliases).toEqual(['Pri']);
    expect(person.body).toContain('## Meetings\n\n- [[2026-12-18 Design sync|Design sync]]');
    expect(person.body).toContain('## Tasks\n\n- [ ] Ship exporter');
    const finance = splitNote(notes.get('Finance/2026-12-18 Electricity bill.md') ?? '');
    expect(finance.data).toMatchObject({ due: '2026-12-20', amount: 4200, currency: 'INR' });
    expect(finance.body).toContain('INR 4,200 due');
  });

  it('avoids collisions even when an existing title matches the generated suffix', () => {
    const cipher = testCipher();
    const last = node(cipher, {
      type: 'idea',
      title: 'Garden',
      created_at: new Date(T0.getTime() + 1),
    });
    const nodes = [
      node(cipher, { type: 'idea', title: 'Garden' }),
      node(cipher, { type: 'idea', title: `Garden (${last.id.slice(0, 8)})` }),
      last,
    ];
    const { files } = renderVault({ nodes, edges: [] }, cipher, { ...OPTS, tiers: ['standard'] });
    expect(new Set(files.map((f) => f.path)).size).toBe(4);
    expect(isSafeVaultPath(`Ideas/${sanitizeStem('... Hidden')}.md`)).toBe(true);
  });

  it('gives colliding titles distinct, case-insensitive-unique stems', () => {
    const cipher = testCipher();
    const a = node(cipher, { type: 'idea', title: 'Garden' });
    const b = node(cipher, {
      type: 'thought',
      title: 'garden',
      created_at: new Date(T0.getTime() + 1),
    });
    const { files } = renderVault({ nodes: [a, b], edges: [] }, cipher, {
      ...OPTS,
      tiers: ['standard'],
    });
    expect(files.map((f) => f.path)).toEqual([
      'Ideas/Garden.md',
      `Ideas/garden (${b.id.slice(0, 8)}).md`,
      BACKUP_PATH,
    ]);
  });
});

describe('scope-gated decryption', () => {
  it('never decrypts or exports tiers outside the caller scope', () => {
    const g = sampleGraph();
    const decryptJson = vi.spyOn(g.cipher, 'decryptJson');
    const openText = vi.spyOn(g.cipher, 'openText');
    const { files } = renderVault(g, g.cipher, { ...OPTS, tiers: ['standard'] });
    expect(decryptJson).not.toHaveBeenCalled();
    expect(openText).not.toHaveBeenCalled();
    const all = files.map((f) => f.content).join('\n');
    expect(files.some((f) => f.path.startsWith('Finance/'))).toBe(false);
    expect(all).not.toMatch(/Electricity|4,200|Oncology|Financial entry|Well-being log/);
    const backup = parseGraphBackup(fileMap(files).get(BACKUP_PATH) ?? '');
    expect(backup.tiers).toEqual(['standard']);
    expect(backup.nodes.map((n) => n.privacy_tier)).not.toContain('financial');
    expect(backup.edges.map((e) => e.privacy_tier)).not.toContain('financial');
  });

  it('decrypts in-scope sensitive tiers for Markdown but keeps them sealed in the backup', () => {
    const g = sampleGraph();
    const { files } = renderVault(g, g.cipher, { ...OPTS, tiers: ['standard', 'financial'] });
    const notes = fileMap(files);
    expect(notes.get('Finance/2026-12-18 Electricity bill.md')).toContain('Electricity bill');
    expect(notes.get('Meetings/2026-12-18 Design sync.md')).toContain(
      '[[2026-12-18 Electricity bill|Electricity bill]]',
    );
    const backupText = notes.get(BACKUP_PATH) ?? '';
    expect(backupText).not.toContain('Electricity');
    const sealed = parseGraphBackup(backupText).nodes.find((n) => n.id === g.bill.id);
    expect(sealed).toMatchObject({ is_encrypted: true, privacy_tier: 'financial' });
    expect(backupText).not.toContain('Oncology');
  });

  it('ScopedNodeOpener refuses out-of-scope tiers before touching the cipher', () => {
    const g = sampleGraph();
    const decryptJson = vi.spyOn(g.cipher, 'decryptJson');
    const opener = new ScopedNodeOpener(g.cipher, ['standard', 'personal_private']);
    expect(() => opener.open(g.bill)).toThrow(ExportScopeError);
    expect(() => opener.open(g.health)).toThrow(/private_health/);
    expect(decryptJson).not.toHaveBeenCalled();
    expect(new ScopedNodeOpener(g.cipher, ['financial']).open(g.bill)).toMatchObject({
      title: 'Electricity bill',
      content_md: 'INR 4,200 due',
    });
  });

  it('skips undecryptable in-scope nodes instead of failing the whole export', () => {
    const g = sampleGraph();
    const broken = {
      ...g.bill,
      payload_json: { ...g.bill.payload_json, tag: 'AAAAAAAAAAAAAAAAAAAAAA' },
    };
    const nodes = g.nodes.map((n) => (n.id === g.bill.id ? broken : n));
    const out = renderVault({ nodes, edges: g.edges }, g.cipher, { ...OPTS, tiers: [...ALL] });
    expect(out.skipped).toEqual([g.bill.id]);
    expect(out.files.some((f) => f.path.startsWith('Finance/'))).toBe(false);
  });
});

describe('backup + delta', () => {
  it('round-trips every in-scope row through the backup schema', () => {
    const g = sampleGraph();
    const edges = g.edges.map((e) => ({ ...e, internal: 'not part of the backup' }));
    const { files } = renderVault({ ...g, edges }, g.cipher, { ...OPTS, tiers: [...ALL] });
    const backup = parseGraphBackup(files.at(-1)?.content ?? '');
    expect(backup.nodes).toEqual(g.nodes);
    expect(backup.edges).toEqual(g.edges);
    expect(backup.exported_at).toEqual(OPTS.now);
  });

  it('selects notes whose node or any linked node/edge changed after the cursor', () => {
    const g = sampleGraph();
    const later = new Date(T0.getTime() + 60_000);
    const renamed = { ...g.priya, title: 'Priya Raman', updated_at: later };
    const nodes = g.nodes.map((n) => (n.id === g.priya.id ? renamed : n));
    const { files } = renderVault({ nodes, edges: g.edges }, g.cipher, {
      ...OPTS,
      tiers: ['standard'],
    });
    expect(selectDelta(files, T0).map((f) => f.path)).toEqual([
      'Daily/2026-12-18.md',
      'Meetings/2026-12-18 Design sync.md',
      'People/Priya Raman.md',
      BACKUP_PATH,
    ]);
    expect(selectDelta(files, later)).toEqual([]);
    expect(selectDelta(files, undefined)).toHaveLength(files.length);
  });
});

describe('frontmatter primitives', () => {
  it('rejects nested keys and normalizes tags', () => {
    expect(() => renderFrontmatter([['Bad Key', 'x']])).toThrow(/invalid frontmatter key/);
    expect(() => renderFrontmatter([['date', { day: '18/12/2026' }]])).toThrow();
    expect(
      renderFrontmatter([
        ['empty', []],
        ['skip', null],
        ['n', 1.5],
      ]),
    ).toBe('---\nn: 1.5\n---');
    expect(toTag('#Deep Work!')).toBe('deep-work');
    expect(toTag('2026')).toBeNull();
  });

  it('truncates long titles on grapheme boundaries within the file-name byte budget', () => {
    const family = '👨‍👩‍👧‍👦';
    const stem = sanitizeStem(family.repeat(40));
    expect(Buffer.byteLength(stem)).toBeLessThanOrEqual(200);
    expect(stem.replaceAll(family, '')).toBe('');
    expect(isSafeVaultPath(`Ideas/${stem}.md`)).toBe(true);
    expect(sanitizeStem(' ..[[]]|#^ ')).toBe('Untitled');
  });
});
