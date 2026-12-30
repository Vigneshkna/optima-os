export interface OptimaMarkProps {
  size?: number;
  className?: string;
}

/** 4-block geometric Neubrutalist mark representing Meetings, Tasks, Ideas, Vault. */
export function OptimaMark({ size = 28, className = '' }: OptimaMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect x="2" y="2" width="13" height="13" fill="#FFEB3B" stroke="#000000" strokeWidth="3" />
      <rect x="17" y="2" width="13" height="13" fill="#4CAF50" stroke="#000000" strokeWidth="3" />
      <rect x="2" y="17" width="13" height="13" fill="#2196F3" stroke="#000000" strokeWidth="3" />
      <rect x="17" y="17" width="13" height="13" fill="#FFFFFF" stroke="#000000" strokeWidth="3" />
    </svg>
  );
}

export interface StatusSquircleProps {
  label: string;
  spinning?: boolean;
  tone?: 'lime' | 'neutral' | 'warn';
}

export function StatusSquircle({ label, tone = 'neutral' }: StatusSquircleProps) {
  const bgClass =
    tone === 'lime'
      ? 'bg-nb-green text-nb-black'
      : tone === 'warn'
        ? 'bg-nb-yellow text-nb-black'
        : 'bg-nb-paper text-nb-black';

  return (
    <span
      className={`inline-flex w-full items-center gap-2 border-3 border-nb-black px-2.5 py-1.5 font-mono text-[10px] font-bold tracking-wider uppercase shadow-[4px_4px_0_#000000] ${bgClass}`}
    >
      <span className="inline-block h-2.5 w-2.5 shrink-0 bg-nb-black" aria-hidden="true" />
      <span className="truncate">{label}</span>
    </span>
  );
}
