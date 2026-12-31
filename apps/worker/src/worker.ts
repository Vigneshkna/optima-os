import { localDate, type DbClient, type IngestEventRow } from '@optima/core-schema';
import { PrivacyPolicyError } from '@optima/privacy-router';
import {
  EMBEDDING_DIMENSIONS,
  MAX_CUSTOM_VOCABULARY,
  MAX_DIARIZATION_CHUNK_SECONDS,
  meetingExtractionSchema,
  type ProviderBundle,
  type TranscribeResult,
} from '@optima/providers';
import { z } from 'zod';
import { createThrottle, mimeType, validateAudio, withChunks } from './audio.ts';
import { describeError } from './diagnostics.ts';
import { loadPeople, saveGraph, type Storage } from './graph.ts';

function stitchChunk(result: TranscribeResult, index: number) {
  const base = index * MAX_DIARIZATION_CHUNK_SECONDS;
  function absolute(offset: string) {
    const seconds = z
      .string()
      .regex(/^\d+(\.\d+)?s$/)
      .parse(offset);
    return `${base + Number(seconds.slice(0, -1))}s`;
  }
  if (!result.segments.length) return `[${base}s] ${result.transcript}`;
  return result.segments
    .map((segment) => {
      const start = absolute(segment.startOffset ?? '0s');
      const end = segment.endOffset ? `-${absolute(segment.endOffset)}` : '';
      return `[${start}${end}] ${segment.speaker}: ${segment.text}`;
    })
    .join('\n');
}

export function createWorker(
  db: DbClient,
  providers: ProviderBundle,
  options: Storage & { root: string; timeZone: string },
) {
  const wait = createThrottle();
  const { stt, llm, embedding, policyGuard } = providers;
  return async function poll(): Promise<boolean> {
    const { rows } = await db.query<IngestEventRow>(`WITH next AS (
      SELECT id FROM ingest_events WHERE processing_state='queued' AND event_type IN ('audio_meeting','quick_voice')
      ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
    ) UPDATE ingest_events e SET processing_state='processing',error_message=NULL,updated_at=now()
      FROM next WHERE e.id=next.id RETURNING e.*`);
    const event = rows[0];
    if (!event) return false;
    const { privacy_tier } = event;
    let failure = 'Audio preparation failed';
    try {
      for (const provider of [stt, llm, embedding])
        policyGuard.assertAllowed(privacy_tier, provider.destination);
      const path = await validateAudio(options.root, event.raw_path);
      const meetingDate = localDate(event.created_at, options.timeZone);
      const { knownPeople, ids } = await loadPeople(db, privacy_tier, options.cipher);
      const customVocabulary = [...ids.keys()].slice(0, MAX_CUSTOM_VOCABULARY);
      const transcript = await withChunks(path, async (paths) => {
        failure = 'Audio transcription failed';
        const parts: string[] = [];
        for (const [index, audioPath] of paths.entries()) {
          await wait();
          const result = await stt.transcribe({
            audioPath,
            mimeType: mimeType(audioPath),
            customVocabulary,
            privacy_tier,
          });
          parts.push(stitchChunk(result, index));
        }
        return parts.join('\n\n');
      });
      failure = 'Meeting extraction failed';
      const result = await llm.extractMeeting({
        privacy_tier,
        knownPeople,
        meetingDate,
        transcript,
      });
      const meeting = meetingExtractionSchema.parse(result.extraction);
      failure = 'Embedding failed';
      const texts = [
        `${meeting.title}\n${meeting.summary_md}`,
        ...meeting.tasks.map((task) => `${task.title}\n${task.notes ?? ''}`),
      ];
      const embedded = await embedding.embed({ privacy_tier, texts });
      const vectors = z
        .array(z.array(z.number()).length(EMBEDDING_DIMENSIONS))
        .length(texts.length)
        .parse(embedded.vectors);
      failure = 'Graph persistence failed';
      await db.transaction((tx) =>
        saveGraph(tx, options, event, meetingDate, ids, transcript, meeting, vectors),
      );
    } catch (error) {
      if (error instanceof PrivacyPolicyError) failure = 'Privacy policy denied processing';
      await db.query(
        `UPDATE ingest_events SET processing_state='failed',error_message=$2,updated_at=now()
        WHERE id=$1 AND processing_state='processing'`,
        [event.id, failure],
      );
      console.error('[worker]', event.id, failure, describeError(error));
    }
    return true;
  };
}
