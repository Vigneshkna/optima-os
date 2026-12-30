import type {
  GraphEdge,
  GraphNode,
  GraphResponse,
  NodeType,
  QuickCaptureInput,
  SpeakerRenameInput,
  SpeakerRenameResponse,
} from '../types.ts';

const NOW = '2026-12-18T12:00:00.000Z';

export function createInitialMockGraph(): GraphResponse {
  const dayId = '11111111-1111-4111-8111-111111111101';
  const projectId = '11111111-1111-4111-8111-111111111102';
  const meetingId = '11111111-1111-4111-8111-111111111103';
  const taskId = '11111111-1111-4111-8111-111111111104';
  const personId = '11111111-1111-4111-8111-111111111105';
  const ideaId = '11111111-1111-4111-8111-111111111106';
  const financeId = '11111111-1111-4111-8111-111111111107';

  const nodes: GraphNode[] = [
    {
      id: dayId,
      type: 'day_node',
      title: '2026-12-18',
      aliases: [],
      content_md: 'Daily anchor node for December 18, 2026.',
      privacy_tier: 'standard',
      status: 'active',
      created_by: 'user',
      confidence: 1,
      valid_from: NOW,
      valid_to: null,
      created_at: NOW,
      updated_at: NOW,
      matched: true,
    },
    {
      id: projectId,
      type: 'project',
      title: 'Optima OS',
      aliases: ['Life OS'],
      content_md:
        'Self-hosted $0/month personal Life OS: voice-to-MoM, universal knowledge graph, Apple Reminders sync, and Obsidian vault backup.',
      privacy_tier: 'standard',
      status: 'active',
      created_by: 'user',
      confidence: 1,
      valid_from: NOW,
      valid_to: null,
      created_at: NOW,
      updated_at: NOW,
      matched: true,
    },
    {
      id: meetingId,
      type: 'meeting',
      title: 'Architecture & PWA Sync',
      aliases: [],
      content_md: [
        '### Minutes of Meeting',
        '- **Speaker 1**: Finalized Cloudflare Pages `_headers` and native SPA fallback.',
        '- **Speaker 2**: Verified ARM64 Docker image and 15-minute FFmpeg audio chunking.',
        '- Decision: Keep Bearer tokens in iOS Keychain and PWA `localStorage` only.',
      ].join('\n'),
      unassigned_speakers: ['Speaker 1', 'Speaker 2'],
      privacy_tier: 'standard',
      status: 'active',
      created_by: 'ai_extracted',
      confidence: 0.94,
      valid_from: NOW,
      valid_to: null,
      created_at: NOW,
      updated_at: NOW,
      matched: true,
    },
    {
      id: taskId,
      type: 'task',
      title: 'Ship Cloudflare Pages PWA build',
      aliases: [],
      content_md:
        'Verify `pnpm --filter web build`, Neubrutalism standalone install, and CORS preflight.',
      privacy_tier: 'standard',
      status: 'active',
      created_by: 'ai_extracted',
      confidence: 0.91,
      valid_from: NOW,
      valid_to: null,
      created_at: NOW,
      updated_at: NOW,
      matched: true,
    },
    {
      id: personId,
      type: 'person',
      title: 'Maya Lin',
      aliases: ['Maya'],
      content_md: 'Design systems & mobile PWA lead.',
      privacy_tier: 'standard',
      status: 'active',
      created_by: 'user',
      confidence: 1,
      valid_from: NOW,
      valid_to: null,
      created_at: NOW,
      updated_at: NOW,
      matched: true,
    },
    {
      id: ideaId,
      type: 'idea',
      title: 'Voice-first evening reflection prompt',
      aliases: [],
      content_md: '2-minute Action Button memo before bed that summarizes wins and open loops.',
      privacy_tier: 'standard',
      status: 'active',
      created_by: 'user',
      confidence: 1,
      valid_from: NOW,
      valid_to: null,
      created_at: NOW,
      updated_at: NOW,
      matched: true,
    },
    {
      id: financeId,
      type: 'financial_entry',
      title: 'Encrypted Financial Record',
      aliases: [],
      content_md: null,
      locked: true,
      privacy_tier: 'financial',
      status: 'active',
      created_by: 'user',
      confidence: 1,
      valid_from: NOW,
      valid_to: null,
      created_at: NOW,
      updated_at: NOW,
      matched: true,
    },
  ];

  const edges: GraphEdge[] = [
    {
      id: '22222222-2222-4222-8222-222222222201',
      source_id: meetingId,
      target_id: dayId,
      relation: 'occurred_on',
      weight: 1,
      privacy_tier: 'standard',
      status: 'active',
      created_by: 'ai_extracted',
      confidence: 1,
      valid_from: NOW,
      valid_to: null,
      created_at: NOW,
    },
    {
      id: '22222222-2222-4222-8222-222222222202',
      source_id: meetingId,
      target_id: projectId,
      relation: 'belongs_to',
      weight: 1,
      privacy_tier: 'standard',
      status: 'active',
      created_by: 'ai_extracted',
      confidence: 0.92,
      valid_from: NOW,
      valid_to: null,
      created_at: NOW,
    },
    {
      id: '22222222-2222-4222-8222-222222222203',
      source_id: taskId,
      target_id: meetingId,
      relation: 'belongs_to',
      weight: 1,
      privacy_tier: 'standard',
      status: 'active',
      created_by: 'ai_extracted',
      confidence: 0.9,
      valid_from: NOW,
      valid_to: null,
      created_at: NOW,
    },
    {
      id: '22222222-2222-4222-8222-222222222204',
      source_id: taskId,
      target_id: projectId,
      relation: 'relates_to',
      weight: 1,
      privacy_tier: 'standard',
      status: 'active',
      created_by: 'ai_extracted',
      confidence: 0.88,
      valid_from: NOW,
      valid_to: null,
      created_at: NOW,
    },
    {
      id: '22222222-2222-4222-8222-222222222205',
      source_id: ideaId,
      target_id: projectId,
      relation: 'inspired_by',
      weight: 0.85,
      privacy_tier: 'standard',
      status: 'active',
      created_by: 'user',
      confidence: 1,
      valid_from: NOW,
      valid_to: null,
      created_at: NOW,
    },
    {
      id: '22222222-2222-4222-8222-222222222206',
      source_id: financeId,
      target_id: dayId,
      relation: 'occurred_on',
      weight: 1,
      privacy_tier: 'financial',
      status: 'active',
      created_by: 'user',
      confidence: 1,
      valid_from: NOW,
      valid_to: null,
      created_at: NOW,
    },
  ];

  return { nodes, edges, truncated: false };
}

export function filterMockGraph(
  graph: GraphResponse,
  query: string,
  types: readonly NodeType[],
): GraphResponse {
  const needle = query.trim().toLowerCase();
  const typeSet = types.length > 0 ? new Set(types) : null;
  if (needle === '' && typeSet === null) return graph;

  const matchedIds = new Set<string>();
  for (const node of graph.nodes) {
    const typeOk = typeSet === null || typeSet.has(node.type);
    const textOk =
      needle === '' ||
      node.title.toLowerCase().includes(needle) ||
      node.aliases.some((a) => a.toLowerCase().includes(needle)) ||
      (node.content_md ?? '').toLowerCase().includes(needle);
    if (typeOk && textOk) matchedIds.add(node.id);
  }

  const keptIds = new Set<string>(matchedIds);
  for (const edge of graph.edges) {
    if (matchedIds.has(edge.source_id)) keptIds.add(edge.target_id);
    if (matchedIds.has(edge.target_id)) keptIds.add(edge.source_id);
  }

  return {
    nodes: graph.nodes
      .filter((n) => keptIds.has(n.id))
      .map((n) => ({ ...n, matched: matchedIds.has(n.id) })),
    edges: graph.edges.filter((e) => keptIds.has(e.source_id) && keptIds.has(e.target_id)),
    truncated: false,
  };
}

export function applyMockSpeakerRename(
  graph: GraphResponse,
  meetingId: string,
  input: SpeakerRenameInput,
): { graph: GraphResponse; response: SpeakerRenameResponse } {
  const now = new Date().toISOString();
  const existingPerson = input.person_id
    ? graph.nodes.find((n) => n.id === input.person_id && n.type === 'person')
    : graph.nodes.find(
        (n) =>
          n.type === 'person' && n.title.toLowerCase() === (input.name ?? '').trim().toLowerCase(),
      );

  const personName = existingPerson?.title ?? (input.name ?? '').trim();
  const personId = existingPerson?.id ?? crypto.randomUUID();
  const created = !existingPerson;

  const escaped = input.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`\\b${escaped}\\b`, 'gi');
  let replacements = 0;

  const nextNodes = graph.nodes.map((node) => {
    if (node.id !== meetingId) return node;
    const nextContent = (node.content_md ?? '').replace(pattern, () => {
      replacements += 1;
      return personName;
    });
    const nextUnassigned = (node.unassigned_speakers ?? []).filter(
      (s) => s.toLowerCase() !== input.label.toLowerCase(),
    );
    return {
      ...node,
      content_md: nextContent,
      unassigned_speakers: nextUnassigned,
      updated_at: now,
    };
  });

  if (created) {
    nextNodes.push({
      id: personId,
      type: 'person',
      title: personName,
      aliases: [],
      content_md: `Created from ${input.label} reassignment in Preview Mode.`,
      privacy_tier: 'standard',
      status: 'active',
      created_by: 'user',
      confidence: 1,
      valid_from: now,
      valid_to: null,
      created_at: now,
      updated_at: now,
      matched: true,
    });
  }

  const hasEdge = graph.edges.some(
    (e) => e.source_id === meetingId && e.target_id === personId && e.relation === 'mentions',
  );
  const nextEdges = hasEdge
    ? graph.edges
    : [
        ...graph.edges,
        {
          id: crypto.randomUUID(),
          source_id: meetingId,
          target_id: personId,
          relation: 'mentions',
          weight: 1,
          privacy_tier: 'standard' as const,
          status: 'active' as const,
          created_by: 'user' as const,
          confidence: 1,
          valid_from: now,
          valid_to: null,
          created_at: now,
        },
      ];

  return {
    graph: { nodes: nextNodes, edges: nextEdges, truncated: false },
    response: {
      meeting_id: meetingId,
      label: input.label,
      person: { id: personId, name: personName, created },
      replacements,
      tasks_updated: [],
      aliases_added: [],
    },
  };
}

export function applyMockQuickCapture(
  graph: GraphResponse,
  input: QuickCaptureInput,
): { graph: GraphResponse; nodeId: string } {
  const now = new Date().toISOString();
  const nodeId = crypto.randomUUID();
  const firstLine = input.content.trim().split(/\r?\n/)[0] ?? 'Quick Capture';
  const title = firstLine.slice(0, 120);
  const tier = input.node_type === 'financial_entry' ? 'financial' : input.privacy_tier;

  const newNode: GraphNode = {
    id: nodeId,
    type: input.node_type,
    title,
    aliases: [],
    content_md: input.content.trim(),
    privacy_tier: tier,
    status: 'active',
    created_by: 'user',
    confidence: 1,
    valid_from: now,
    valid_to: null,
    created_at: now,
    updated_at: now,
    matched: true,
  };

  const dayNode = graph.nodes.find((n) => n.type === 'day_node');
  const nextEdges = dayNode
    ? [
        ...graph.edges,
        {
          id: crypto.randomUUID(),
          source_id: nodeId,
          target_id: dayNode.id,
          relation: 'occurred_on',
          weight: 1,
          privacy_tier: tier,
          status: 'active' as const,
          created_by: 'user' as const,
          confidence: 1,
          valid_from: now,
          valid_to: null,
          created_at: now,
        },
      ]
    : graph.edges;

  return {
    graph: { nodes: [newNode, ...graph.nodes], edges: nextEdges, truncated: false },
    nodeId,
  };
}
