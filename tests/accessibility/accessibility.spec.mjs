import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { openArtifact } from '../helpers/app-fixture.mjs';

const wcagTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function expectNoViolations(page, context) {
  const result = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  expect(result.violations.map(violation => ({
    id: violation.id,
    impact: violation.impact,
    nodes: violation.nodes.map(node => node.target)
  })), context).toEqual([]);
}

test('initial responsive application and route state meet automated WCAG 2.2 AA checks', async ({ page }) => {
  await openArtifact(page);
  await expectNoViolations(page, 'initial application');

  await page.getByRole('button', { name: 'Plan a ride' }).click();
  await page.evaluate(() => {
    handleRouteClick([103.7859, 1.4370]);
    handleRouteClick([103.9040, 1.4043]);
  });
  await expect(page.locator('#rtDirs')).toBeVisible();
  await expectNoViolations(page, 'route directions');
});

test('multi-stop planner rows meet WCAG 2.2 AA checks, with labelled, large-enough stop controls', async ({ page }) => {
  await openArtifact(page);
  await page.getByRole('button', { name: 'Plan a ride' }).click();
  await page.evaluate(() => { handleRouteClick([103.7859, 1.4370]); handleRouteClick([103.86283, 1.28569]); });
  await expect(page.locator('#rtDirs')).toBeVisible();
  await page.getByRole('button', { name: 'Add stop' }).click();
  await expect(page.locator('#rtHint')).toHaveAttribute('role', 'status');   // the next step is announced, not only shown
  await expect(page.locator('#rtHint')).toContainText('Set the new destination');
  await page.evaluate(() => handleRouteClick([103.9040, 1.4043]));
  await expect(page.locator('#rtDirs .rt-step-stop')).toBeVisible();
  await expectNoViolations(page, 'multi-stop route');
  await expect(page.getByRole('searchbox', { name: 'Stop 1: search a park, MRT station or postcode' })).toHaveValue('Dropped pin');
  for (const name of ['Move stop 1 earlier', 'Move stop 1 later', 'Remove stop 1']) {   // same scope as the target-size test below
    const control = page.getByRole('button', { name });
    await expect(control).toHaveCount(1);
    const box = await control.boundingBox();
    expect(box.width, `${name} width`).toBeGreaterThanOrEqual(24);
    expect(box.height, `${name} height`).toBeGreaterThanOrEqual(24);
  }
  await expect(page.getByRole('img', { name: 'Stop 1 marker — drag to move' })).toHaveCount(1);
});

test('the Layers panel with the NParks MTB row and its closures link meets WCAG 2.2 AA checks in light and dark', async ({ page }) => {
  await openArtifact(page);
  if (await page.locator('#legend').evaluate(el => el.classList.contains('collapsed'))) await page.locator('#lgHead').click();
  const link = page.getByRole('link', { name: /Designated · check closures/ });
  await expect(link).toBeVisible();
  await page.getByRole('button', { name: 'Toggle mountain bike trails' }).click();
  await expectNoViolations(page, 'Layers panel, MTB on (light)');
  await page.locator('#themeBtn').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expectNoViolations(page, 'Layers panel, MTB on (dark)');
});

test('modal focus is contained, closed dialogs are inert, and focus returns to the opener', async ({ page }) => {
  await openArtifact(page);
  const opener = page.getByRole('button', { name: 'About this map' });
  const dialog = page.getByRole('dialog', { name: 'About Cycling Buddy SG' });
  await expect(page.locator('#sheet')).toHaveAttribute('aria-hidden', 'true');
  await opener.click();
  await expect(dialog).toBeVisible();
  await expect(page.locator('#sheet')).toHaveAttribute('aria-hidden', 'false');
  await expect(page.getByRole('button', { name: 'Close' }).first()).toBeFocused();
  await expectNoViolations(page, 'open About dialog');
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('#sheet').getByRole('link', { name: 'Lin Jiaen' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#sheet')).toHaveAttribute('aria-hidden', 'true');
  await expect(opener).toBeFocused();
});

test('physical screen-reader toggle labels use referenced native text and decorative icons', async ({ page }) => {
  await openArtifact(page);
  await page.evaluate(() => { navActive = true; updateFabStack(); });   // the compass FAB is GO-only — reveal it to read its label
  const controls = [
    { id: 'wxBtn', labelId: 'wxBtnLabel', name: 'Rain zones', icon: 'svg' },
    {
      id: 'headingBtn', labelId: 'headingBtnLabel',
      name: "Face direction — rotate map to the way you're heading", icon: '.needle'
    }
  ];
  for (const { id, labelId, name, icon } of controls) {
    const control = page.locator(`#${id}`);
    await expect(control).toHaveAttribute('aria-labelledby', labelId);
    await expect(control).toHaveAccessibleName(name);
    await expect(page.locator(`#${labelId}`)).toHaveClass(/sr-only/);
    await expect(control.locator(icon).first()).toHaveAttribute('aria-hidden', 'true');
  }
});

test('visible first-party controls meet WCAG 2.2 minimum target size', async ({ page }) => {
  await openArtifact(page);
  const controls = page.locator('#app button:visible, #app [role="button"]:visible');
  const count = await controls.count();
  expect(count).toBeGreaterThan(10);
  for (let index = 0; index < count; index += 1) {
    const control = controls.nth(index);
    const box = await control.boundingBox();
    const label = await control.evaluate(element => element.id
      ? `#${element.id}`
      : `${element.tagName.toLowerCase()}.${[...element.classList].join('.')}`);
    expect(box, `${label} has a box`).not.toBeNull();
    expect(box.width, `${label} width`).toBeGreaterThanOrEqual(24);
    expect(box.height, `${label} height`).toBeGreaterThanOrEqual(24);
  }
});

test('the What we collect page meets automated WCAG 2.2 AA checks in light and dark, with large-enough header targets', async ({ page }) => {
  for (const theme of ['light', 'dark']) {
    await page.addInitScript(value => { try { localStorage.setItem('theme', value); } catch {} }, theme);
    await page.goto('/what-we-collect.html', { waitUntil: 'load' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expectNoViolations(page, `What we collect (${theme})`);
  }
  for (const control of [page.locator('header a.iconbtn'), page.locator('header a.wc-lang')]) {
    const box = await control.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(24);
    expect(box.height).toBeGreaterThanOrEqual(24);
  }
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Back to the map' }).first()).toBeFocused();
});

test('reduced-motion preference removes first-party animation and transition duration', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openArtifact(page);
  const durations = await page.evaluate(() => {
    const selectors = ['#sheet', '#toast', '.live-dot', '.fab', '.lg-body'];
    return selectors.map(selector => {
      const style = getComputedStyle(document.querySelector(selector));
      const seconds = value => Math.max(...value.split(',').map(part => Number.parseFloat(part) || 0));
      return { selector, transition: seconds(style.transitionDuration), animation: seconds(style.animationDuration) };
    });
  });
  for (const item of durations) {
    expect(item.transition, `${item.selector} transition`).toBeLessThanOrEqual(0.001);
    expect(item.animation, `${item.selector} animation`).toBeLessThanOrEqual(0.001);
  }
});
