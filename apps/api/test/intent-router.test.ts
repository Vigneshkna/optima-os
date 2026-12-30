import { describe, expect, it } from 'vitest';
import { routeIntent } from '../src/ingest/intent-router.ts';

const today = '2026-12-18';

describe('routeIntent (local, deterministic)', () => {
  it('defaults plain text to a thought without actions', () => {
    expect(routeIntent({ text: 'Rainy morning, feeling calm', today })).toEqual({
      node_type: 'thought',
      title: 'Rainy morning, feeling calm',
      actions: [],
    });
  });

  it.each([
    ['todo: renew passport by 2027-01-05', 'renew passport', '2027-01-05'],
    ['Task - file taxes today', 'file taxes', today],
    ['remind me to water plants', 'water plants', undefined],
  ])('parses task %j', (text, title, due) => {
    const result = routeIntent({ text, today });
    expect(result.node_type).toBe('task');
    expect(result.title).toBe(title);
    expect(result.due).toBe(due);
    expect(result.actions).toEqual([{ op: 'create', title, ...(due ? { due } : {}) }]);
  });

  it('ignores impossible dates', () => {
    expect(routeIntent({ text: 'todo: thing 2026-02-30', today }).due).toBeUndefined();
  });

  it('updates instead of duplicating an exactly-matching open reminder', () => {
    const result = routeIntent({
      text: 'todo: Pay rent tomorrow',
      open_reminders: ['pay rent'],
      today,
    });
    expect(result.actions).toEqual([
      { op: 'update', title: 'Pay rent', match_title: 'pay rent', due: '2026-12-19' },
    ]);
  });

  it('does not complete anything when a completion is ambiguous', () => {
    const result = routeIntent({
      text: 'finished report',
      open_reminders: ['Write report draft', 'Review report'],
      today,
    });
    expect(result.actions).toEqual([]);
  });

  it('creates a reminder for a financial entry with a due date only', () => {
    expect(
      routeIntent({ text: 'Electricity bill due 2026-12-20', node_type: 'financial_entry', today })
        .actions,
    ).toEqual([{ op: 'create', title: 'Electricity bill', due: '2026-12-20' }]);
    expect(
      routeIntent({ text: 'Coffee 4.50', node_type: 'financial_entry', today }).actions,
    ).toEqual([]);
  });

  it('caps titles at 120 characters', () => {
    expect(routeIntent({ text: 'a'.repeat(300), today }).title).toHaveLength(120);
  });
});
