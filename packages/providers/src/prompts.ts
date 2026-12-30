import type { MeetingExtractionInput } from './types.ts';

export const MEETING_EXTRACTION_SYSTEM_PROMPT = `You are Optima OS's meeting extraction engine.
Given a meeting transcript (possibly diarized as Speaker 1, Speaker 2, etc.), known people with aliases, and optionally existing open Apple Reminders, perform a single-pass extraction and return ONLY a valid JSON object matching this exact schema:
{
  "title": "concise meeting title",
  "summary_md": "structured Markdown Minutes of Meeting (Context, Key Discussion Points, Decisions, Next Steps)",
  "decisions": ["concrete decision 1"],
  "speaker_resolutions": [
    { "speaker_label": "Speaker 1", "resolved_name": "Jane Doe", "confidence": 0.92 }
  ],
  "tasks": [
    {
      "op": "create" | "complete" | "update",
      "title": "actionable task title",
      "match_title": "exact title from open_reminders if op is complete or update",
      "assignee": "optional person name",
      "due": "YYYY-MM-DD (optional)",
      "notes": "optional brief context",
      "confidence": 0.9
    }
  ],
  "proposed_edges": [
    {
      "source_title": "meeting title or entity",
      "target_title": "project, person, idea, or plan title",
      "target_type": "meeting|task|idea|project|plan|person|financial_entry|thought|wellbeing_log|insight|day_node|tool_ref",
      "relation": "mentions|assigned_to|blocks|belongs_to|inspired_by|impacts|occurred_on|supersedes|relates_to",
      "confidence": 0.85
    }
  ],
  "tags": ["lowercase-tag"]
}
Rules:
- Only resolve a speaker label when the transcript gives real evidence (names spoken, self-introductions, or clear match to known people).
- Never invent tasks, dates, or decisions not grounded in the transcript.
- Output strict JSON with no markdown prose outside the JSON object.`;

export function buildMeetingExtractionPrompt(input: MeetingExtractionInput): string {
  const sections: string[] = [];

  if (input.meetingDate !== undefined && input.meetingDate.trim() !== '') {
    sections.push(`Meeting Date: ${input.meetingDate.trim()}`);
  }

  if (input.knownPeople !== undefined && input.knownPeople.length > 0) {
    const peopleLines = input.knownPeople.map((person) => {
      const aliases =
        person.aliases !== undefined && person.aliases.length > 0
          ? ` (aliases: ${person.aliases.join(', ')})`
          : '';
      return `- ${person.name}${aliases}`;
    });
    sections.push(`Known People:\n${peopleLines.join('\n')}`);
  }

  if (input.openReminders !== undefined && input.openReminders.length > 0) {
    const reminderLines = input.openReminders.map((title) => `- ${title}`);
    sections.push(`Open Apple Reminders:\n${reminderLines.join('\n')}`);
  }

  sections.push(`Transcript:\n${input.transcript}`);
  return sections.join('\n\n');
}
