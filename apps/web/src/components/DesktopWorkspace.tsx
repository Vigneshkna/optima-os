import { useEffect, useMemo, useRef, useState } from 'react';
import { NODE_TYPE_META } from '../lib/node-meta.ts';
import type { DashboardResponse, GraphEdge, GraphNode, NodeType } from '../types.ts';
import { AccessibleListView } from './AccessibleListView.tsx';
import { NodeDetailDrawer } from './NodeDetailDrawer.tsx';
import { NodeGraphCanvas } from './NodeGraphCanvas.tsx';
import { OptimaMark, StatusSquircle } from './OptimaMark.tsx';
import { PulseJournalView } from './PulseJournalView.tsx';
import { VaultOverview } from './VaultOverview.tsx';

export type WorkspaceSection = 'graph' | 'pulse' | 'journal' | 'vault';

const FILTER_NODE_TYPES: readonly NodeType[] = [
  'meeting',
  'task',
  'idea',
  'project',
  'person',
  'financial_entry',
  'thought',
  'day_node',
];

const NAV_ITEMS: { id: WorkspaceSection; label: string; short: string }[] = [
  { id: 'graph', label: 'Knowledge Graph', short: 'GR' },
  { id: 'pulse', label: 'Pulse / Briefing', short: 'PL' },
  { id: 'journal', label: 'Journal & MoMs', short: 'JR' },
  { id: 'vault', label: 'Vault & Export', short: 'VL' },
];

export interface DesktopWorkspaceProps {
  section: WorkspaceSection;
  onSectionChange: (section: WorkspaceSection) => void;
  viewMode: 'graph' | 'list';
  onViewModeChange: (mode: 'graph' | 'list') => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  selectedTypes: readonly NodeType[];
  onToggleType: (type: NodeType) => void;
  onClearTypes: () => void;
  nodes: readonly GraphNode[];
  edges: readonly GraphEdge[];
  dashboard: DashboardResponse | null;
  selectedNode: GraphNode | null;
  onSelectNode: (id: string | null) => void;
  onRequestSpeakerRename: (meeting: GraphNode, label: string) => void;
  onOpenCapture: () => void;
  onOpenSettings: () => void;
  isPreviewMode: boolean;
  loading: boolean;
  fetchError: string | null;
  onRetryFetch: () => void;
  rewardPulse: boolean;
}

export function DesktopWorkspace({
  section,
  onSectionChange,
  viewMode,
  onViewModeChange,
  searchQuery,
  onSearchChange,
  selectedTypes,
  onToggleType,
  onClearTypes,
  nodes,
  edges,
  dashboard,
  selectedNode,
  onSelectNode,
  onRequestSpeakerRename,
  onOpenCapture,
  onOpenSettings,
  isPreviewMode,
  loading,
  fetchError,
  onRetryFetch,
  rewardPulse,
}: DesktopWorkspaceProps) {
  const [railExpanded, setRailExpanded] = useState(true);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const kpis = useMemo(() => {
    const openTasks =
      dashboard?.open_task_count ??
      nodes.filter((n) => n.type === 'task' && n.status === 'active').length;
    const meetings = nodes.filter((n) => n.type === 'meeting').length;
    const ideas = nodes.filter((n) => n.type === 'idea').length;
    const pending =
      (dashboard?.ingest.queued ?? 0) +
      (dashboard?.ingest.processing ?? 0) +
      (dashboard?.proposed_count ?? 0);
    return [
      { label: 'OPEN TASKS', value: String(openTasks), cardClass: 'card-green' },
      { label: 'MEETINGS', value: String(meetings), cardClass: '' },
      { label: 'ACTIVE IDEAS', value: String(ideas), cardClass: 'card-blue' },
      { label: 'INGESTS / PROPOSALS', value: String(pending), cardClass: 'card-orange' },
    ];
  }, [dashboard, nodes]);

  return (
    <div data-testid="desktop-workspace" className="relative z-10 flex min-h-full bg-nb-paper">
      {/* Slim Left Navigation Rail */}
      <aside
        aria-label="Workspace navigation"
        className={`sticky top-0 flex h-screen shrink-0 flex-col justify-between border-r-4 border-nb-black bg-nb-white p-3 ${
          railExpanded ? 'w-[228px]' : 'w-[76px]'
        }`}
      >
        <div className="space-y-6">
          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2.5 overflow-hidden">
              <OptimaMark size={28} className="shrink-0" />
              {railExpanded && (
                <div className="min-w-0">
                  <span className="block text-sm font-bold tracking-tight text-nb-black">
                    OPTIMA
                  </span>
                  <span className="highlight inline-block font-mono text-[10px] font-bold tracking-wider uppercase">
                    {isPreviewMode ? 'Preview Mode' : 'Live API'}
                  </span>
                </div>
              )}
            </div>
            <button
              type="button"
              aria-label={railExpanded ? 'Collapse navigation rail' : 'Expand navigation rail'}
              onClick={() => {
                setRailExpanded((prev) => !prev);
              }}
              className="nb-focus border-3 border-nb-black bg-nb-paper px-2 py-0.5 font-mono text-xs font-bold text-nb-black hover:bg-nb-yellow"
            >
              {railExpanded ? '‹' : '›'}
            </button>
          </div>

          <nav className="space-y-2">
            {NAV_ITEMS.map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  aria-label={!railExpanded ? item.label : undefined}
                  onClick={() => {
                    onSectionChange(item.id);
                  }}
                  className={`nb-focus flex w-full items-center gap-3 border-3 border-nb-black px-3 py-2.5 text-left text-xs font-bold text-nb-black ${
                    active
                      ? 'bg-nb-yellow shadow-[4px_4px_0_#000000]'
                      : 'bg-nb-white hover:bg-nb-paper'
                  }`}
                >
                  <span className="tag px-1.5 py-0.5 font-mono text-[10px]">{item.short}</span>
                  {railExpanded && <span className="truncate">{item.label}</span>}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-3">
          {railExpanded && (
            <StatusSquircle
              label={
                loading ? 'SYNCING OUTBOX..' : isPreviewMode ? 'PREVIEW MODE' : 'VAULT UP TO DATE'
              }
              spinning={loading}
              tone={isPreviewMode ? 'warn' : 'lime'}
            />
          )}
          <button
            type="button"
            aria-label={!railExpanded ? 'Settings' : undefined}
            onClick={onOpenSettings}
            className="button w-full px-3 py-2 font-mono text-xs uppercase"
          >
            {railExpanded ? 'Settings' : 'CFG'}
          </button>
        </div>
      </aside>

      {/* Main Desktop Cockpit */}
      <div className="flex min-w-0 flex-1 flex-col gap-6 p-6">
        {/* Top 4-Card KPI Strip + Monospace Search + Capture CTA */}
        <header className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="relative flex-1 sm:max-w-lg">
              <label htmlFor="graph-search" className="sr-only">
                Search knowledge graph
              </label>
              <input
                ref={searchInputRef}
                id="graph-search"
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  onSearchChange(e.target.value);
                }}
                placeholder="Search meetings, tasks, ideas, people…"
                className="input w-full py-2.5 pr-16 pl-4 text-xs placeholder:text-nb-black/60"
              />
              <kbd className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 border-2 border-nb-black bg-nb-yellow px-1.5 py-0.5 font-mono text-[10px] font-bold text-nb-black">
                ⌘K
              </kbd>
            </div>

            <div className="flex items-center gap-3">
              {isPreviewMode && (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="button button-primary px-4 py-2 font-mono text-xs uppercase"
                >
                  Configure API
                </button>
              )}
              <button
                type="button"
                onClick={onOpenCapture}
                data-pulse={rewardPulse ? 'true' : undefined}
                className="button px-5 py-2.5 text-xs uppercase"
              >
                + Capture
              </button>
            </div>
          </div>

          <section aria-label="Key metrics" className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            {kpis.map((item) => (
              <div key={item.label} className={`card card-compact ${item.cardClass}`}>
                <p className="text-3xl font-bold tracking-tight text-nb-black">{item.value}</p>
                <p className="mt-1 font-mono text-[11px] font-bold tracking-wider text-nb-black uppercase">
                  {item.label}
                </p>
              </div>
            ))}
          </section>
        </header>

        {fetchError && (
          <div
            role="alert"
            className="card card-red card-compact flex items-center justify-between gap-2 text-xs font-bold text-nb-black"
          >
            <span>{fetchError}</span>
            <button
              type="button"
              onClick={onRetryFetch}
              className="button px-3 py-1 font-mono text-[11px] uppercase"
            >
              Retry
            </button>
          </div>
        )}

        {/* 12-Column Split Workspace (8-col Stage + 4-col Docked Inspector) */}
        <main className="grid flex-1 grid-cols-12 gap-6">
          <div className="col-span-12 flex min-w-0 flex-col gap-4 lg:col-span-8">
            {section === 'graph' && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div
                    className="flex flex-wrap items-center gap-1.5"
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
                          className={`nb-focus inline-flex items-center gap-1.5 border-3 border-nb-black px-3 py-1 font-mono text-[11px] font-bold uppercase ${
                            active
                              ? 'bg-nb-black text-nb-white shadow-[3px_3px_0_#2196F3]'
                              : 'bg-nb-white text-nb-black hover:bg-nb-yellow'
                          }`}
                        >
                          <span
                            className="h-2.5 w-2.5 border border-nb-black"
                            style={{ backgroundColor: meta.color }}
                            aria-hidden="true"
                          />
                          {meta.label}
                        </button>
                      );
                    })}
                    {selectedTypes.length > 0 && (
                      <button
                        type="button"
                        onClick={onClearTypes}
                        className="nb-focus border-2 border-nb-black bg-nb-paper px-2.5 py-1 font-mono text-[11px] font-bold text-nb-black uppercase hover:bg-nb-red"
                      >
                        Clear
                      </button>
                    )}
                  </div>

                  <div
                    role="group"
                    aria-label="Graph view mode"
                    className="flex shrink-0 border-3 border-nb-black bg-nb-white shadow-[4px_4px_0_#000000]"
                  >
                    <button
                      type="button"
                      aria-pressed={viewMode === 'graph'}
                      onClick={() => {
                        onViewModeChange('graph');
                      }}
                      className={`nb-focus px-3.5 py-1.5 font-mono text-[11px] font-bold uppercase ${
                        viewMode === 'graph'
                          ? 'bg-nb-black text-nb-white'
                          : 'bg-nb-white text-nb-black hover:bg-nb-yellow'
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
                      className={`nb-focus border-l-3 border-nb-black px-3.5 py-1.5 font-mono text-[11px] font-bold uppercase ${
                        viewMode === 'list'
                          ? 'bg-nb-black text-nb-white'
                          : 'bg-nb-white text-nb-black hover:bg-nb-yellow'
                      }`}
                    >
                      List
                    </button>
                  </div>
                </div>

                <div className="flex-1">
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
              </>
            )}

            {(section === 'pulse' || section === 'journal') && (
              <PulseJournalView
                nodes={nodes}
                dashboard={dashboard}
                selectedNodeId={selectedNode?.id ?? null}
                onSelectNode={(id) => {
                  onSelectNode(id);
                }}
              />
            )}

            {section === 'vault' && (
              <VaultOverview
                nodes={nodes}
                isPreviewMode={isPreviewMode}
                onOpenSettings={onOpenSettings}
              />
            )}
          </div>

          {/* 4-Column Docked Right Inspector */}
          <div className="col-span-12 min-w-0 lg:col-span-4">
            <NodeDetailDrawer
              variant="docked"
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
        </main>
      </div>
    </div>
  );
}
