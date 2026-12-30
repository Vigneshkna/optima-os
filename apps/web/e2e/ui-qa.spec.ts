import { expect, test, type Page } from '@playwright/test';

interface TapTargetViolation {
  selector: string;
  text: string;
  width: number;
  height: number;
}

interface FontSizeViolation {
  selector: string;
  fontSize: number;
}

interface OverlapViolation {
  container: string;
  a: string;
  b: string;
  overlapPx: { x: number; y: number };
}

interface ShadowClipViolation {
  selector: string;
  parentSelector: string;
  shadowX: number;
  shadowY: number;
  clippedRightBy: number;
  clippedBottomBy: number;
}

function attachErrorCollector(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  return { consoleErrors, pageErrors };
}

async function assertZeroHorizontalOverflow(page: Page, context: string) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    bodyScrollWidth: document.body.scrollWidth,
  }));

  expect(
    metrics.scrollWidth,
    `[${context}] documentElement.scrollWidth (${metrics.scrollWidth}px) > innerWidth (${metrics.innerWidth}px)`,
  ).toBeLessThanOrEqual(metrics.innerWidth);
  expect(
    metrics.bodyScrollWidth,
    `[${context}] body.scrollWidth (${metrics.bodyScrollWidth}px) > innerWidth (${metrics.innerWidth}px)`,
  ).toBeLessThanOrEqual(metrics.innerWidth);
}

async function assertMobileTapTargets(page: Page, context: string, rootSelector = 'body') {
  const violations = await page.evaluate<TapTargetViolation[], string>((rootSel) => {
    const root = document.querySelector(rootSel) ?? document.body;
    const interactive = root.querySelectorAll<HTMLElement>(
      'button, a[href], input:not([type="hidden"]), select, textarea, [role="tab"], [role="button"]',
    );
    const bad: TapTargetViolation[] = [];

    for (const el of interactive) {
      // Skip hidden elements, React Flow internal zoom-scaled viewport/controls/handles, and sr-only nodes.
      if (
        el.closest('.react-flow__viewport') ||
        el.closest('.react-flow__controls') ||
        el.closest('.react-flow__minimap')
      ) {
        continue;
      }
      if (el.classList.contains('react-flow__handle')) continue;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;

      const w = Math.round(rect.width * 10) / 10;
      const h = Math.round(rect.height * 10) / 10;
      if (w < 43.5 || h < 43.5) {
        const idPart = el.id ? `#${el.id}` : '';
        const testId = el.dataset.testid ? `[data-testid="${el.dataset.testid}"]` : '';
        const aria = el.getAttribute('aria-label')
          ? `[aria-label="${el.getAttribute('aria-label')}"]`
          : '';
        bad.push({
          selector: `${el.tagName.toLowerCase()}${idPart}${testId}${aria}`,
          text: (el.innerText || (el.getAttribute('aria-label') ?? '')).trim().slice(0, 40),
          width: w,
          height: h,
        });
      }
    }
    return bad;
  }, rootSelector);

  expect(
    violations,
    `[${context}] Found interactive elements smaller than 44x44px:\n${JSON.stringify(violations, null, 2)}`,
  ).toEqual([]);
}

async function assertMobileInputFontSizes(page: Page, context: string, rootSelector = 'body') {
  const violations = await page.evaluate<FontSizeViolation[], string>((rootSel) => {
    const root = document.querySelector(rootSel) ?? document.body;
    const controls = root.querySelectorAll<HTMLElement>(
      'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), select, textarea',
    );
    const bad: FontSizeViolation[] = [];

    for (const el of controls) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;

      const fontSize = Number.parseFloat(style.fontSize);
      if (Number.isFinite(fontSize) && fontSize < 16) {
        const idPart = el.id ? `#${el.id}` : '';
        bad.push({
          selector: `${el.tagName.toLowerCase()}${idPart}`,
          fontSize,
        });
      }
    }
    return bad;
  }, rootSelector);

  expect(
    violations,
    `[${context}] Found form controls with font-size < 16px (triggers iOS Safari auto-zoom):\n${JSON.stringify(violations, null, 2)}`,
  ).toEqual([]);
}

async function assertNoSiblingCardOverlap(page: Page, context: string) {
  const violations = await page.evaluate<OverlapViolation[]>(() => {
    const grids = document.querySelectorAll<HTMLElement>(
      '[data-testid="qa-kpi-grid"], section[aria-label="Key metrics"], section[aria-label="Domain hub"] > .grid, [data-testid="vault-overview"] .grid',
    );
    const bad: OverlapViolation[] = [];

    for (const grid of grids) {
      const children = Array.from(grid.children).filter(
        (child): child is HTMLElement => child instanceof HTMLElement,
      );
      const rects = children.map((el) => ({
        label: (el.innerText || el.tagName).trim().slice(0, 32).replace(/\s+/g, ' '),
        rect: el.getBoundingClientRect(),
      }));

      for (let i = 0; i < rects.length; i += 1) {
        const a = rects[i];
        if (!a || a.rect.width === 0 || a.rect.height === 0) continue;
        for (let j = i + 1; j < rects.length; j += 1) {
          const b = rects[j];
          if (!b || b.rect.width === 0 || b.rect.height === 0) continue;
          const overlapX =
            Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
          const overlapY =
            Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
          if (overlapX > 1 && overlapY > 1) {
            bad.push({
              container: grid.getAttribute('aria-label') ?? grid.dataset.testid ?? grid.className,
              a: a.label,
              b: b.label,
              overlapPx: { x: Math.round(overlapX), y: Math.round(overlapY) },
            });
          }
        }
      }
    }
    return bad;
  });

  expect(
    violations,
    `[${context}] Found overlapping sibling cards/tiles:\n${JSON.stringify(violations, null, 2)}`,
  ).toEqual([]);
}

async function assertNoClippedShadows(page: Page, context: string) {
  const violations = await page.evaluate<ShadowClipViolation[]>(() => {
    const shadowed = document.querySelectorAll<HTMLElement>('.card, .button, .button-primary');
    const bad: ShadowClipViolation[] = [];

    for (const el of shadowed) {
      if (el.closest('.react-flow')) continue;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;

      const shadowMatch = /(\d+(?:\.\d+)?)px\s+(\d+(?:\.\d+)?)px\s+0px/.exec(style.boxShadow);
      if (!shadowMatch) continue;
      const shadowX = Number.parseFloat(shadowMatch[1] ?? '0');
      const shadowY = Number.parseFloat(shadowMatch[2] ?? '0');
      if (shadowX === 0 && shadowY === 0) continue;

      let parent = el.parentElement;
      while (parent && parent !== document.body && parent !== document.documentElement) {
        const pStyle = window.getComputedStyle(parent);
        const clipsX = pStyle.overflowX === 'hidden' || pStyle.overflowX === 'clip';
        const clipsY = pStyle.overflowY === 'hidden' || pStyle.overflowY === 'clip';
        if (clipsX || clipsY) {
          const pRect = parent.getBoundingClientRect();
          const clippedRightBy = clipsX
            ? Math.max(0, Math.round(rect.right + shadowX - pRect.right))
            : 0;
          const clippedBottomBy = clipsY
            ? Math.max(0, Math.round(rect.bottom + shadowY - pRect.bottom))
            : 0;
          if (clippedRightBy > 1 || clippedBottomBy > 1) {
            bad.push({
              selector: `${el.tagName.toLowerCase()}.${el.className.split(/\s+/).slice(0, 2).join('.')}`,
              parentSelector: `${parent.tagName.toLowerCase()}.${parent.className.split(/\s+/).slice(0, 2).join('.')}`,
              shadowX,
              shadowY,
              clippedRightBy,
              clippedBottomBy,
            });
          }
          break;
        }
        parent = parent.parentElement;
      }
    }
    return bad;
  });

  expect(
    violations,
    `[${context}] Found Neubrutalist offset shadows clipped by overflow:hidden:\n${JSON.stringify(violations, null, 2)}`,
  ).toEqual([]);
}

async function assertBottomDockClearsContent(page: Page, context: string) {
  const dock = page.getByTestId('mobile-bottom-dock');
  if ((await dock.count()) === 0) return;

  // Scroll to the very bottom of the page and ensure main's bottom padding clears the fixed dock.
  const result = await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    const dockEl = document.querySelector<HTMLElement>('[data-testid="mobile-bottom-dock"]');
    const mainEl = document.querySelector<HTMLElement>('main');
    if (!dockEl || !mainEl) return null;
    const dockRect = dockEl.getBoundingClientRect();
    const lastSection = mainEl.lastElementChild;
    const mainPaddingBottom = Number.parseFloat(window.getComputedStyle(mainEl).paddingBottom);
    const lastRect = lastSection
      ? lastSection.getBoundingClientRect()
      : mainEl.getBoundingClientRect();
    return {
      dockHeight: Math.round(dockRect.height),
      dockTop: Math.round(dockRect.top),
      mainPaddingBottom: Math.round(mainPaddingBottom),
      lastBottom: Math.round(lastRect.bottom),
    };
  });

  expect(result, `[${context}] Expected mobile bottom dock and main element`).not.toBeNull();
  if (result) {
    expect(
      result.mainPaddingBottom,
      `[${context}] main padding-bottom (${result.mainPaddingBottom}px) must exceed fixed bottom dock height (${result.dockHeight}px)`,
    ).toBeGreaterThanOrEqual(result.dockHeight);
  }
}

test.describe('Optima OS Cross-Browser UI & Geometry QA', () => {
  test('Root app (/) geometry, tap targets, input font sizes, and open drawers/modals', async ({
    page,
  }, testInfo) => {
    const isMobileProject = testInfo.project.name === 'iphone-17-webkit';
    const errors = attachErrorCollector(page);

    await page.goto('/');
    await page.waitForLoadState('networkidle');

    if (isMobileProject) {
      await expect(page.getByTestId('mobile-workspace')).toBeVisible();
      await assertZeroHorizontalOverflow(page, '/ mobile hub');
      await assertMobileTapTargets(page, '/ mobile hub');
      await assertMobileInputFontSizes(page, '/ mobile hub');
      await assertNoSiblingCardOverlap(page, '/ mobile hub');
      await assertNoClippedShadows(page, '/ mobile hub');
      await assertBottomDockClearsContent(page, '/ mobile hub');

      // Check Pulse tab
      await page.getByTestId('mobile-bottom-dock').getByRole('button', { name: 'Pulse' }).click();
      await expect(page.getByTestId('pulse-journal-view')).toBeVisible();
      await assertZeroHorizontalOverflow(page, '/ mobile pulse');
      await assertMobileTapTargets(page, '/ mobile pulse');
      await assertBottomDockClearsContent(page, '/ mobile pulse');

      // Open Node Detail Drawer (overlay) from a journal entry
      await page
        .getByTestId('pulse-journal-view')
        .getByRole('button', { name: /Architecture & PWA Sync/i })
        .click();
      await expect(page.getByTestId('node-detail-drawer')).toBeVisible();
      await assertZeroHorizontalOverflow(page, '/ mobile node detail drawer');
      await assertMobileTapTargets(
        page,
        '/ mobile node detail drawer',
        '[data-testid="node-detail-drawer"]',
      );
      await assertMobileInputFontSizes(
        page,
        '/ mobile node detail drawer',
        '[data-testid="node-detail-drawer"]',
      );

      // Open Speaker Rename Modal from Node Detail Drawer
      await page
        .getByTestId('node-detail-drawer')
        .getByRole('button', { name: /Rename Speaker 1/i })
        .click();
      await expect(page.getByTestId('speaker-rename-modal')).toBeVisible();
      await assertZeroHorizontalOverflow(page, '/ mobile speaker rename modal');
      await assertMobileTapTargets(
        page,
        '/ mobile speaker rename modal',
        '[data-testid="speaker-rename-modal"]',
      );
      await assertMobileInputFontSizes(
        page,
        '/ mobile speaker rename modal',
        '[data-testid="speaker-rename-modal"]',
      );
      await page
        .getByTestId('speaker-rename-modal')
        .getByRole('button', { name: /Cancel/i })
        .first()
        .click();
      await page
        .getByTestId('node-detail-drawer')
        .getByRole('button', { name: /Close node details/i })
        .click();

      // Check Graph tab
      await page.getByTestId('mobile-bottom-dock').getByRole('button', { name: 'Graph' }).click();
      await expect(page.getByTestId('node-graph-canvas')).toBeVisible();
      await assertZeroHorizontalOverflow(page, '/ mobile graph');
      await assertMobileTapTargets(page, '/ mobile graph');
      await assertMobileInputFontSizes(page, '/ mobile graph');

      // Check Vault tab
      await page.getByTestId('mobile-bottom-dock').getByRole('button', { name: 'Vault' }).click();
      await expect(page.getByTestId('vault-overview')).toBeVisible();
      await assertZeroHorizontalOverflow(page, '/ mobile vault');
      await assertMobileTapTargets(page, '/ mobile vault');
      await assertNoSiblingCardOverlap(page, '/ mobile vault');

      // Open Quick Capture Drawer
      await page
        .getByTestId('mobile-bottom-dock')
        .getByRole('button', { name: 'Quick capture' })
        .click();
      await expect(page.getByTestId('quick-capture-drawer')).toBeVisible();
      await assertZeroHorizontalOverflow(page, '/ mobile quick capture');
      await assertMobileTapTargets(
        page,
        '/ mobile quick capture',
        '[data-testid="quick-capture-drawer"]',
      );
      await assertMobileInputFontSizes(
        page,
        '/ mobile quick capture',
        '[data-testid="quick-capture-drawer"]',
      );
      await page
        .getByTestId('quick-capture-drawer')
        .getByRole('button', { name: /Close quick capture/i })
        .click();

      // Open Settings Drawer
      await page.getByRole('button', { name: 'Settings' }).click();
      await expect(page.getByTestId('settings-drawer')).toBeVisible();
      await assertZeroHorizontalOverflow(page, '/ mobile settings');
      await assertMobileTapTargets(page, '/ mobile settings', '[data-testid="settings-drawer"]');
      await assertMobileInputFontSizes(
        page,
        '/ mobile settings',
        '[data-testid="settings-drawer"]',
      );
      await page
        .getByTestId('settings-drawer')
        .getByRole('button', { name: /Close settings/i })
        .click();
    } else {
      await expect(page.getByTestId('desktop-workspace')).toBeVisible();
      await assertZeroHorizontalOverflow(page, `/ desktop (${testInfo.project.name})`);
      await assertNoSiblingCardOverlap(page, `/ desktop (${testInfo.project.name})`);
      await assertNoClippedShadows(page, `/ desktop (${testInfo.project.name})`);

      // Open Quick Capture & Settings drawers on desktop
      await page.getByRole('button', { name: '+ Capture' }).click();
      await expect(page.getByTestId('quick-capture-drawer')).toBeVisible();
      await assertZeroHorizontalOverflow(
        page,
        `/ desktop quick capture (${testInfo.project.name})`,
      );
      await page
        .getByTestId('quick-capture-drawer')
        .getByRole('button', { name: /Close quick capture/i })
        .click();

      await page.getByRole('button', { name: 'Settings' }).click();
      await expect(page.getByTestId('settings-drawer')).toBeVisible();
      await assertZeroHorizontalOverflow(page, `/ desktop settings (${testInfo.project.name})`);
      await page
        .getByTestId('settings-drawer')
        .getByRole('button', { name: /Close settings/i })
        .click();

      // Also verify 1280x832 compact MacBook Air M2 viewport on Firefox
      if (testInfo.project.name === 'mba-m2-firefox') {
        await page.setViewportSize({ width: 1280, height: 832 });
        await assertZeroHorizontalOverflow(page, '/ desktop firefox 1280x832');
        await assertNoSiblingCardOverlap(page, '/ desktop firefox 1280x832');
        await assertNoClippedShadows(page, '/ desktop firefox 1280x832');
      }
    }

    expect(errors.consoleErrors, 'Console errors detected on /').toEqual([]);
    expect(errors.pageErrors, 'Uncaught page errors detected on /').toEqual([]);
  });

  test('Dev-only /__qa workbench stress states, ruler overlay, and drawers', async ({
    page,
  }, testInfo) => {
    const isMobileProject = testInfo.project.name === 'iphone-17-webkit';
    const errors = attachErrorCollector(page);

    await page.goto('/__qa');
    await expect(page.getByTestId('qa-workbench')).toBeVisible();

    // Verify QA Ruler Overlay toggle works
    await page.getByTestId('qa-ruler-toggle').click();
    await expect(page.getByTestId('qa-ruler-overlay')).toBeVisible();
    await page.getByTestId('qa-ruler-toggle').click();
    await expect(page.getByTestId('qa-ruler-overlay')).toHaveCount(0);

    // Cycle through key stress states including Extra-Long Unbroken Text / SHA-256 and Locked Tier
    for (const state of [
      'default',
      'long',
      'empty',
      'loading',
      'error',
      'locked',
      'focus',
    ] as const) {
      await page.getByTestId(`qa-stress-${state}`).click();
      await assertZeroHorizontalOverflow(page, `/__qa [${state}] (${testInfo.project.name})`);
      await assertNoSiblingCardOverlap(page, `/__qa [${state}] (${testInfo.project.name})`);
      await assertNoClippedShadows(page, `/__qa [${state}] (${testInfo.project.name})`);
      if (isMobileProject && (state === 'default' || state === 'long')) {
        await assertMobileTapTargets(page, `/__qa [${state}]`);
        await assertMobileInputFontSizes(page, `/__qa [${state}]`);
      }
    }

    // Reset to default and verify all 3 modal/drawer launchers on /__qa
    await page.getByTestId('qa-stress-default').click();

    await page.getByTestId('qa-open-speaker-modal').click();
    await expect(page.getByTestId('speaker-rename-modal')).toBeVisible();
    await assertZeroHorizontalOverflow(page, `/__qa speaker modal (${testInfo.project.name})`);
    await page
      .getByTestId('speaker-rename-modal')
      .getByRole('button', { name: /Cancel/i })
      .first()
      .click();

    await page.getByTestId('qa-open-capture-drawer').click();
    await expect(page.getByTestId('quick-capture-drawer')).toBeVisible();
    await assertZeroHorizontalOverflow(page, `/__qa capture drawer (${testInfo.project.name})`);
    await page
      .getByTestId('quick-capture-drawer')
      .getByRole('button', { name: /Close quick capture/i })
      .click();

    await page.getByTestId('qa-open-settings-drawer').click();
    await expect(page.getByTestId('settings-drawer')).toBeVisible();
    await assertZeroHorizontalOverflow(page, `/__qa settings drawer (${testInfo.project.name})`);
    await page
      .getByTestId('settings-drawer')
      .getByRole('button', { name: /Close settings/i })
      .click();

    if (testInfo.project.name === 'mba-m2-firefox') {
      await page.setViewportSize({ width: 1280, height: 832 });
      await assertZeroHorizontalOverflow(page, '/__qa firefox 1280x832');
      await assertNoSiblingCardOverlap(page, '/__qa firefox 1280x832');
    }

    expect(errors.consoleErrors, 'Console errors detected on /__qa').toEqual([]);
    expect(errors.pageErrors, 'Uncaught page errors detected on /__qa').toEqual([]);
  });
});
