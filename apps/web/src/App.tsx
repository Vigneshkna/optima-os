import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DesktopWorkspace, type WorkspaceSection } from './components/DesktopWorkspace.tsx';
import { MobileWorkspace, type MobileTab } from './components/MobileWorkspace.tsx';
import { QuickCaptureDrawer } from './components/QuickCaptureDrawer.tsx';
import { SettingsDrawer } from './components/SettingsDrawer.tsx';
import { SpeakerRenameModal } from './components/SpeakerRenameModal.tsx';
import { describeApiError, OptimaApiClient, OptimaApiError } from './lib/api.ts';
import {
  applyMockQuickCapture,
  applyMockSpeakerRename,
  createInitialMockGraph,
  filterMockGraph,
} from './lib/mock-data.ts';
import {
  clearBearerToken,
  isPreviewModeEnabled,
  loadSettings,
  MISSING_TOKEN_MESSAGE,
  saveSettings,
} from './lib/settings.ts';
import { useDebouncedValue } from './lib/use-debounced-value.ts';
import { useMediaQuery } from './lib/use-media-query.ts';
import {
  type AppSettings,
  type DashboardResponse,
  type GraphNode,
  type GraphResponse,
  type NodeType,
  type QuickCaptureInput,
  type QuickCaptureResponse,
  type SpeakerRenameInput,
} from './types.ts';

const EMPTY_GRAPH: GraphResponse = { nodes: [], edges: [], truncated: false };
const SEARCH_DEBOUNCE_MS = 250;

export interface AppProps {
  initialViewMode?: 'graph' | 'list';
  initialViewport?: 'desktop' | 'mobile';
}

export function App({ initialViewMode = 'graph', initialViewport }: AppProps) {
  const mediaIsDesktop = useMediaQuery('(min-width: 1024px)', true);
  const isDesktop = initialViewport ? initialViewport === 'desktop' : mediaIsDesktop;

  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [desktopSection, setDesktopSection] = useState<WorkspaceSection>('graph');
  const [mobileTab, setMobileTab] = useState<MobileTab>('hub');
  const [selectedDayIndex, setSelectedDayIndex] = useState<number>(
    () => (new Date().getDay() + 6) % 7,
  );
  const [viewMode, setViewMode] = useState<'graph' | 'list'>(initialViewMode);
  const [searchQuery, setSearchQuery] = useState('');
  const liveSearchQuery = useDebouncedValue(searchQuery.trim(), SEARCH_DEBOUNCE_MS);
  const [selectedTypes, setSelectedTypes] = useState<NodeType[]>([]);
  const [mockGraph, setMockGraph] = useState<GraphResponse>(() => createInitialMockGraph());
  const [liveGraph, setLiveGraph] = useState<GraphResponse>(EMPTY_GRAPH);
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [speakerRenameTarget, setSpeakerRenameTarget] = useState<{
    meeting: GraphNode;
    label: string;
  } | null>(null);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [rewardPulse, setRewardPulse] = useState(false);

  const isPreviewMode = isPreviewModeEnabled(settings);
  const needsToken = !isPreviewMode && settings.bearerToken.trim() === '';
  useEffect(() => {
    if (needsToken) setSettingsOpen(true);
  }, [needsToken]);
  const apiClient = useMemo(() => new OptimaApiClient(settings), [settings]);
  const activeClientRef = useRef(apiClient);
  useEffect(() => {
    activeClientRef.current = apiClient;
  }, [apiClient]);
  // Only the most recently started graph request may write state (search/filter/refresh races).
  const graphRequestSeqRef = useRef(0);

  const triggerRewardPulse = useCallback(() => {
    setRewardPulse(true);
    window.setTimeout(() => {
      setRewardPulse(false);
    }, 320);
  }, []);

  // Drops previously decrypted private nodes so they never outlive the token that fetched them.
  const purgeLiveGraph = useCallback(() => {
    setLiveGraph(EMPTY_GRAPH);
    setDashboard(null);
    setSelectedNodeId(null);
    setSpeakerRenameTarget(null);
  }, []);

  const fetchLiveGraph = useCallback(
    async (signal?: AbortSignal) => {
      if (isPreviewMode || needsToken) return;
      const seq = ++graphRequestSeqRef.current;
      const isCurrent = () =>
        seq === graphRequestSeqRef.current && activeClientRef.current === apiClient;
      setLoading(true);
      setFetchError(null);
      try {
        const data = await apiClient.getGraph({
          ...(liveSearchQuery !== '' ? { q: liveSearchQuery } : {}),
          ...(selectedTypes.length > 0 ? { types: selectedTypes } : {}),
          ...(signal ? { signal } : {}),
        });
        if (!isCurrent()) return;
        setLiveGraph(data);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (!isCurrent()) return;
        if (err instanceof OptimaApiError && (err.status === 401 || err.status === 403)) {
          purgeLiveGraph();
        }
        setFetchError(describeApiError(err, 'Failed to load knowledge graph.'));
      } finally {
        if (isCurrent()) setLoading(false);
      }
    },
    [apiClient, isPreviewMode, needsToken, liveSearchQuery, purgeLiveGraph, selectedTypes],
  );

  useEffect(() => {
    if (isPreviewMode || needsToken) return;
    const controller = new AbortController();
    void fetchLiveGraph(controller.signal);
    return () => {
      controller.abort();
    };
  }, [fetchLiveGraph, isPreviewMode, needsToken]);

  useEffect(() => {
    if (isPreviewMode || needsToken) return;
    const controller = new AbortController();
    apiClient
      .getDashboard(controller.signal)
      .then((data) => {
        if (activeClientRef.current === apiClient) setDashboard(data);
      })
      .catch(() => {
        // Optional KPI enrichment; graph view works even if token lacks dashboard scope.
      });
    return () => {
      controller.abort();
    };
  }, [apiClient, isPreviewMode, needsToken]);

  const activeGraph = useMemo(() => {
    if (isPreviewMode) return filterMockGraph(mockGraph, searchQuery, selectedTypes);
    return liveGraph;
  }, [isPreviewMode, liveGraph, mockGraph, searchQuery, selectedTypes]);

  const selectedNode = useMemo(
    () => activeGraph.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [activeGraph.nodes, selectedNodeId],
  );

  const peopleNodes = useMemo(
    () => activeGraph.nodes.filter((n) => n.type === 'person'),
    [activeGraph.nodes],
  );

  const toggleTypeFilter = (type: NodeType) => {
    setSelectedTypes((prev) =>
      prev.includes(type) ? prev.filter((item) => item !== type) : [...prev, type],
    );
  };

  const handleSpeakerRename = async (meetingId: string, input: SpeakerRenameInput) => {
    if (isPreviewMode) {
      setMockGraph((prev) => applyMockSpeakerRename(prev, meetingId, input).graph);
      triggerRewardPulse();
      return;
    }
    try {
      await apiClient.renameSpeaker(meetingId, input);
    } catch (err) {
      throw new Error(describeApiError(err, 'Could not rename speaker.'), { cause: err });
    }
    await fetchLiveGraph();
    triggerRewardPulse();
  };

  const handleQuickCapture = async (input: QuickCaptureInput) => {
    if (isPreviewMode) {
      setMockGraph((prev) => applyMockQuickCapture(prev, input).graph);
      triggerRewardPulse();
      return { actionsCount: input.node_type === 'task' ? 1 : 0 };
    }
    let result: QuickCaptureResponse;
    try {
      result = await apiClient.quickCapture(input);
    } catch (err) {
      throw new Error(describeApiError(err, 'Capture failed.'), { cause: err });
    }
    await fetchLiveGraph();
    triggerRewardPulse();
    return {
      verified_sha256: result.verified_sha256,
      actionsCount: result.actions.length,
    };
  };

  return (
    <div className="relative min-h-dvh bg-nb-paper text-nb-black">
      {isDesktop ? (
        <DesktopWorkspace
          section={desktopSection}
          onSectionChange={setDesktopSection}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          selectedTypes={selectedTypes}
          onToggleType={toggleTypeFilter}
          onClearTypes={() => {
            setSelectedTypes([]);
          }}
          nodes={activeGraph.nodes}
          edges={activeGraph.edges}
          dashboard={dashboard}
          selectedNode={selectedNode}
          onSelectNode={setSelectedNodeId}
          onRequestSpeakerRename={(meeting, label) => {
            setSpeakerRenameTarget({ meeting, label });
          }}
          onOpenCapture={() => {
            setCaptureOpen(true);
          }}
          onOpenSettings={() => {
            setSettingsOpen(true);
          }}
          isPreviewMode={isPreviewMode}
          loading={loading}
          fetchError={needsToken ? MISSING_TOKEN_MESSAGE : fetchError}
          onRetryFetch={() => {
            void fetchLiveGraph();
          }}
          rewardPulse={rewardPulse}
        />
      ) : (
        <MobileWorkspace
          tab={mobileTab}
          onTabChange={setMobileTab}
          selectedDayIndex={selectedDayIndex}
          onSelectDay={setSelectedDayIndex}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          selectedTypes={selectedTypes}
          onToggleType={toggleTypeFilter}
          onSetTypes={setSelectedTypes}
          nodes={activeGraph.nodes}
          edges={activeGraph.edges}
          dashboard={dashboard}
          selectedNode={selectedNode}
          onSelectNode={setSelectedNodeId}
          onRequestSpeakerRename={(meeting, label) => {
            setSpeakerRenameTarget({ meeting, label });
          }}
          onOpenCapture={() => {
            setCaptureOpen(true);
          }}
          onOpenSettings={() => {
            setSettingsOpen(true);
          }}
          isPreviewMode={isPreviewMode}
          fetchError={needsToken ? MISSING_TOKEN_MESSAGE : fetchError}
          onRetryFetch={() => {
            void fetchLiveGraph();
          }}
          rewardPulse={rewardPulse}
        />
      )}

      <SpeakerRenameModal
        meeting={speakerRenameTarget?.meeting ?? null}
        speakerLabel={speakerRenameTarget?.label ?? null}
        people={peopleNodes}
        onClose={() => {
          setSpeakerRenameTarget(null);
        }}
        onSubmit={handleSpeakerRename}
      />

      <QuickCaptureDrawer
        open={captureOpen}
        isPreviewMode={isPreviewMode}
        onClose={() => {
          setCaptureOpen(false);
        }}
        onSubmit={handleQuickCapture}
      />

      <SettingsDrawer
        key={`${settings.apiBaseUrl}:${settings.bearerToken}:${settings.previewMode}`}
        open={settingsOpen}
        settings={settings}
        onClose={() => {
          setSettingsOpen(false);
        }}
        onSave={(next) => {
          const saved = saveSettings(next);
          if (
            saved.apiBaseUrl !== settings.apiBaseUrl ||
            saved.bearerToken !== settings.bearerToken ||
            saved.previewMode !== settings.previewMode
          ) {
            purgeLiveGraph();
          }
          setSettings(saved);
        }}
        onClearToken={() => {
          purgeLiveGraph();
          setSettings((prev) => clearBearerToken(prev));
        }}
      />
    </div>
  );
}
