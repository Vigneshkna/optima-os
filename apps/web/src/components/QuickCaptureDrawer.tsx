import { useState, type SyntheticEvent } from 'react';
import { useModalDialog } from '../lib/use-modal-dialog.ts';
import {
  defaultPrivacyTierForNodeType,
  NODE_TYPE_META,
  PRIVACY_TIER_META,
} from '../lib/node-meta.ts';
import {
  PRIVACY_TIERS,
  privacyTierSchema,
  QUICK_CAPTURE_NODE_TYPES,
  type PrivacyTier,
  type QuickCaptureInput,
  type QuickCaptureNodeType,
} from '../types.ts';

export interface QuickCaptureDrawerProps {
  open: boolean;
  isPreviewMode: boolean;
  onClose: () => void;
  onSubmit: (
    input: QuickCaptureInput,
  ) => Promise<{ verified_sha256?: string; actionsCount: number }>;
}

export function QuickCaptureDrawer({
  open,
  isPreviewMode,
  onClose,
  onSubmit,
}: QuickCaptureDrawerProps) {
  const [nodeType, setNodeType] = useState<QuickCaptureNodeType>('idea');
  const [privacyTier, setPrivacyTier] = useState<PrivacyTier>(
    defaultPrivacyTierForNodeType('idea'),
  );
  const [content, setContent] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successNote, setSuccessNote] = useState<string | null>(null);
  const dialogRef = useModalDialog<HTMLDivElement>(open, onClose);

  if (!open) return null;

  const handleNodeTypeChange = (nextType: QuickCaptureNodeType) => {
    setNodeType(nextType);
    setPrivacyTier(defaultPrivacyTierForNodeType(nextType));
    setError(null);
  };

  const handleSubmit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setSuccessNote(null);

    const trimmed = content.trim();
    if (trimmed === '') {
      setError('Enter a note, task, idea, project, or financial entry.');
      return;
    }

    const effectiveTier: PrivacyTier = nodeType === 'financial_entry' ? 'financial' : privacyTier;

    setSubmitting(true);
    try {
      const result = await onSubmit({
        content: trimmed,
        node_type: nodeType,
        privacy_tier: effectiveTier,
      });
      setContent('');
      setSuccessNote(
        result.actionsCount > 0
          ? `Captured (${result.actionsCount} reminder action${result.actionsCount === 1 ? '' : 's'} queued).`
          : 'Captured into your knowledge graph.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Capture failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const tierMeta = PRIVACY_TIER_META[privacyTier];

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-capture-title"
      data-testid="quick-capture-drawer"
      className="fixed inset-0 z-40 flex items-end justify-center bg-nb-black/65 md:items-center md:p-4"
    >
      <div className="card card-white max-h-[92dvh] w-full max-w-lg overflow-y-auto safe-bottom">
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="tag text-[10px]">QUICK CAPTURE</span>
            <h2 id="quick-capture-title" className="mt-2 text-lg font-bold text-nb-black">
              Add to Knowledge Graph
            </h2>
            <p className="mt-1 text-xs text-nb-black">
              {isPreviewMode
                ? 'Preview Mode — adds locally to mock graph'
                : 'Sends JSON payload to POST /api/ingest with explicit privacy tier'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quick capture"
            className="button min-h-[44px] min-w-[44px] shrink-0 px-3 py-2 font-mono text-xs uppercase"
          >
            Close
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4">
          <div>
            <span className="block font-mono text-[11px] font-bold tracking-wider text-nb-black uppercase">
              Node Type
            </span>
            <div
              className="mt-2 flex flex-wrap gap-1.5"
              role="group"
              aria-label="Capture node type"
            >
              {QUICK_CAPTURE_NODE_TYPES.map((type) => {
                const active = type === nodeType;
                return (
                  <button
                    key={type}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      handleNodeTypeChange(type);
                    }}
                    className={`nb-focus min-h-[44px] border-3 border-nb-black px-3 py-2 font-mono text-xs font-bold uppercase ${
                      active
                        ? 'bg-nb-black text-nb-white shadow-[3px_3px_0_#FFEB3B]'
                        : 'bg-nb-paper text-nb-black hover:bg-nb-yellow'
                    }`}
                  >
                    {NODE_TYPE_META[type].label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label
              htmlFor="capture-privacy-tier"
              className="block font-mono text-[11px] font-bold tracking-wider text-nb-black uppercase"
            >
              Privacy Tier
            </label>
            <select
              id="capture-privacy-tier"
              value={privacyTier}
              disabled={nodeType === 'financial_entry'}
              onChange={(e) => {
                const parsed = privacyTierSchema.safeParse(e.target.value);
                if (parsed.success) setPrivacyTier(parsed.data);
              }}
              className="input mt-1.5 min-h-[44px] w-full py-2.5 text-base disabled:bg-nb-paper md:text-xs"
            >
              {PRIVACY_TIERS.map((tier) => (
                <option key={tier} value={tier}>
                  {PRIVACY_TIER_META[tier].encryptedAtRest ? '[SEALED] ' : ''}
                  {PRIVACY_TIER_META[tier].label} ({tier})
                </option>
              ))}
            </select>
            <p className="mt-1.5 text-xs text-nb-black">
              {tierMeta.description}
              {nodeType === 'financial_entry'
                ? ' Financial entries are strictly locked to the financial tier.'
                : ''}
            </p>
          </div>

          <div>
            <label
              htmlFor="capture-content"
              className="block font-mono text-[11px] font-bold tracking-wider text-nb-black uppercase"
            >
              Note / Entry
            </label>
            <textarea
              id="capture-content"
              data-autofocus
              rows={4}
              value={content}
              onChange={(e) => {
                setContent(e.target.value);
              }}
              placeholder={
                nodeType === 'financial_entry'
                  ? 'e.g. Electricity bill 4200 due 2026-12-25'
                  : nodeType === 'task'
                    ? 'e.g. Renew passport by 2027-01-10'
                    : 'Capture a calm thought, idea, or project note…'
              }
              className="input mt-1.5 w-full p-3.5 text-base placeholder:text-nb-black/60 md:text-xs"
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
          {successNote && (
            <p
              role="status"
              className="border-3 border-nb-black bg-nb-green px-3.5 py-2 font-mono text-xs font-bold text-nb-black"
            >
              {successNote}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="button button-primary min-h-[44px] px-4 py-2.5 font-mono text-xs uppercase"
            >
              Done
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="button min-h-[44px] px-5 py-2.5 text-xs uppercase disabled:opacity-60"
            >
              {submitting ? 'Capturing…' : 'Capture Node'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
