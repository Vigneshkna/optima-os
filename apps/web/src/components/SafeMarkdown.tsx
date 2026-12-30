import type { ReactNode } from 'react';

export interface SafeMarkdownProps {
  content: string;
  className?: string;
}

const INLINE_TOKEN_RE = /(\*\*[^*]+\*\*|`[^`]+`|\[\[[^\]]+\]\])/g;

function renderInline(text: string): ReactNode[] {
  const parts = text.split(INLINE_TOKEN_RE);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-bold text-nb-black">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="break-all border-2 border-nb-black bg-nb-paper px-1.5 py-0.5 font-mono text-[0.82em] font-bold text-nb-black"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('[[') && part.endsWith(']]') && part.length > 4) {
      return (
        <span
          key={idx}
          className="highlight inline-flex items-center border-2 border-nb-black font-mono text-[0.82em] font-bold"
        >
          {part.slice(2, -2)}
        </span>
      );
    }
    return part;
  });
}

/**
 * Pure React Markdown renderer using standard JSX nodes only.
 * Any raw HTML tags in user/AI content are escaped automatically by React text nodes.
 */
export function SafeMarkdown({ content, className = '' }: SafeMarkdownProps) {
  const lines = content.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let listItems: string[] = [];

  const flushList = (keyPrefix: string) => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={`${keyPrefix}-ul`} className="space-y-1.5 pl-4 text-sm text-nb-black">
        {listItems.map((item, idx) => (
          <li key={idx} className="relative pl-2">
            <span aria-hidden="true" className="absolute top-2 -left-2.5 h-2 w-2 bg-nb-black" />
            {renderInline(item)}
          </li>
        ))}
      </ul>,
    );
    listItems = [];
  };

  lines.forEach((rawLine, index) => {
    const line = rawLine.trim();
    if (line === '') {
      flushList(`empty-${index}`);
      return;
    }

    if (line.startsWith('- ') || line.startsWith('* ')) {
      listItems.push(line.slice(2).trim());
      return;
    }

    flushList(`line-${index}`);

    if (line.startsWith('### ')) {
      blocks.push(
        <h4
          key={`h3-${index}`}
          className="pt-1 text-xs font-bold tracking-wide text-nb-black uppercase"
        >
          <span className="highlight">{renderInline(line.slice(4))}</span>
        </h4>,
      );
      return;
    }
    if (line.startsWith('## ')) {
      blocks.push(
        <h3 key={`h2-${index}`} className="pt-1 text-sm font-bold text-nb-black">
          {renderInline(line.slice(3))}
        </h3>,
      );
      return;
    }
    if (line.startsWith('# ')) {
      blocks.push(
        <h2 key={`h1-${index}`} className="pt-1 text-base font-bold text-nb-black">
          {renderInline(line.slice(2))}
        </h2>,
      );
      return;
    }

    blocks.push(
      <p key={`p-${index}`} className="text-sm leading-relaxed text-nb-black">
        {renderInline(line)}
      </p>,
    );
  });

  flushList('end');

  return (
    <div className={`space-y-2.5 break-words [overflow-wrap:anywhere] ${className}`}>{blocks}</div>
  );
}
