import { useMemo } from 'react';
import type { GraphNode, NodeType } from '../types.ts';

export interface HomeHubViewProps {
  nodes: readonly GraphNode[];
  rewardPulse: boolean;
  onOpenCapture: () => void;
  onOpenDomain: (types: NodeType[]) => void;
  onSelectNode: (nodeId: string) => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0]?.[0] ?? '';
  const second = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '';
  return `${first}${second}`.toUpperCase();
}

export function HomeHubView({
  nodes,
  rewardPulse,
  onOpenCapture,
  onOpenDomain,
  onSelectNode,
}: HomeHubViewProps) {
  const stats = useMemo(() => {
    let meetings = 0;
    let tasks = 0;
    let ideas = 0;
    let vault = 0;
    for (const node of nodes) {
      if (node.type === 'meeting') meetings += 1;
      if (node.type === 'task' && node.status === 'active') tasks += 1;
      if (node.type === 'idea') ideas += 1;
      if (
        node.type === 'financial_entry' ||
        node.privacy_tier === 'financial' ||
        node.privacy_tier === 'personal_private' ||
        node.privacy_tier === 'private_health'
      ) {
        vault += 1;
      }
    }
    return { meetings, tasks, ideas, vault };
  }, [nodes]);

  const recentPeople = useMemo(() => {
    const people = nodes.filter((n) => n.type === 'person').slice(0, 4);
    return people;
  }, [nodes]);

  const latestMeeting = useMemo(() => nodes.find((n) => n.type === 'meeting') ?? null, [nodes]);

  return (
    <div data-testid="mobile-home-hub" className="space-y-5 pb-24">
      {/* TODAY Agenda Card */}
      <section className="card card-white card-compact">
        <div className="flex items-center justify-between gap-2">
          <span className="tag text-[10px]">TODAY</span>
          <span className="font-mono text-[11px] font-bold text-nb-black">
            {stats.tasks} OPEN · {stats.meetings} MOM
          </span>
        </div>
        <h2 className="mt-3 break-words text-lg font-bold text-nb-black [overflow-wrap:anywhere]">
          {latestMeeting ? latestMeeting.title : 'Quiet day in the graph'}
        </h2>
        <p className="mt-1.5 text-xs text-nb-black">
          {latestMeeting
            ? 'Tap a domain card to filter the graph, or capture a note in one tap.'
            : 'Capture a meeting, idea, or private note to grow your personal loop.'}
        </p>
      </section>

      {/* 4 Flat Domain Hub Cards around sharp + Capture Button */}
      <section aria-label="Domain hub" className="relative mx-auto max-w-sm">
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => {
              onOpenDomain(['meeting']);
            }}
            className="card card-compact nb-focus flex h-32 flex-col justify-between bg-nb-yellow text-left text-nb-black"
          >
            <span className="tag text-[10px]">01 · VOICE</span>
            <div>
              <p className="text-base font-bold text-nb-black">Meetings</p>
              <p className="mt-0.5 font-mono text-xs font-bold text-nb-black">
                {stats.meetings} synced
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              onOpenDomain(['task']);
            }}
            className="card card-green card-compact nb-focus flex h-32 flex-col justify-between text-left text-nb-black"
          >
            <span className="tag text-[10px]">02 · FOCUS</span>
            <div>
              <p className="text-base font-bold text-nb-black">Tasks</p>
              <p className="mt-0.5 font-mono text-xs font-bold text-nb-black">{stats.tasks} open</p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              onOpenDomain(['idea', 'project']);
            }}
            className="card card-blue card-compact nb-focus flex h-32 flex-col justify-between text-left text-nb-black"
          >
            <span className="tag text-[10px]">03 · SPARK</span>
            <div>
              <p className="text-base font-bold text-nb-black">Ideas</p>
              <p className="mt-0.5 font-mono text-xs font-bold text-nb-black">
                {stats.ideas} active
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              onOpenDomain(['financial_entry', 'thought']);
            }}
            className="card card-white card-compact nb-focus flex h-32 flex-col justify-between text-left text-nb-black"
          >
            <span className="tag text-[10px]">04 · SEALED</span>
            <div>
              <p className="text-base font-bold text-nb-black">Vault</p>
              <p className="mt-0.5 font-mono text-xs font-bold text-nb-black">
                {stats.vault} private
              </p>
            </div>
          </button>
        </div>

        {/* Central Sharp Square + Quick Capture Button */}
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <button
            type="button"
            aria-label="Quick capture"
            onClick={onOpenCapture}
            data-pulse={rewardPulse ? 'true' : undefined}
            className="button pointer-events-auto flex h-16 w-16 items-center justify-center p-0 text-3xl font-bold"
          >
            +
          </button>
        </div>
      </section>

      {/* Recent People */}
      <section aria-label="Recent people" className="card card-white card-compact">
        <div className="flex items-center justify-between">
          <h3 className="tag text-[10px]">RECENT PEOPLE</h3>
          <span className="font-mono text-xs font-bold text-nb-black">
            {recentPeople.length} linked
          </span>
        </div>

        {recentPeople.length === 0 ? (
          <p className="mt-3 text-xs text-nb-black">
            Rename a speaker on any meeting to build your people cluster.
          </p>
        ) : (
          <div className="mt-4 flex flex-wrap items-center justify-center gap-3 py-1">
            {recentPeople.map((person) => (
              <button
                key={person.id}
                type="button"
                onClick={() => {
                  onSelectNode(person.id);
                }}
                className="nb-focus flex flex-col items-center gap-1.5 border-3 border-nb-black bg-nb-paper px-3 py-2 shadow-[4px_4px_0_#000000] hover:bg-nb-yellow"
              >
                <span className="flex h-10 w-10 items-center justify-center border-3 border-nb-black bg-nb-white text-xs font-bold text-nb-black">
                  {getInitials(person.title)}
                </span>
                <span className="max-w-[84px] truncate text-xs font-bold text-nb-black">
                  {person.title}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
