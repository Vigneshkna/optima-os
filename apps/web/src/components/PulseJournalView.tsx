import { useMemo } from 'react';
import { localIsoDate } from '../lib/dates.ts';
import { NODE_TYPE_META } from '../lib/node-meta.ts';
import type { DashboardResponse, GraphNode } from '../types.ts';

export interface PulseJournalViewProps {
  nodes: readonly GraphNode[];
  dashboard: DashboardResponse | null;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
}

function formatShortTime(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso.slice(0, 10);
  return parsed.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

export function PulseJournalView({
  nodes,
  dashboard,
  selectedNodeId,
  onSelectNode,
}: PulseJournalViewProps) {
  const metrics = useMemo(() => {
    const tasks = nodes.filter((n) => n.type === 'task');
    const doneTasks = tasks.filter((n) => n.status === 'done').length;
    const openTasks = dashboard?.open_task_count ?? tasks.length - doneTasks;
    const meetings = nodes.filter((n) => n.type === 'meeting').length;
    const ideas = nodes.filter((n) => n.type === 'idea').length;
    const totalTasks = openTasks + doneTasks;
    const completionPct =
      totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : nodes.length > 0 ? 100 : 0;

    return { openTasks, meetings, ideas, completionPct };
  }, [dashboard, nodes]);

  const journalRows = useMemo(
    () =>
      [...nodes]
        .filter((n) => n.type !== 'day_node')
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
    [nodes],
  );

  return (
    <div data-testid="pulse-journal-view" className="space-y-5">
      {/* Daily Pulse Card */}
      <section className="card card-white">
        <div className="flex items-center justify-between gap-2">
          <span className="tag text-[10px]">DAILY PULSE</span>
          <span className="font-mono text-xs font-bold text-nb-black">
            {dashboard?.date ?? localIsoDate(new Date())}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 items-center gap-4 sm:grid-cols-3">
          <div className="flex flex-col items-center justify-center">
            <div className="flex h-28 w-28 flex-col items-center justify-center border-4 border-nb-black bg-nb-yellow text-nb-black shadow-[4px_4px_0_#000000]">
              <span className="text-3xl font-bold text-nb-black">{metrics.completionPct}%</span>
              <span className="font-mono text-[10px] font-bold tracking-wider text-nb-black uppercase">
                LOOP SCORE
              </span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 sm:col-span-2">
            <div className="card card-green card-compact">
              <p className="text-2xl font-bold text-nb-black">{metrics.openTasks}</p>
              <p className="mt-1 font-mono text-[10px] font-bold tracking-wider text-nb-black uppercase">
                Tasks
              </p>
            </div>
            <div className="card card-compact bg-nb-yellow">
              <p className="text-2xl font-bold text-nb-black">{metrics.meetings}</p>
              <p className="mt-1 font-mono text-[10px] font-bold tracking-wider text-nb-black uppercase">
                Meetings
              </p>
            </div>
            <div className="card card-blue card-compact">
              <p className="text-2xl font-bold text-nb-black">{metrics.ideas}</p>
              <p className="mt-1 font-mono text-[10px] font-bold tracking-wider text-nb-black uppercase">
                Ideas
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Black-Ruled JOURNAL Rows */}
      <section className="card card-white">
        <div className="flex items-center justify-between border-b-4 border-nb-black pb-3">
          <h2 className="font-mono text-sm font-bold tracking-[0.16em] text-nb-black uppercase">
            JOURNAL
          </h2>
          <span className="tag font-mono text-[11px]">{journalRows.length} ENTRIES</span>
        </div>

        {journalRows.length === 0 ? (
          <p className="py-6 text-center text-xs font-bold text-nb-black">
            No journal entries yet. Capture a note or sync an audio meeting.
          </p>
        ) : (
          <ul role="list" className="divide-y-3 divide-nb-black">
            {journalRows.map((node) => {
              const meta = NODE_TYPE_META[node.type];
              const isSelected = node.id === selectedNodeId;
              return (
                <li key={node.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectNode(node.id);
                    }}
                    className={`nb-focus flex w-full items-center justify-between gap-3 px-2 py-3.5 text-left text-nb-black ${
                      isSelected ? 'bg-nb-yellow' : 'bg-nb-white hover:bg-nb-paper'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold tracking-tight text-nb-black uppercase">
                        {node.title}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-nb-black">
                        {node.locked
                          ? 'Encrypted tier sealed on server'
                          : (node.content_md?.split(/\r?\n/)[0] ??
                            `${meta.label} · ${node.status}`)}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <span
                        className={`inline-block px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                      <p className="mt-1 font-mono text-[10px] font-bold text-nb-black">
                        {formatShortTime(node.updated_at)}
                      </p>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
