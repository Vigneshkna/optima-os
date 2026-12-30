import { useMemo } from 'react';
import { PRIVACY_TIER_META } from '../lib/node-meta.ts';
import { PRIVACY_TIERS, type GraphNode } from '../types.ts';

export interface VaultOverviewProps {
  nodes: readonly GraphNode[];
  isPreviewMode: boolean;
  onOpenSettings: () => void;
}

export function VaultOverview({ nodes, isPreviewMode, onOpenSettings }: VaultOverviewProps) {
  const tierCounts = useMemo(() => {
    const counts = new Map<string, { total: number; locked: number }>();
    for (const tier of PRIVACY_TIERS) {
      counts.set(tier, { total: 0, locked: 0 });
    }
    for (const node of nodes) {
      const entry = counts.get(node.privacy_tier) ?? { total: 0, locked: 0 };
      entry.total += 1;
      if (node.locked) entry.locked += 1;
      counts.set(node.privacy_tier, entry);
    }
    return counts;
  }, [nodes]);

  return (
    <div data-testid="vault-overview" className="space-y-4">
      <section className="card card-white">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="tag text-[10px]">VAULT &amp; PRIVACY TIERS</span>
            <h2 className="mt-2 text-xl font-bold text-nb-black">Zero-Leak Local Sovereignty</h2>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="button button-primary min-h-[44px] px-4 py-2 text-xs uppercase"
          >
            Token Scopes
          </button>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-nb-black">
          {isPreviewMode
            ? 'Preview Mode is active. Connect your Oracle API in Settings to inspect live AES-256-GCM encrypted tiers and Obsidian vault export deltas.'
            : 'Encrypted tiers (`personal_private`, `private_health`, `financial`) are sealed with AES-256-GCM at rest and never routed to free cloud LLMs.'}
        </p>
      </section>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {PRIVACY_TIERS.map((tier) => {
          const meta = PRIVACY_TIER_META[tier];
          const stat = tierCounts.get(tier) ?? { total: 0, locked: 0 };
          const calmSurface =
            tier === 'financial' || tier === 'private_health'
              ? 'card-white'
              : tier === 'personal_private'
                ? 'card-paper'
                : 'card-white';
          return (
            <div key={tier} className={`card card-compact ${calmSurface}`}>
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`tag text-[10px] ${!meta.encryptedAtRest ? 'bg-nb-yellow text-nb-black border-2 border-nb-black' : ''}`}
                >
                  {meta.encryptedAtRest ? 'SEALED · ' : ''}
                  {meta.label}
                </span>
                <span className="font-mono text-xs font-bold text-nb-black">
                  {stat.total} nodes
                </span>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-nb-black">{meta.description}</p>
              {stat.locked > 0 && (
                <p className="mt-2 inline-block border-2 border-nb-black bg-nb-yellow px-2 py-0.5 font-mono text-[10px] font-bold text-nb-black">
                  {stat.locked} sealed (requires tier:{tier})
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
