import { useMemo } from 'react';
import { localIsoDate, localIsoDateOf } from '../lib/dates.ts';
import type { GraphNode } from '../types.ts';

const DAY_LABELS = ['MO', 'TU', 'WD', 'TH', 'FR', 'ST', 'SN'] as const;

export interface DayStripProps {
  nodes: readonly GraphNode[];
  selectedDayIndex: number;
  onSelectDay: (index: number) => void;
}

export function DayStrip({ nodes, selectedDayIndex, onSelectDay }: DayStripProps) {
  const weekDays = useMemo(() => {
    const today = new Date();
    const mondayOffset = (today.getDay() + 6) % 7;
    const monday = new Date(today);
    monday.setDate(today.getDate() - mondayOffset);

    // `day_node` titles are already local dates; other nodes carry UTC `created_at` instants.
    const activeDateStrings = new Set(
      nodes
        .map((n) => (n.type === 'day_node' ? n.title.slice(0, 10) : localIsoDateOf(n.created_at)))
        .filter((s): s is string => s !== null && /^\d{4}-\d{2}-\d{2}$/.test(s)),
    );

    return DAY_LABELS.map((label, idx) => {
      const d = new Date(monday);
      d.setDate(monday.getDate() + idx);
      const iso = localIsoDate(d);
      return {
        label,
        dayNum: d.getDate(),
        iso,
        hasActivity: activeDateStrings.has(iso) || idx === selectedDayIndex,
      };
    });
  }, [nodes, selectedDayIndex]);

  return (
    <div
      role="tablist"
      aria-label="7-day timeline"
      data-testid="day-strip"
      className="grid grid-cols-7 gap-1.5"
    >
      {weekDays.map((day, index) => {
        const active = index === selectedDayIndex;
        return (
          <button
            key={day.label}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => {
              onSelectDay(index);
            }}
            className={`nb-focus flex flex-col items-center gap-1 border-3 border-nb-black py-2 text-center font-bold text-nb-black ${
              active ? 'bg-nb-yellow shadow-[3px_3px_0_#000000]' : 'bg-nb-white hover:bg-nb-paper'
            }`}
          >
            <span className="font-mono text-[10px] font-bold tracking-wider">{day.label}</span>
            <span className="text-xs font-bold">{day.dayNum}</span>
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 ${
                active
                  ? 'bg-nb-black'
                  : day.hasActivity
                    ? 'bg-nb-blue'
                    : 'bg-nb-paper border border-nb-black'
              }`}
            />
          </button>
        );
      })}
    </div>
  );
}
