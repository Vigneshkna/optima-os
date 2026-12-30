import { NODE_TYPE_META } from '../lib/node-meta.ts';
import type { DashboardResponse, GraphEdge, GraphNode, NodeType } from '../types.ts';
import { AccessibleListView } from './AccessibleListView.tsx';
import { DayStrip } from './DayStrip.tsx';
import { HomeHubView } from './HomeHubView.tsx';
import { NodeDetailDrawer } from './NodeDetailDrawer.tsx';
import { NodeGraphCanvas } from './NodeGraphCanvas.tsx';
import { OptimaMark } from './OptimaMark.tsx';
import { PulseJournalView } from './PulseJournalView.tsx';
import { VaultOverview } from './VaultOverview.tsx';

export type MobileTab = 'hub' | 'pulse' | 'graph' | 'vault';

const FILTER_NODE_TYPES: readonly NodeType[] = [
  'meeting',
  'task',
  'idea',
  'project',
  'person',
  'financial_entry',
  'thought',
];

export interface MobileWorkspaceProps {
  tab: MobileTab;
  onTabChange: (tab: MobileTab) => void;
  selectedDayIndex: number;
  onSelectDay: (idx: number) => void;
  viewMode: 'graph' | 'list';
  onViewModeChange: (mode: 'graph' | 'list') => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  selectedTypes: readonly NodeType[];
  onToggleType: (type: NodeType) => void;
  onSetTypes: (types: NodeType[]) => void;
  nodes: readonly GraphNode[];
  edges: readonly GraphEdge[];
  dashboard: DashboardResponse | null;
  selectedNode: GraphNode | null;
  onSelectNode: (id: string | null) => void;
  onRequestSpeakerRename: (meeting: GraphNode, label: string) => void;
  onOpenCapture: () => void;
  onOpenSettings: () => void;
  isPreviewMode: boolean;
  fetchError: string | null;
  onRetryFetch: () => void;
  rewardPulse: boolean;
}

export function MobileWorkspace({
  tab,
  onTabChange,
  selectedDayIndex,
  onSelectDay,
  viewMode,
  onViewModeChange,
  searchQuery,
  onSearchChange,
  selectedTypes,
  onToggleType,
  onSetTypes,
  nodes,
  edges,
  dashboard,
  selectedNode,
  onSelectNode,
  onRequestSpeakerRename,
  onOpenCapture,
  onOpenSettings,
  isPreviewMode,
  fetchError,
  onRetryFetch,
  rewardPulse,
}: MobileWorkspaceProps) {
  return (
    <div
      data-testid="mobile-workspace"
      className="relative z-10 flex min-h-dvh flex-col bg-nb-paper text-nb-black"
    >
      {/* Top Bar + 7-Day Strip */}
      <header className="sticky top-0 z-20 space-y-3 border-b-4 border-nb-black bg-nb-white px-4 pb-3 safe-top">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <OptimaMark size={26} />
            <div>
              <span className="block text-sm font-bold tracking-tight text-nb-black">OPTIMA</span>
              <span className="highlight inline-block font-mono text-[10px] font-bold tracking-wider uppercase">
                {isPreviewMode ? 'Preview Mode' : 'Live API'}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenSettings}
            className="button button-primary min-h-[44px] min-w-[44px] px-3 py-2 font-mono text-xs uppercase"
          >
            Settings
          </button>
        </div>

        <DayStrip nodes={nodes} selectedDayIndex={selectedDayIndex} onSelectDay={onSelectDay} />
      </header>

      <main className="flex-1 space-y-4 px-4 pt-4 pb-32">
        {fetchError && (
          <div
            role="alert"
            className="card card-red card-compact flex items-center justify-between gap-2 text-xs font-bold text-nb-black"
          >
            <span>{fetchError}</span>
            <button
              type="button"
              onClick={onRetryFetch}
              className="button min-h-[44px] px-3 py-2 font-mono text-xs uppercase"
            >
              Retry
            </button>
          </div>
        )}

        {tab === 'hub' && (
          <HomeHubView
            nodes={nodes}
            rewardPulse={rewardPulse}
            onOpenCapture={onOpenCapture}
            onOpenDomain={(types) => {
              onSetTypes(types);
              onTabChange('graph');
            }}
            onSelectNode={(id) => {
              onSelectNode(id);
            }}
          />
        )}

        {tab === 'pulse' && (
          <PulseJournalView
            nodes={nodes}
            dashboard={dashboard}
            selectedNodeId={selectedNode?.id ?? null}
            onSelectNode={(id) => {
              onSelectNode(id);
            }}
          />
        )}

        {tab === 'graph' && (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <label htmlFor="graph-search" className="sr-only">
                Search knowledge graph
              </label>
              <input
                id="graph-search"
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  onSearchChange(e.target.value);
                }}
                placeholder="Search graph…"
                className="input min-h-[44px] w-full px-3 py-2 text-base placeholder:text-nb-black/60 md:text-xs"
              />
              <div
                role="group"
                aria-label="Graph view mode"
                className="flex shrink-0 border-3 border-nb-black bg-nb-white"
              >
                <button
                  type="button"
                  aria-pressed={viewMode === 'graph'}
                  onClick={() => {
                    onViewModeChange('graph');
                  }}
                  className={`nb-focus min-h-[44px] min-w-[44px] px-3 py-2 font-mono text-xs font-bold uppercase ${
                    viewMode === 'graph' ? 'bg-nb-black text-nb-white' : 'bg-nb-white text-nb-black'
                  }`}
                >
                  Graph
                </button>
                <button
                  type="button"
                  aria-pressed={viewMode === 'list'}
                  onClick={() => {
                    onViewModeChange('list');
                  }}
                  className={`nb-focus min-h-[44px] min-w-[44px] border-l-3 border-nb-black px-3 py-2 font-mono text-xs font-bold uppercase ${
                    viewMode === 'list' ? 'bg-nb-black text-nb-white' : 'bg-nb-white text-nb-black'
                  }`}
                >
                  List
                </button>
              </div>
            </div>

            <div
              className="flex items-center gap-1.5 overflow-x-auto pb-1"
              role="group"
              aria-label="Filter by node type"
            >
              {FILTER_NODE_TYPES.map((type) => {
                const active = selectedTypes.includes(type);
                const meta = NODE_TYPE_META[type];
                return (
                  <button
                    key={type}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      onToggleType(type);
                    }}
                    className={`nb-focus inline-flex min-h-[44px] shrink-0 items-center gap-1.5 border-3 border-nb-black px-3 py-2 font-mono text-xs font-bold uppercase ${
                      active ? 'bg-nb-black text-nb-white' : 'bg-nb-white text-nb-black'
                    }`}
                  >
                    <span
                      className="h-2 w-2 border border-nb-black"
                      style={{ backgroundColor: meta.color }}
                      aria-hidden="true"
                    />
                    {meta.label}
                  </button>
                );
              })}
            </div>

            {viewMode === 'graph' ? (
              <NodeGraphCanvas
                nodes={nodes}
                edges={edges}
                selectedNodeId={selectedNode?.id ?? null}
                onSelectNode={(id) => {
                  onSelectNode(id);
                }}
                onFallbackToList={() => {
                  onViewModeChange('list');
                }}
              />
            ) : (
              <AccessibleListView
                nodes={nodes}
                edges={edges}
                selectedNodeId={selectedNode?.id ?? null}
                onSelectNode={(id) => {
                  onSelectNode(id);
                }}
              />
            )}
          </div>
        )}

        {tab === 'vault' && (
          <VaultOverview
            nodes={nodes}
            isPreviewMode={isPreviewMode}
            onOpenSettings={onOpenSettings}
          />
        )}
      </main>

      {/* Sharp-Edged 5-Slot Bottom Navigation Dock */}
      <nav
        aria-label="Mobile navigation dock"
        data-testid="mobile-bottom-dock"
        className="fixed inset-x-0 bottom-0 z-20 border-t-4 border-nb-black bg-nb-white px-2 pt-2 safe-bottom"
      >
        <div className="mx-auto grid max-w-md grid-cols-5 items-center gap-1">
          <button
            type="button"
            aria-current={tab === 'hub' ? 'page' : undefined}
            onClick={() => {
              onTabChange('hub');
            }}
            className={`nb-focus min-h-[44px] border-3 border-nb-black py-2.5 font-mono text-[11px] font-bold uppercase ${
              tab === 'hub' ? 'bg-nb-yellow text-nb-black' : 'bg-nb-white text-nb-black'
            }`}
          >
            Hub
          </button>
          <button
            type="button"
            aria-current={tab === 'pulse' ? 'page' : undefined}
            onClick={() => {
              onTabChange('pulse');
            }}
            className={`nb-focus min-h-[44px] border-3 border-nb-black py-2.5 font-mono text-[11px] font-bold uppercase ${
              tab === 'pulse' ? 'bg-nb-yellow text-nb-black' : 'bg-nb-white text-nb-black'
            }`}
          >
            Pulse
          </button>

          <div className="flex justify-center">
            <button
              type="button"
              aria-label="Quick capture"
              onClick={onOpenCapture}
              className="button flex h-11 w-11 items-center justify-center p-0 text-xl font-bold"
            >
              +
            </button>
          </div>

          <button
            type="button"
            aria-current={tab === 'graph' ? 'page' : undefined}
            onClick={() => {
              onTabChange('graph');
            }}
            className={`nb-focus min-h-[44px] border-3 border-nb-black py-2.5 font-mono text-[11px] font-bold uppercase ${
              tab === 'graph' ? 'bg-nb-yellow text-nb-black' : 'bg-nb-white text-nb-black'
            }`}
          >
            Graph
          </button>
          <button
            type="button"
            aria-current={tab === 'vault' ? 'page' : undefined}
            onClick={() => {
              onTabChange('vault');
            }}
            className={`nb-focus min-h-[44px] border-3 border-nb-black py-2.5 font-mono text-[11px] font-bold uppercase ${
              tab === 'vault' ? 'bg-nb-yellow text-nb-black' : 'bg-nb-white text-nb-black'
            }`}
          >
            Vault
          </button>
        </div>
      </nav>

      <NodeDetailDrawer
        variant="overlay"
        rewardPulse={rewardPulse}
        node={selectedNode}
        allNodes={nodes}
        edges={edges}
        onClose={() => {
          onSelectNode(null);
        }}
        onSelectNode={(id) => {
          onSelectNode(id);
        }}
        onRequestSpeakerRename={onRequestSpeakerRename}
      />
    </div>
  );
}
