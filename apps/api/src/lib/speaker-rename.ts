import { randomUUID } from 'node:crypto';
import type { JsonObject, JsonValue, PrivacyTier } from '@optima/core-schema';
import { ScopedNodeOpener, type GraphNode, type OpenedNode } from '@optima/exporter';
import { nodeAad, sealNode, type FieldCipher } from '@optima/privacy-router';
import { z } from 'zod';
import type {
  NewEdge,
  NodeRewrite,
  SpeakerRenameContext,
  SpeakerRenamePlan,
} from '../store/types.ts';
import { normalizeTitle } from './text.ts';

export const speakerRenameSchema = z
  .strictObject({
    /** Diarized label exactly as produced by STT, e.g. `Speaker 2`. */
    label: z
      .string()
      .trim()
      .regex(/^Speaker \d{1,3}$/, 'label must look like "Speaker 2"'),
    person_id: z.uuid().optional(),
    name: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^[^\r\n]+$/)
      .optional(),
  })
  .refine((d) => d.person_id !== undefined || d.name !== undefined, {
    error: 'person_id or name is required',
    path: ['name'],
  });

export type SpeakerRenameInput = z.infer<typeof speakerRenameSchema>;

export interface SpeakerRenameResult {
  meeting_id: string;
  label: string;
  person: { id: string; name: string; created: boolean };
  replacements: number;
  tasks_updated: string[];
  aliases_added: string[];
}

/** Domain failure mapped to an HTTP response by the route. */
export class SpeakerRenameError extends Error {
  override name = 'SpeakerRenameError';
  readonly status: 403 | 404 | 409;
  readonly code: string;
  readonly tier: PrivacyTier | undefined;

  constructor(status: 403 | 404 | 409, code: string, tier?: PrivacyTier) {
    super(code);
    this.status = status;
    this.code = code;
    this.tier = tier;
  }
}

export interface SpeakerRenameDeps {
  cipher: FieldCipher;
  tiers: readonly PrivacyTier[];
  day: string;
  encryptWorkConfidential: boolean;
}

function strings(value: JsonValue | undefined): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/** Replaces whole-token occurrences of `label` (so `Speaker 2` never matches `Speaker 20`). */
function replacer(label: string, name: string) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'giu');
  let count = 0;
  const replace = (text: string): string =>
    text.replace(pattern, () => {
      count += 1;
      return name;
    });
  return { replace, count: () => count };
}

/** Re-seals a node with its stored encryption state (the neutral title of sealed rows is kept). */
function reseal(
  opened: OpenedNode,
  title: string,
  content: string | null,
  payload: JsonObject,
  cipher: FieldCipher,
): NodeRewrite {
  const { node } = opened;
  if (!node.is_encrypted) return { id: node.id, title, content_md: content, payload_json: payload };
  return {
    id: node.id,
    title: node.title,
    content_md: content === null ? null : cipher.sealText(content, nodeAad(node.id, 'content_md')),
    payload_json: {
      ...cipher.encryptJson({ ...payload, title }, nodeAad(node.id, 'payload_json')),
    },
  };
}

function resolvePerson(
  context: SpeakerRenameContext,
  input: SpeakerRenameInput,
  opener: ScopedNodeOpener,
): OpenedNode | null {
  if (input.person_id !== undefined) {
    const found = context.people.find((p) => p.id === input.person_id);
    if (!found) throw new SpeakerRenameError(404, 'person_not_found');
    return opener.open(found);
  }
  const key = normalizeTitle(input.name ?? '');
  const matches = context.people
    .map((p) => opener.open(p))
    .filter((p) => [p.title, ...strings(p.payload.aliases)].some((n) => normalizeTitle(n) === key));
  if (matches.length > 1) throw new SpeakerRenameError(409, 'ambiguous_person');
  return matches[0] ?? null;
}

/**
 * Plans a `Speaker N` -> person rename across the meeting transcript/MoM, its linked task
 * assignments, and the person's aliases. Pure: the store applies the plan in one transaction.
 */
export function planSpeakerRename(
  context: SpeakerRenameContext,
  input: SpeakerRenameInput,
  deps: SpeakerRenameDeps,
): { plan: SpeakerRenamePlan; result: SpeakerRenameResult } {
  const opener = new ScopedNodeOpener(deps.cipher, deps.tiers);
  const meeting = opener.open(context.meeting);
  const tier = meeting.node.privacy_tier;
  const outOfScope = context.tasks.find((t: GraphNode) => !opener.allows(t.privacy_tier));
  if (outOfScope) throw new SpeakerRenameError(403, 'forbidden', outOfScope.privacy_tier);

  const existing = resolvePerson(context, input, opener);
  // A stricter-tier person's name must never be copied into a less protected meeting.
  if (
    existing &&
    existing.node.privacy_tier !== tier &&
    existing.node.privacy_tier !== 'standard'
  ) {
    throw new SpeakerRenameError(409, 'tier_mismatch');
  }
  const personName = existing?.title ?? input.name ?? '';
  const personId = existing?.node.id ?? randomUUID();
  const { replace, count } = replacer(input.label, personName);

  const payload: JsonObject = { ...meeting.payload };
  delete payload.title;
  if (typeof payload.transcript === 'string') payload.transcript = replace(payload.transcript);
  if (Array.isArray(payload.decisions)) payload.decisions = strings(payload.decisions).map(replace);
  if (Array.isArray(payload.proposed_edges)) {
    payload.proposed_edges = payload.proposed_edges.map((edge) => {
      if (!edge || typeof edge !== 'object' || Array.isArray(edge)) return edge;
      const updated = { ...edge };
      for (const key of ['source_title', 'target_title']) {
        if (typeof updated[key] === 'string') updated[key] = replace(updated[key]);
      }
      return updated;
    });
  }
  const labelKey = input.label.toLowerCase();
  const resolutions = Array.isArray(payload.speaker_resolutions) ? payload.speaker_resolutions : [];
  const previous = resolutions
    .filter((r): r is JsonObject => typeof r === 'object' && r !== null && !Array.isArray(r))
    .filter(
      (r) => typeof r.speaker_label === 'string' && r.speaker_label.toLowerCase() === labelKey,
    )
    .map((r) => r.resolved_name)
    .filter((n): n is string => typeof n === 'string');
  payload.speaker_resolutions = [
    ...resolutions.filter(
      (r) =>
        !(
          typeof r === 'object' &&
          r !== null &&
          !Array.isArray(r) &&
          typeof r.speaker_label === 'string' &&
          r.speaker_label.toLowerCase() === labelKey
        ),
    ),
    { speaker_label: input.label, resolved_name: personName, confidence: 1 },
  ];
  const meetingTitle = replace(meeting.title);
  const meetingContent = meeting.content_md === null ? null : replace(meeting.content_md);
  const rewrites: NodeRewrite[] = [
    reseal(meeting, meetingTitle, meetingContent, payload, deps.cipher),
  ];
  const edges: NewEdge[] = [
    {
      source_id: meeting.node.id,
      target_id: personId,
      relation: 'mentions',
      privacy_tier: tier,
      confidence: 1,
    },
  ];

  const tasksUpdated: string[] = [];
  for (const task of context.tasks.map((t) => opener.open(t))) {
    const before = count();
    const taskPayload: JsonObject = { ...task.payload };
    delete taskPayload.title;
    let assigned = false;
    if (
      typeof taskPayload.assignee === 'string' &&
      taskPayload.assignee.toLowerCase() === labelKey
    ) {
      taskPayload.assignee = personName;
      assigned = true;
    }
    if (typeof taskPayload.notes === 'string') taskPayload.notes = replace(taskPayload.notes);
    if (typeof taskPayload.match_title === 'string')
      taskPayload.match_title = replace(taskPayload.match_title);
    const title = replace(task.title);
    const content = task.content_md === null ? null : replace(task.content_md);
    if (!assigned && count() === before) continue;
    if (tier !== 'standard' && task.node.privacy_tier !== tier)
      throw new SpeakerRenameError(409, 'tier_mismatch');
    tasksUpdated.push(task.node.id);
    rewrites.push(reseal(task, title, content, taskPayload, deps.cipher));
    if (assigned) {
      edges.push({
        source_id: task.node.id,
        target_id: personId,
        relation: 'assigned_to',
        privacy_tier: task.node.privacy_tier,
        confidence: 1,
      });
    }
  }
  if (count() === 0 && tasksUpdated.length === 0 && previous.length === 0) {
    throw new SpeakerRenameError(404, 'label_not_found');
  }

  const known = new Set([personName, ...strings(existing?.payload.aliases)].map(normalizeTitle));
  // Resolving to a shared person must not publish aliases learned in a private meeting.
  const aliasesAdded =
    existing && existing.node.privacy_tier !== tier
      ? []
      : [...previous, ...(input.name === undefined ? [] : [input.name])].filter((alias) => {
          const k = normalizeTitle(alias);
          if (k === '' || known.has(k)) return false;
          known.add(k);
          return true;
        });
  let newPerson: SpeakerRenamePlan['newPerson'] = null;
  if (existing) {
    if (aliasesAdded.length > 0) {
      const personPayload: JsonObject = {
        ...existing.payload,
        aliases: [...strings(existing.payload.aliases), ...aliasesAdded],
      };
      delete personPayload.title;
      rewrites.push(
        reseal(existing, existing.title, existing.content_md, personPayload, deps.cipher),
      );
    }
  } else {
    const sealed = sealNode(
      {
        id: personId,
        type: 'person',
        title: personName,
        content_md: null,
        payload: { aliases: aliasesAdded },
        privacy_tier: tier,
        status: 'active',
        day: deps.day,
      },
      deps.cipher,
      { encryptWorkConfidential: deps.encryptWorkConfidential },
    );
    newPerson = sealed;
  }

  return {
    plan: { rewrites, newPerson, edges },
    result: {
      meeting_id: meeting.node.id,
      label: input.label,
      person: { id: personId, name: personName, created: existing === null },
      replacements: count(),
      tasks_updated: tasksUpdated,
      aliases_added: aliasesAdded,
    },
  };
}
