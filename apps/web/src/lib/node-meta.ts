import type { GraphNode, NodeType, PrivacyTier, QuickCaptureNodeType } from '../types.ts';

export interface NodeTypeMeta {
  label: string;
  tagLabel: string;
  color: string;
  textColor: string;
  borderWidth: number;
  badgeClass: string;
}

export const NODE_TYPE_META: Record<NodeType, NodeTypeMeta> = {
  meeting: {
    label: 'Meeting',
    tagLabel: 'MEETING',
    color: '#FFEB3B',
    textColor: '#000000',
    borderWidth: 3,
    badgeClass: 'bg-nb-yellow text-nb-black border-2 border-nb-black',
  },
  task: {
    label: 'Task',
    tagLabel: 'TASK',
    color: '#4CAF50',
    textColor: '#000000',
    borderWidth: 3,
    badgeClass: 'bg-nb-green text-nb-black border-2 border-nb-black',
  },
  idea: {
    label: 'Idea',
    tagLabel: 'IDEA',
    color: '#2196F3',
    textColor: '#000000',
    borderWidth: 3,
    badgeClass: 'bg-nb-blue text-nb-black border-2 border-nb-black',
  },
  project: {
    label: 'Project',
    tagLabel: 'PROJECT',
    color: '#FF9800',
    textColor: '#000000',
    borderWidth: 3,
    badgeClass: 'bg-nb-orange text-nb-black border-2 border-nb-black',
  },
  plan: {
    label: 'Plan',
    tagLabel: 'PLAN',
    color: '#FFEB3B',
    textColor: '#000000',
    borderWidth: 3,
    badgeClass: 'bg-nb-yellow text-nb-black border-2 border-nb-black',
  },
  person: {
    label: 'Person',
    tagLabel: 'PERSON',
    color: '#FFFFFF',
    textColor: '#000000',
    borderWidth: 4,
    badgeClass: 'bg-nb-white text-nb-black border-2 border-nb-black',
  },
  financial_entry: {
    label: 'Finance',
    tagLabel: 'FINANCE',
    color: '#FFFFFF',
    textColor: '#000000',
    borderWidth: 3,
    badgeClass: 'bg-nb-white text-nb-black border-2 border-nb-black',
  },
  thought: {
    label: 'Thought',
    tagLabel: 'PRIVATE',
    color: '#FFFBEB',
    textColor: '#000000',
    borderWidth: 3,
    badgeClass: 'bg-nb-paper text-nb-black border-2 border-nb-black',
  },
  wellbeing_log: {
    label: 'Wellbeing',
    tagLabel: 'HEALTH',
    color: '#FFFFFF',
    textColor: '#000000',
    borderWidth: 3,
    badgeClass: 'bg-nb-white text-nb-black border-2 border-nb-black',
  },
  insight: {
    label: 'Insight',
    tagLabel: 'INSIGHT',
    color: '#FFEB3B',
    textColor: '#000000',
    borderWidth: 3,
    badgeClass: 'bg-nb-yellow text-nb-black border-2 border-nb-black',
  },
  day_node: {
    label: 'Day',
    tagLabel: 'DAY',
    color: '#000000',
    textColor: '#FFFFFF',
    borderWidth: 3,
    badgeClass: 'bg-nb-black text-nb-white border-2 border-nb-black',
  },
  tool_ref: {
    label: 'Tool',
    tagLabel: 'TOOL',
    color: '#FFFFFF',
    textColor: '#000000',
    borderWidth: 3,
    badgeClass: 'bg-nb-white text-nb-black border-2 border-nb-black',
  },
};

export interface PrivacyTierMeta {
  label: string;
  encryptedAtRest: boolean;
  badgeClass: string;
  description: string;
}

export const PRIVACY_TIER_META: Record<PrivacyTier, PrivacyTierMeta> = {
  standard: {
    label: 'Standard',
    encryptedAtRest: false,
    badgeClass: 'bg-nb-paper text-nb-black border-2 border-nb-black',
    description: 'General notes & meetings; cloud AI routing allowed.',
  },
  work_confidential: {
    label: 'Work Confidential',
    encryptedAtRest: false,
    badgeClass: 'bg-nb-orange text-nb-black border-2 border-nb-black',
    description: 'Blocked from free cloud AI by default.',
  },
  personal_private: {
    label: 'Personal Private',
    encryptedAtRest: true,
    badgeClass: 'bg-nb-black text-nb-white border-2 border-nb-black',
    description: 'AES-256-GCM encrypted at rest; never sent to free cloud AI.',
  },
  private_health: {
    label: 'Private Health',
    encryptedAtRest: true,
    badgeClass: 'bg-nb-black text-nb-white border-2 border-nb-black',
    description: 'AES-256-GCM encrypted at rest; local analytics only.',
  },
  financial: {
    label: 'Financial',
    encryptedAtRest: true,
    badgeClass: 'bg-nb-black text-nb-white border-2 border-nb-black',
    description: 'AES-256-GCM encrypted at rest; strictly local processing only.',
  },
};

/**
 * Default privacy tier when switching node type in Quick Capture.
 * `financial_entry` always defaults to `financial`; `thought` defaults to `personal_private`.
 */
export function defaultPrivacyTierForNodeType(nodeType: QuickCaptureNodeType): PrivacyTier {
  if (nodeType === 'financial_entry') return 'financial';
  if (nodeType === 'thought') return 'personal_private';
  return 'standard';
}

const SPEAKER_PATTERN = /\bSpeaker\s+(\d{1,3})\b/gi;

/**
 * Extracts deduplicated unassigned diarized speaker labels (e.g. `Speaker 1`, `Speaker 2`)
 * from a meeting node's explicit list, content_md, title, or aliases.
 */
export function extractUnassignedSpeakers(node: GraphNode): string[] {
  if (node.type !== 'meeting') return [];
  const numbers = new Set<number>();

  const scan = (text: string | null | undefined) => {
    if (!text) return;
    SPEAKER_PATTERN.lastIndex = 0;
    let match: RegExpExecArray | null = SPEAKER_PATTERN.exec(text);
    while (match !== null) {
      const num = Number(match[1]);
      if (Number.isInteger(num) && num >= 0 && num <= 999) {
        numbers.add(num);
      }
      match = SPEAKER_PATTERN.exec(text);
    }
  };

  for (const label of node.unassigned_speakers ?? []) scan(label);
  scan(node.content_md);
  scan(node.title);
  for (const alias of node.aliases) scan(alias);

  return [...numbers].sort((a, b) => a - b).map((n) => `Speaker ${n}`);
}

export function isEncryptedTier(tier: PrivacyTier): boolean {
  return PRIVACY_TIER_META[tier].encryptedAtRest;
}
