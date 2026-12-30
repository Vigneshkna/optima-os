import { NODE_TYPES, type DashboardResponse, type GraphEdge, type GraphNode } from '../types.ts';

export type QaStressState = 'default' | 'long' | 'empty' | 'loading' | 'error' | 'locked' | 'focus';

export const QA_STRESS_STATES: readonly { id: QaStressState; label: string }[] = [
  { id: 'default', label: 'Default' },
  { id: 'long', label: 'Long / SHA-256' },
  { id: 'empty', label: 'Empty' },
  { id: 'loading', label: 'Loading' },
  { id: 'error', label: 'Error' },
  { id: 'locked', label: 'Locked Tier' },
  { id: 'focus', label: 'Keyboard Focus' },
];

export const QA_SAMPLE_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

const BASE_TIME = '2026-12-18T12:00:00.000Z';

const LONG_UNBROKEN_TITLE = `UnbrokenIdentifier_${QA_SAMPLE_SHA256}_SuperLongMeetingTitleWithoutSpacesOrHyphens`;

function makeNode(
  index: number,
  type: (typeof NODE_TYPES)[number],
  overrides: Partial<GraphNode> = {},
): GraphNode {
  const id = `qa-node-${type}-${index}`;
  const isPrivate = type === 'financial_entry' || type === 'thought' || type === 'wellbeing_log';
  const privacyTier =
    type === 'financial_entry'
      ? 'financial'
      : type === 'wellbeing_log'
        ? 'private_health'
        : type === 'thought'
          ? 'personal_private'
          : 'standard';

  return {
    id,
    type,
    title:
      type === 'day_node'
        ? '2026-12-18'
        : type === 'person'
          ? 'Maya Lin'
          : `Sample ${type.replace(/_/g, ' ')} node`,
    aliases: [],
    content_md:
      type === 'meeting'
        ? [
            '### Minutes of Meeting',
            '- **Speaker 1**: Verified Cloudflare Pages PWA headers and offline shell.',
            '- **Speaker 2**: Confirmed ARM64 Docker build and FFmpeg chunking.',
          ].join('\n')
        : `Calm Neubrutalist summary for ${type} in Optima OS.`,
    unassigned_speakers: type === 'meeting' ? ['Speaker 1', 'Speaker 2'] : undefined,
    locked: isPrivate && type === 'financial_entry',
    privacy_tier: privacyTier,
    status: 'active',
    created_by: type === 'meeting' || type === 'task' ? 'ai_extracted' : 'user',
    confidence: type === 'meeting' ? 0.94 : 1,
    valid_from: BASE_TIME,
    valid_to: null,
    created_at: BASE_TIME,
    updated_at: BASE_TIME,
    matched: true,
    ...overrides,
  };
}

export interface QaDataset {
  nodes: GraphNode[];
  edges: GraphEdge[];
  dashboard: DashboardResponse | null;
  inspectorNode: GraphNode | null;
  meetingNode: GraphNode;
  peopleNodes: GraphNode[];
}

export function buildQaDataset(stress: QaStressState): QaDataset {
  const fallbackMeeting = makeNode(0, 'meeting', {
    title: stress === 'long' ? LONG_UNBROKEN_TITLE : 'Architecture & PWA Sync',
    content_md:
      stress === 'long'
        ? `SHA-256: \`${QA_SAMPLE_SHA256}\`\n\nUnbroken token: ${LONG_UNBROKEN_TITLE}\n\n- **Speaker 1**: Verified streaming hash.\n- **Speaker 2**: Checked mobile safe areas.`
        : [
            '### Minutes of Meeting',
            '- **Speaker 1**: Finalized Cloudflare Pages `_headers` and native SPA fallback.',
            '- **Speaker 2**: Verified ARM64 Docker image and 15-minute FFmpeg audio chunking.',
          ].join('\n'),
  });

  if (stress === 'empty') {
    return {
      nodes: [],
      edges: [],
      dashboard: {
        date: '2026-12-18',
        generated_at: BASE_TIME,
        open_task_count: 0,
        tasks: [],
        moms: [],
        ingest: { queued: 0, processing: 0, failed: 0 },
        proposed_count: 0,
      },
      inspectorNode: null,
      meetingNode: fallbackMeeting,
      peopleNodes: [],
    };
  }

  const allVariantNodes: GraphNode[] = NODE_TYPES.map((type, idx) => {
    const isLockedMode = stress === 'locked';
    const isLongMode = stress === 'long';

    if (type === 'meeting') {
      return {
        ...fallbackMeeting,
        id: `qa-node-meeting-${idx}`,
        locked: isLockedMode,
        privacy_tier: isLockedMode ? 'work_confidential' : 'standard',
      };
    }

    return makeNode(idx, type, {
      title: isLongMode
        ? `${type.toUpperCase()}_${QA_SAMPLE_SHA256}`
        : type === 'day_node'
          ? '2026-12-18'
          : type === 'person'
            ? 'Maya Lin'
            : type === 'financial_entry'
              ? 'Quarterly Tax Reserve'
              : type === 'wellbeing_log'
                ? 'Morning Recovery & Sleep'
                : type === 'thought'
                  ? 'Private Evening Reflection'
                  : `Optima ${type.replace(/_/g, ' ')}`,
      locked:
        isLockedMode ||
        (type === 'financial_entry' && stress === 'default') ||
        (type === 'wellbeing_log' && isLockedMode),
      content_md: isLockedMode
        ? null
        : isLongMode
          ? `verified_sha256=${QA_SAMPLE_SHA256} ${LONG_UNBROKEN_TITLE}`
          : `Details for ${type.replace(/_/g, ' ')} node.`,
      privacy_tier: isLockedMode
        ? type === 'wellbeing_log'
          ? 'private_health'
          : type === 'thought'
            ? 'personal_private'
            : 'financial'
        : type === 'financial_entry'
          ? 'financial'
          : type === 'wellbeing_log'
            ? 'private_health'
            : type === 'thought'
              ? 'personal_private'
              : 'standard',
    });
  });

  const extraPerson = makeNode(99, 'person', {
    id: 'qa-node-person-extra',
    title: stress === 'long' ? `Jordan_${QA_SAMPLE_SHA256.slice(0, 24)}` : 'Jordan Patel',
  });

  const nodes = [...allVariantNodes, extraPerson];
  const byType = new Map(allVariantNodes.map((n) => [n.type, n]));
  const day = byType.get('day_node');
  const meeting = byType.get('meeting') ?? fallbackMeeting;
  const task = byType.get('task');
  const idea = byType.get('idea');
  const project = byType.get('project');
  const person = byType.get('person');
  const finance = byType.get('financial_entry');
  const wellbeing = byType.get('wellbeing_log');
  const thought = byType.get('thought');

  const edgePairs: [GraphNode | undefined, GraphNode | undefined, string][] = [
    [meeting, day, 'occurred_on'],
    [task, meeting, 'belongs_to'],
    [task, person, 'assigned_to'],
    [idea, project, 'inspired_by'],
    [meeting, project, 'mentions'],
    [finance, day, 'occurred_on'],
    [wellbeing, day, 'occurred_on'],
    [thought, idea, 'relates_to'],
  ];

  const edges: GraphEdge[] = edgePairs
    .filter(
      (pair): pair is [GraphNode, GraphNode, string] =>
        pair[0] !== undefined && pair[1] !== undefined,
    )
    .map(([source, target, relation], idx) => ({
      id: `qa-edge-${idx}`,
      source_id: source.id,
      target_id: target.id,
      relation,
      weight: 1,
      privacy_tier: source.privacy_tier,
      status: 'active',
      created_by: 'ai_extracted',
      confidence: 0.92,
      valid_from: BASE_TIME,
      valid_to: null,
      created_at: BASE_TIME,
    }));

  const inspectorNode = stress === 'locked' ? (finance ?? meeting) : meeting;

  const dashboard: DashboardResponse = {
    date: '2026-12-18',
    generated_at: BASE_TIME,
    open_task_count: 4,
    tasks: [],
    moms: [],
    ingest: {
      queued: stress === 'loading' ? 3 : 1,
      processing: stress === 'loading' ? 2 : 0,
      failed: stress === 'error' ? 2 : 0,
    },
    proposed_count: 2,
  };

  return {
    nodes,
    edges,
    dashboard,
    inspectorNode,
    meetingNode: meeting,
    peopleNodes: nodes.filter((n) => n.type === 'person'),
  };
}
