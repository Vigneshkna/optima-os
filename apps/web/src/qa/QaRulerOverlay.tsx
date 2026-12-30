import { useEffect, useState } from 'react';

interface HoverMetrics {
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: string;
}

export interface QaRulerOverlayProps {
  active: boolean;
}

export function QaRulerOverlay({ active }: QaRulerOverlayProps) {
  const [metrics, setMetrics] = useState<HoverMetrics | null>(null);

  useEffect(() => {
    if (!active) {
      setMetrics(null);
      return;
    }

    const onPointerMove = (event: PointerEvent) => {
      const el = document.elementFromPoint(event.clientX, event.clientY);
      if (!(el instanceof HTMLElement) || el.dataset.qaOverlay === 'true') {
        return;
      }
      const rect = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      const classTokens =
        typeof el.className === 'string'
          ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.')
          : '';
      const label = `${el.tagName.toLowerCase()}${classTokens ? `.${classTokens}` : ''}`;
      setMetrics({
        label,
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        fontSize: style.fontSize,
      });
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
    };
  }, [active]);

  if (!active) return null;

  return (
    <div
      data-testid="qa-ruler-overlay"
      data-qa-overlay="true"
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[90]"
      style={{
        backgroundImage:
          'linear-gradient(to right, rgba(33, 150, 243, 0.16) 1px, transparent 1px), linear-gradient(to bottom, rgba(33, 150, 243, 0.16) 1px, transparent 1px)',
        backgroundSize: '8px 8px',
      }}
    >
      {metrics && (
        <>
          <div
            data-qa-overlay="true"
            style={{
              position: 'fixed',
              left: `${metrics.x}px`,
              top: `${metrics.y}px`,
              width: `${metrics.width}px`,
              height: `${metrics.height}px`,
              border: '2px solid #2196F3',
              backgroundColor: 'rgba(33, 150, 243, 0.08)',
            }}
          />
          <div
            data-qa-overlay="true"
            className="fixed right-3 bottom-3 max-w-[calc(100vw-24px)] truncate border-3 border-nb-black bg-nb-yellow px-3 py-1.5 font-mono text-xs font-bold text-nb-black shadow-[4px_4px_0_#000000]"
          >
            <span>{metrics.label}</span>
            <span className="mx-2">|</span>
            <span>
              {metrics.width}×{metrics.height}px
            </span>
            <span className="mx-2">|</span>
            <span>
              ({metrics.x},{metrics.y})
            </span>
            <span className="mx-2">|</span>
            <span>font {metrics.fontSize}</span>
          </div>
        </>
      )}
    </div>
  );
}
