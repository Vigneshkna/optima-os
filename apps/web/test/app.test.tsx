import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.tsx';
import { DayStrip } from '../src/components/DayStrip.tsx';
import { SafeMarkdown } from '../src/components/SafeMarkdown.tsx';
import { computeFlowLayout } from '../src/lib/flowLayout.ts';
import { createInitialMockGraph } from '../src/lib/mock-data.ts';
import { SETTINGS_STORAGE_KEY } from '../src/lib/settings.ts';
import type { GraphNode } from '../src/types.ts';

const MOCK_API_GRAPH = {
  nodes: [
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      type: 'meeting',
      title: 'Q1 Roadmap Review',
      aliases: [],
      content_md: 'Speaker 1 proposed shipping PWA. Speaker 2 confirmed ARM64 tests.',
      unassigned_speakers: ['Speaker 1', 'Speaker 2'],
      privacy_tier: 'standard',
      status: 'active',
      created_by: 'ai_extracted',
      confidence: 0.92,
      valid_from: '2026-12-18T10:00:00.000Z',
      valid_to: null,
      created_at: '2026-12-18T10:00:00.000Z',
      updated_at: '2026-12-18T10:00:00.000Z',
      matched: true,
    },
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
      type: 'person',
      title: 'Maya Lin',
      aliases: ['Maya'],
      content_md: null,
      privacy_tier: 'standard',
      status: 'active',
      created_by: 'user',
      confidence: 1,
      valid_from: '2026-12-18T10:00:00.000Z',
      valid_to: null,
      created_at: '2026-12-18T10:00:00.000Z',
      updated_at: '2026-12-18T10:00:00.000Z',
      matched: true,
    },
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
      type: 'financial_entry',
      title: 'Encrypted Financial Record',
      aliases: [],
      content_md: null,
      locked: true,
      privacy_tier: 'financial',
      status: 'active',
      created_by: 'user',
      confidence: 1,
      valid_from: '2026-12-18T10:00:00.000Z',
      valid_to: null,
      created_at: '2026-12-18T10:00:00.000Z',
      updated_at: '2026-12-18T10:00:00.000Z',
      matched: true,
    },
  ],
  edges: [
    {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
      source_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      target_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
      relation: 'mentions',
      weight: 1,
      privacy_tier: 'standard',
      status: 'active',
      created_by: 'ai_extracted',
      confidence: 0.9,
      valid_from: '2026-12-18T10:00:00.000Z',
      valid_to: null,
      created_at: '2026-12-18T10:00:00.000Z',
    },
  ],
  truncated: false,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('computeFlowLayout', () => {
  it('assigns deterministic non-overlapping positions grouped by node_type', () => {
    const graph = createInitialMockGraph();
    const first = computeFlowLayout(graph.nodes);
    const second = computeFlowLayout(graph.nodes);

    expect(first.size).toBe(graph.nodes.length);
    const coords = new Set<string>();
    for (const node of graph.nodes) {
      const posA = first.get(node.id);
      const posB = second.get(node.id);
      expect(posA).toBeDefined();
      expect(posA).toEqual(posB);
      expect(posA?.x).toBeGreaterThan(0);
      expect(posA?.y).toBeGreaterThan(0);
      coords.add(`${posA?.x}:${posA?.y}`);
    }
    expect(coords.size).toBe(graph.nodes.length);

    // day_node lane appears left of meeting lane, which appears left of financial_entry lane.
    const dayNode = graph.nodes.find((n) => n.type === 'day_node');
    const meetingNode = graph.nodes.find((n) => n.type === 'meeting');
    const financeNode = graph.nodes.find((n) => n.type === 'financial_entry');
    expect(dayNode && meetingNode && financeNode).toBeTruthy();
    if (dayNode && meetingNode && financeNode) {
      expect(first.get(dayNode.id)?.x).toBeLessThan(first.get(meetingNode.id)?.x ?? 0);
      expect(first.get(meetingNode.id)?.x).toBeLessThan(first.get(financeNode.id)?.x ?? 0);
    }
  });
});

describe('Optima OS Web PWA', () => {
  it('keeps production live without a token, prompts Settings, and connects after saving', async () => {
    vi.stubEnv('PROD', true);
    vi.stubEnv('VITE_API_BASE_URL', 'https://optimaos.duckdns.org');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() =>
        Promise.resolve(jsonResponse({ nodes: [], edges: [], truncated: false })),
      );
    const user = userEvent.setup();
    render(<App initialViewport="desktop" />);

    expect(screen.getByText('Live API')).toBeInTheDocument();
    expect(screen.queryByText('Architecture & PWA Sync')).not.toBeInTheDocument();
    const drawer = screen.getByTestId('settings-drawer');
    expect(within(drawer).getByLabelText('API Base URL')).toHaveValue(
      'https://optimaos.duckdns.org',
    );
    expect(within(drawer).getByLabelText('Scoped Bearer Token')).toHaveFocus();
    expect(within(drawer).getByRole('status')).toHaveTextContent('Enter your API token');
    expect(fetchSpy).not.toHaveBeenCalled();

    await user.type(within(drawer).getByLabelText('Scoped Bearer Token'), 'test-token');
    await user.click(within(drawer).getByRole('button', { name: 'Save Settings' }));
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://optimaos.duckdns.org/api/graph',
        expect.objectContaining({
          headers: expect.objectContaining({ Authorization: 'Bearer test-token' }) as unknown,
        }),
      );
    });
    expect(screen.queryByTestId('settings-drawer')).not.toBeInTheDocument();
    expect(screen.getByText('Live API')).toBeInTheDocument();
    expect(screen.queryByText('Architecture & PWA Sync')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Settings' }));
    await user.click(screen.getByRole('button', { name: 'Clear Token' }));
    expect(screen.getByText('Live API')).toBeInTheDocument();
    expect(screen.queryByText('Architecture & PWA Sync')).not.toBeInTheDocument();
    expect(within(screen.getByTestId('settings-drawer')).getByRole('status')).toHaveTextContent(
      'Enter your API token',
    );
  });

  it('allows production Preview Mode only by explicit choice and persists that choice', async () => {
    vi.stubEnv('PROD', true);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const user = userEvent.setup();
    const view = render(<App initialViewport="desktop" />);
    await user.click(screen.getByLabelText(/Use Preview Mode/));
    await user.click(screen.getByRole('button', { name: 'Save Settings' }));
    expect(screen.getByText('Preview Mode')).toBeInTheDocument();
    expect(screen.getByText('Architecture & PWA Sync')).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();

    view.unmount();
    render(<App initialViewport="desktop" />);
    expect(screen.getByText('Preview Mode')).toBeInTheDocument();
    expect(screen.queryByTestId('settings-drawer')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    await user.click(screen.getByLabelText(/Use Preview Mode/));
    await user.click(screen.getByRole('button', { name: 'Save Settings' }));
    expect(screen.getByText('Live API')).toBeInTheDocument();
    expect(screen.queryByText('Architecture & PWA Sync')).not.toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([401, 500])(
    'does not replace production API failures (%s) with mock data',
    async (status) => {
      vi.stubEnv('PROD', true);
      localStorage.setItem(
        SETTINGS_STORAGE_KEY,
        JSON.stringify({ apiBaseUrl: 'https://api.optima.test', bearerToken: 'test-token' }),
      );
      vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
        Promise.resolve(jsonResponse({ error: 'unavailable' }, status)),
      );
      render(<App initialViewport="desktop" />);
      await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
      expect(screen.getByText('Live API')).toBeInTheDocument();
      expect(screen.queryByText('Architecture & PWA Sync')).not.toBeInTheDocument();
    },
  );

  it('renders Preview Mode cleanly with @xyflow/react nodes and Reset Layout when no API token is configured', () => {
    render(<App />);
    expect(screen.getByText('Preview Mode')).toBeInTheDocument();
    expect(screen.getByTestId('node-graph-canvas')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reset graph layout' })).toBeInTheDocument();
    expect(screen.getByText('Architecture & PWA Sync')).toBeInTheDocument();
    expect(screen.getByLabelText(/Encrypted financial record out of scope/i)).toBeInTheDocument();
  });

  it('loads /api/graph into @xyflow/react, toggles Accessible List View, and displays locked tier provenance', async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ apiBaseUrl: 'https://api.optima.test', bearerToken: 'live-token' }),
    );
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse(MOCK_API_GRAPH));

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('Q1 Roadmap Review')).toBeInTheDocument();
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://api.optima.test/api/graph',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer live-token' }) as unknown,
      }),
    );

    // Custom flow node rendered inside @xyflow/react
    expect(
      screen.getByTestId('flow-node-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'),
    ).toBeInTheDocument();

    // Toggle to Accessible List View
    await user.click(screen.getByRole('button', { name: 'List' }));
    expect(screen.getByTestId('accessible-list-view')).toBeInTheDocument();

    // Inspect locked encrypted financial node
    await user.click(screen.getByRole('button', { name: /Encrypted Financial Record/i }));
    const drawer = screen.getByTestId('node-detail-drawer');
    expect(within(drawer).getByText(/LOCKED ENCRYPTED TIER/i)).toBeInTheDocument();
    expect(within(drawer).getByText('tier:financial')).toBeInTheDocument();
  });

  it('executes 1-tap speaker rename via PATCH /api/nodes/:id/speaker and refreshes graph', async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ apiBaseUrl: 'https://api.optima.test', bearerToken: 'live-token' }),
    );

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/graph')) {
        return Promise.resolve(jsonResponse(MOCK_API_GRAPH));
      }
      if (url.includes('/speaker') && init?.method === 'PATCH') {
        return Promise.resolve(
          jsonResponse({
            meeting_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
            label: 'Speaker 1',
            person: {
              id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
              name: 'Maya Lin',
              created: false,
            },
            replacements: 1,
            tasks_updated: [],
            aliases_added: [],
          }),
        );
      }
      return Promise.resolve(jsonResponse({ error: 'unexpected' }, 404));
    });

    render(<App />);
    await waitFor(() => {
      expect(screen.getByText('Q1 Roadmap Review')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Q1 Roadmap Review'));
    const drawer = screen.getByTestId('node-detail-drawer');
    expect(within(drawer).getByText('ai_extracted')).toBeInTheDocument();
    expect(within(drawer).getByText('92%')).toBeInTheDocument();

    await user.click(within(drawer).getByRole('button', { name: 'Rename Speaker 1' }));
    const modal = screen.getByTestId('speaker-rename-modal');
    await user.selectOptions(
      within(modal).getByLabelText(/Bind to existing person/i),
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
    );
    await user.click(within(modal).getByRole('button', { name: 'Bind Speaker 1' }));

    await waitFor(() => {
      const patchCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          typeof url === 'string' &&
          url.endsWith('/api/nodes/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1/speaker') &&
          init?.method === 'PATCH',
      );
      expect(patchCall).toBeDefined();
      const rawBody = typeof patchCall?.[1]?.body === 'string' ? patchCall[1].body : '';
      expect(JSON.parse(rawBody)).toEqual({
        label: 'Speaker 1',
        person_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
      });
    });

    // Graph was fetched initially and refreshed after rename
    const graphCalls = fetchSpy.mock.calls.filter(
      ([url]) => typeof url === 'string' && url.endsWith('/api/graph'),
    );
    expect(graphCalls.length).toBeGreaterThanOrEqual(2);
  });

  it('auto-defaults privacy tiers in Quick Capture and posts JSON to /api/ingest', async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ apiBaseUrl: 'https://api.optima.test', bearerToken: 'live-token' }),
    );

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/graph')) return Promise.resolve(jsonResponse(MOCK_API_GRAPH));
      if (url.endsWith('/api/ingest') && init?.method === 'POST') {
        return Promise.resolve(
          jsonResponse(
            {
              verified_sha256: 'a'.repeat(64),
              node_id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
              status: 'created',
              node_type: 'financial_entry',
              privacy_tier: 'financial',
              actions: [],
            },
            201,
          ),
        );
      }
      return Promise.resolve(jsonResponse({ error: 'unexpected' }, 404));
    });

    render(<App />);
    await waitFor(() => {
      expect(screen.getByText('Q1 Roadmap Review')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: '+ Capture' }));
    const drawer = screen.getByTestId('quick-capture-drawer');
    const tierSelect = within(drawer).getByLabelText<HTMLSelectElement>('Privacy Tier');

    // Default idea -> standard
    expect(tierSelect.value).toBe('standard');

    // Switching to thought -> personal_private
    await user.click(within(drawer).getByRole('button', { name: 'Thought' }));
    expect(tierSelect.value).toBe('personal_private');

    // Switching to financial_entry -> financial (locked)
    await user.click(within(drawer).getByRole('button', { name: 'Finance' }));
    expect(tierSelect.value).toBe('financial');
    expect(tierSelect.disabled).toBe(true);

    await user.type(
      within(drawer).getByLabelText(/Note \/ Entry/i),
      'Rent transfer 1200 due 2026-12-30',
    );
    await user.click(within(drawer).getByRole('button', { name: 'Capture Node' }));

    await waitFor(() => {
      const ingestCall = fetchSpy.mock.calls.find(
        ([url, init]) =>
          typeof url === 'string' && url.endsWith('/api/ingest') && init?.method === 'POST',
      );
      expect(ingestCall).toBeDefined();
      const rawBody = typeof ingestCall?.[1]?.body === 'string' ? ingestCall[1].body : '';
      expect(JSON.parse(rawBody)).toEqual({
        content: 'Rent transfer 1200 due 2026-12-30',
        node_type: 'financial_entry',
        privacy_tier: 'financial',
        source_device: 'optima-web-pwa',
      });
    });
  });

  it('purges decrypted live nodes and the open drawer when /api/graph answers 401/403', async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ apiBaseUrl: 'https://api.optima.test', bearerToken: 'live-token' }),
    );
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      return Promise.resolve(
        url.includes('q=')
          ? jsonResponse({ error: 'forbidden' }, 403)
          : jsonResponse(MOCK_API_GRAPH),
      );
    });

    render(<App />);
    fireEvent.click(await screen.findByText('Q1 Roadmap Review'));
    expect(screen.getByTestId('node-detail-drawer')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Search knowledge graph'), 'x');
    expect(await screen.findByRole('alert')).toHaveTextContent('forbidden');
    expect(screen.queryByText('Q1 Roadmap Review')).not.toBeInTheDocument();
    expect(screen.queryByTestId('node-detail-drawer')).not.toBeInTheDocument();
  });

  it('purges previous-token nodes immediately when the Bearer token is replaced', async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ apiBaseUrl: 'https://api.optima.test', bearerToken: 'live-token' }),
    );
    vi.spyOn(globalThis, 'fetch').mockImplementation((_input, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      return headers.Authorization === 'Bearer live-token'
        ? Promise.resolve(jsonResponse(MOCK_API_GRAPH))
        : new Promise<Response>(() => undefined);
    });

    render(<App />);
    expect(await screen.findByText('Q1 Roadmap Review')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Settings' }));
    const tokenInput = screen.getByLabelText('Scoped Bearer Token');
    await user.clear(tokenInput);
    await user.type(tokenInput, 'other-token');
    await user.click(screen.getByRole('button', { name: 'Save Settings' }));

    expect(screen.queryByText('Q1 Roadmap Review')).not.toBeInTheDocument();
  });

  it('rejects javascript: and non-loopback http: API URLs in Settings without sending requests', async () => {
    const user = userEvent.setup();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Settings' }));
    const drawer = screen.getByTestId('settings-drawer');
    const urlInput = within(drawer).getByLabelText('API Base URL');
    await user.type(within(drawer).getByLabelText('Scoped Bearer Token'), 'secret-token');

    for (const bad of ['javascript:alert(1)', 'http://api.optima.test']) {
      await user.clear(urlInput);
      await user.type(urlInput, bad);
      await user.click(within(drawer).getByRole('button', { name: 'Test Connection' }));
      expect(within(drawer).getByRole('alert')).toHaveTextContent(/must be https:\/\//);
      await user.click(within(drawer).getByRole('button', { name: 'Save Settings' }));
      expect(screen.getByTestId('settings-drawer')).toBeInTheDocument();
    }

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(localStorage.getItem(SETTINGS_STORAGE_KEY)).toBeNull();
  });

  it('renders Mobile PWA layout with 7-day strip, 4-card hub, Pulse/JOURNAL, and 5-slot dock', async () => {
    const user = userEvent.setup();
    render(<App initialViewport="mobile" />);

    expect(screen.getByTestId('mobile-workspace')).toBeInTheDocument();
    expect(screen.getByTestId('day-strip')).toBeInTheDocument();
    expect(screen.getByTestId('mobile-home-hub')).toBeInTheDocument();
    expect(screen.getByTestId('mobile-bottom-dock')).toBeInTheDocument();

    for (const day of ['MO', 'TU', 'WD', 'TH', 'FR', 'ST', 'SN']) {
      expect(within(screen.getByTestId('day-strip')).getByText(day)).toBeInTheDocument();
    }

    // Switch to Pulse / JOURNAL via bottom dock
    await user.click(
      within(screen.getByTestId('mobile-bottom-dock')).getByRole('button', { name: 'Pulse' }),
    );
    expect(screen.getByTestId('pulse-journal-view')).toBeInTheDocument();
    expect(screen.getByText('JOURNAL')).toBeInTheDocument();

    // Switch to Graph via bottom dock
    await user.click(
      within(screen.getByTestId('mobile-bottom-dock')).getByRole('button', { name: 'Graph' }),
    );
    expect(screen.getByTestId('node-graph-canvas')).toBeInTheDocument();
  });

  it('debounces live search and ignores a stale /api/graph response that resolves late', async () => {
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ apiBaseUrl: 'https://api.optima.test', bearerToken: 'live-token' }),
    );
    const person = MOCK_API_GRAPH.nodes[1];
    const graphWith = (title: string) => ({
      nodes: [{ ...person, id: `${title}-id`, title }],
      edges: [],
      truncated: false,
    });
    let releaseStale: (res: Response) => void = () => undefined;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('q=old')) {
        // Ignores the abort signal on purpose: the late body must still be discarded.
        return new Promise<Response>((resolve) => {
          releaseStale = resolve;
        });
      }
      if (url.includes('q=new')) return Promise.resolve(jsonResponse(graphWith('Fresh Result')));
      return Promise.resolve(jsonResponse(MOCK_API_GRAPH));
    });

    render(<App />);
    expect(await screen.findByText('Q1 Roadmap Review')).toBeInTheDocument();
    const search = screen.getByLabelText('Search knowledge graph');
    const searchCalls = () =>
      fetchSpy.mock.calls.filter(([url]) => typeof url === 'string' && url.includes('q=')).length;

    for (const value of ['o', 'ol', 'old']) fireEvent.change(search, { target: { value } });
    await waitFor(() => {
      expect(searchCalls()).toBe(1);
    });

    fireEvent.change(search, { target: { value: 'new' } });
    expect(await screen.findByText('Fresh Result')).toBeInTheDocument();

    releaseStale(jsonResponse(graphWith('Stale Result')));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.queryByText('Stale Result')).not.toBeInTheDocument();
    expect(screen.getByText('Fresh Result')).toBeInTheDocument();
    expect(searchCalls()).toBe(2);
  });

  it.each([
    [
      'a malformed graph body',
      () => Promise.resolve(jsonResponse({ nodes: 'nope' })),
      'Unexpected response from the Optima API.',
    ],
    [
      'the API being unreachable',
      () => Promise.reject(new TypeError('Failed to fetch')),
      'Optima API unreachable',
    ],
  ])('shows a clean, detail-free error for %s', async (_case, respond, message) => {
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ apiBaseUrl: 'https://api.optima.test', bearerToken: 'live-token' }),
    );
    vi.spyOn(globalThis, 'fetch').mockImplementation(respond);

    render(<App />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(message);
    expect(alert.textContent).not.toMatch(/invalid_type|Invalid input|Failed to fetch/);
  });

  it('traps focus in Quick Capture, closes on Escape, and restores focus to the opener', async () => {
    const user = userEvent.setup();
    render(<App initialViewport="desktop" />);

    const opener = screen.getByRole('button', { name: '+ Capture' });
    await user.click(opener);
    const drawer = screen.getByTestId('quick-capture-drawer');
    expect(within(drawer).getByLabelText('Note / Entry')).toHaveFocus();

    for (let i = 0; i < 15; i += 1) {
      await user.tab();
      expect(drawer.contains(document.activeElement)).toBe(true);
    }

    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('quick-capture-drawer')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('labels in-scope encrypted nodes SEALED and out-of-scope nodes LOCKED in the List View', async () => {
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ apiBaseUrl: 'https://api.optima.test', bearerToken: 'live-token' }),
    );
    const privateThought = {
      ...MOCK_API_GRAPH.nodes[1],
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
      type: 'thought',
      title: 'Decrypted Private Thought',
      privacy_tier: 'personal_private',
    };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({ ...MOCK_API_GRAPH, nodes: [...MOCK_API_GRAPH.nodes, privateThought] }),
    );

    render(<App initialViewMode="list" />);
    const list = await screen.findByTestId('accessible-list-view');
    const row = (title: string) => within(list).getByRole('button', { name: new RegExp(title) });
    expect(await screen.findByText('Decrypted Private Thought')).toBeInTheDocument();
    expect(row('Decrypted Private Thought')).toHaveTextContent('SEALED · Personal Private');
    expect(row('Encrypted Financial Record')).toHaveTextContent('LOCKED · Financial');
    expect(row('Maya Lin')).not.toHaveTextContent(/LOCKED|SEALED/);
  });

  it('ensures every icon-only or symbol-only button provides an accessible aria-label', () => {
    const desktop = render(<App initialViewport="desktop" />);
    for (const btn of desktop.container.querySelectorAll('button')) {
      const text = (btn.textContent || '').trim();
      const hasAriaLabel = btn.hasAttribute('aria-label') || btn.hasAttribute('aria-labelledby');
      if (text.length <= 2) {
        expect(hasAriaLabel, `Button "${text}" must have aria-label`).toBe(true);
      }
    }
    desktop.unmount();

    const mobile = render(<App initialViewport="mobile" />);
    for (const btn of mobile.container.querySelectorAll('button')) {
      const text = (btn.textContent || '').trim();
      const hasAriaLabel = btn.hasAttribute('aria-label') || btn.hasAttribute('aria-labelledby');
      if (text.length <= 2) {
        expect(hasAriaLabel, `Button "${text}" must have aria-label`).toBe(true);
      }
    }
    mobile.unmount();
  });

  it('renders Markdown safely without executing raw HTML or script tags', () => {
    const malicious = [
      '### Summary',
      '- **Speaker 1** noted [[Optima OS]] and `POST /api/ingest`',
      '<script>window.__xss=1</script><img src="x" onerror="alert(1)" />',
    ].join('\n');

    const { container } = render(<SafeMarkdown content={malicious} />);
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('Summary')).toBeInTheDocument();
    expect(screen.getByText('Optima OS')).toBeInTheDocument();
    expect(
      screen.getByText('<script>window.__xss=1</script><img src="x" onerror="alert(1)" />'),
    ).toBeInTheDocument();
  });

  it('places DayStrip activity dots on the local calendar day, not the UTC day', () => {
    const originalTz = process.env.TZ;
    process.env.TZ = 'Asia/Kolkata';
    vi.useFakeTimers({ toFake: ['Date'] });
    // Friday 2026-12-18 00:30 IST is still Thursday 2026-12-17 in UTC.
    vi.setSystemTime(new Date('2026-12-17T19:00:00.000Z'));
    try {
      // 15:30 IST on Thursday 2026-12-17.
      const capturedThursday: GraphNode = {
        id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
        type: 'idea',
        title: 'Thursday idea',
        aliases: [],
        privacy_tier: 'standard',
        status: 'active',
        created_by: 'user',
        confidence: 1,
        valid_from: '2026-12-17T10:00:00.000Z',
        valid_to: null,
        created_at: '2026-12-17T10:00:00.000Z',
        updated_at: '2026-12-17T10:00:00.000Z',
        matched: true,
      };
      render(<DayStrip nodes={[capturedThursday]} selectedDayIndex={0} onSelectDay={vi.fn()} />);
      const dotClass = (label: string) =>
        screen
          .getByRole('tab', { name: new RegExp(`^${label}`) })
          .querySelector('span[aria-hidden="true"]')?.className ?? '';

      expect(screen.getByRole('tab', { name: /^FR/ })).toHaveTextContent('18');
      expect(dotClass('TH')).toContain('bg-nb-blue');
      expect(dotClass('FR')).not.toContain('bg-nb-blue');
    } finally {
      vi.useRealTimers();
      if (originalTz === undefined) delete process.env.TZ;
      else process.env.TZ = originalTz;
    }
  });
});
