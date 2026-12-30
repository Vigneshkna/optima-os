import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

class ResizeObserverMock {
  observe() {
    // no-op for jsdom
  }
  unobserve() {
    // no-op for jsdom
  }
  disconnect() {
    // no-op for jsdom
  }
}

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = ResizeObserverMock;
}

if (typeof globalThis.DOMMatrixReadOnly === 'undefined') {
  globalThis.DOMMatrixReadOnly = class DOMMatrixReadOnlyMock {
    m22 = 1;
    m41 = 0;
    m42 = 0;
    constructor(init?: string | number[]) {
      if (Array.isArray(init) && init.length >= 6) {
        this.m22 = init[3] ?? 1;
        this.m41 = init[4] ?? 0;
        this.m42 = init[5] ?? 0;
      }
    }
  } as unknown as typeof DOMMatrixReadOnly;
}

afterEach(() => {
  cleanup();
});
