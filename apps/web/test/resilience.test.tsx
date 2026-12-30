import { readFileSync } from 'node:fs';
import path from 'node:path';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type * as XyFlow from '@xyflow/react';
import { App } from '../src/App.tsx';

vi.mock('@xyflow/react', async (importOriginal) => {
  const actual = await importOriginal<typeof XyFlow>();
  return {
    ...actual,
    ReactFlow: () => {
      throw new Error('secret-internal-detail: renderer exploded');
    },
  };
});

describe('graph error boundary', () => {
  it('contains a graph crash, hides internals, and falls back to the Accessible List View', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const user = userEvent.setup();
    render(<App initialViewport="desktop" />);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('The graph view failed to render.');
    expect(document.body).not.toHaveTextContent('secret-internal-detail');
    // The rest of the cockpit (navigation, capture) keeps working.
    expect(screen.getByRole('button', { name: '+ Capture' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Open List View' }));
    expect(screen.getByTestId('accessible-list-view')).toBeInTheDocument();
  });
});

describe('tokens.css cascade layers', () => {
  it('keeps design-system classes inside @layer components so Tailwind utilities can refine them', () => {
    const css = readFileSync(path.resolve(import.meta.dirname, '../src/styles/tokens.css'), 'utf8');
    const start = css.indexOf('@layer components {');
    const end = css.indexOf('\n}\n', start);
    expect(start).toBeGreaterThan(-1);
    const layered = css.slice(start, end);
    const unlayered = css.slice(0, start) + css.slice(end);
    for (const selector of ['.card {', '.tag {', '.button {', '.input {', '.flow-node {']) {
      expect(layered).toContain(selector);
      expect(unlayered).not.toContain(`\n${selector}`);
    }
  });
});
