import { useState, type SyntheticEvent } from 'react';
import { useModalDialog } from '../lib/use-modal-dialog.ts';
import type { GraphNode, SpeakerRenameInput } from '../types.ts';

export interface SpeakerRenameModalProps {
  meeting: GraphNode | null;
  speakerLabel: string | null;
  people: readonly GraphNode[];
  onClose: () => void;
  onSubmit: (meetingId: string, input: SpeakerRenameInput) => Promise<void>;
}

export function SpeakerRenameModal({
  meeting,
  speakerLabel,
  people,
  onClose,
  onSubmit,
}: SpeakerRenameModalProps) {
  const [selectedPersonId, setSelectedPersonId] = useState('');
  const [newPersonName, setNewPersonName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useModalDialog<HTMLDivElement>(
    meeting !== null && speakerLabel !== null,
    onClose,
  );

  if (!meeting || !speakerLabel) return null;

  const handleSubmit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    const trimmedName = newPersonName.trim();
    if (selectedPersonId === '' && trimmedName === '') {
      setError('Select an existing person or enter a new name.');
      return;
    }

    const input: SpeakerRenameInput =
      selectedPersonId !== ''
        ? { label: speakerLabel, person_id: selectedPersonId }
        : { label: speakerLabel, name: trimmedName };

    setSubmitting(true);
    try {
      await onSubmit(meeting.id, input);
      setSelectedPersonId('');
      setNewPersonName('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not rename speaker.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="speaker-rename-title"
      data-testid="speaker-rename-modal"
      className="fixed inset-0 z-50 flex items-end justify-center bg-nb-black/65 p-4 sm:items-center"
    >
      <div className="card card-white max-h-[92dvh] w-full max-w-md overflow-y-auto">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <span className="tag text-[10px]">SPEAKER BINDING</span>
            <h2 id="speaker-rename-title" className="mt-2 text-lg font-bold text-nb-black">
              Rename {speakerLabel}
            </h2>
            <p className="mt-1 break-words text-xs text-nb-black [overflow-wrap:anywhere]">
              Bind across <span className="highlight font-bold">{meeting.title}</span> &amp; linked
              tasks
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cancel speaker rename"
            className="button min-h-[44px] min-w-[44px] shrink-0 px-3 py-2 font-mono text-xs uppercase"
          >
            Cancel
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4">
          {people.length > 0 && (
            <div>
              <label
                htmlFor="existing-person-select"
                className="block font-mono text-[11px] font-bold text-nb-black uppercase"
              >
                Bind to existing person
              </label>
              <select
                id="existing-person-select"
                data-autofocus
                value={selectedPersonId}
                onChange={(e) => {
                  setSelectedPersonId(e.target.value);
                  if (e.target.value !== '') setNewPersonName('');
                }}
                className="input mt-1.5 min-h-[44px] w-full py-2.5 text-base md:text-xs"
              >
                <option value="">— Create or type a new person below —</option>
                {people.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label
              htmlFor="new-person-name"
              className="block font-mono text-[11px] font-bold text-nb-black uppercase"
            >
              Or create new person node
            </label>
            <input
              id="new-person-name"
              data-autofocus
              type="text"
              placeholder="e.g. Jordan Patel"
              value={newPersonName}
              onChange={(e) => {
                setNewPersonName(e.target.value);
                if (e.target.value.trim() !== '') setSelectedPersonId('');
              }}
              className="input mt-1.5 min-h-[44px] w-full py-2.5 text-base placeholder:text-nb-black/60 md:text-xs"
            />
          </div>

          {error && (
            <p
              role="alert"
              className="border-3 border-nb-black bg-nb-red px-3.5 py-2 text-xs font-bold text-nb-black"
            >
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="button button-primary min-h-[44px] px-4 py-2.5 font-mono text-xs uppercase"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="button min-h-[44px] px-5 py-2.5 text-xs uppercase disabled:opacity-60"
            >
              {submitting ? 'Renaming…' : `Bind ${speakerLabel}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
