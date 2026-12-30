import type { Queryable } from './client.ts';

export function localDate(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

export async function upsertDayNode(tx: Queryable, day: string): Promise<string> {
  const inserted = await tx.query<{ id: string }>(
    `INSERT INTO nodes (type, title, payload_json)
       VALUES ('day_node', $1, jsonb_build_object('date', $1::text))
     ON CONFLICT (title) WHERE type = 'day_node' DO NOTHING
     RETURNING id`,
    [day],
  );
  const id =
    inserted.rows[0]?.id ??
    (
      await tx.query<{ id: string }>(
        `SELECT id FROM nodes WHERE type = 'day_node' AND title = $1`,
        [day],
      )
    ).rows[0]?.id;
  if (!id) throw new Error('day_node upsert failed');
  return id;
}
