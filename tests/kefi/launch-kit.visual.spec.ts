import { expectTextFits } from '@dloizides/game-e2e';
import { expectFieldsAligned } from '@dloizides/e2e-helpers';
import { devices, expect, type Locator, type Page } from '@playwright/test';

import { fixtureTenantAvailable, FIXTURE_TENANT_SKIP_REASON } from '../../helpers/kefi/kefiFixtureTenant.js';
import type { LaunchKit, PromoterLinkRow, SocialKit } from '../../helpers/kefi/kefiLaunchKitClient.js';
import {
  dashboardUrl,
  type JsonPatch,
  launchKitScreenUrl,
  launchKitTest as test,
  patchLaunchKitGet,
  runMarker,
} from '../../helpers/kefi/kefiLaunchKitSession.js';
import { isProdTarget } from '../../helpers/target.js';

const MIN_TAP = 44;
const UNUSABLE_PHOTO = 'https://example.invalid/launch-kit-unusable.png';
const ARRANGED_PHONE = '+35799000002';
const SCREENSHOT_OPTIONS = { fullPage: true, maxDiffPixelRatio: 0.01 } as const;

const BUILD_VERSION = /^v[0-9a-f]{7,}$/;

function frameOptions(page: Page, extraMask: Locator[] = []): typeof SCREENSHOT_OPTIONS & { mask: Locator[] } {
  return { ...SCREENSHOT_OPTIONS, mask: [page.getByText(BUILD_VERSION), ...extraMask] };
}

async function openScreen(page: Page, url: string): Promise<void> {
  const response = await page.goto(url);
  expect(response?.status(), `the web app serves ${url}; a 5xx here is the server, not the screen`).toBeLessThan(400);
}

function promoterFrameOptions(page: Page): typeof SCREENSHOT_OPTIONS & { mask: Locator[] } {
  return frameOptions(page, [page.locator('[data-testid$="-row"]'), page.getByTestId('launch-kit-promoters-progress')]);
}

function onlyRows(ids: string[], then: (rows: PromoterLinkRow[]) => PromoterLinkRow[] = (rows) => rows): JsonPatch {
  return (body) => then((body as PromoterLinkRow[]).filter((r) => ids.includes(r.memberExternalId)).sort((a, b) => ids.indexOf(a.memberExternalId) - ids.indexOf(b.memberExternalId)));
}

const { defaultBrowserType: _phoneBrowser, ...PHONE } = devices['Galaxy S5'];
const { defaultBrowserType: _desktopBrowser, ...DESKTOP } = devices['Desktop Chrome'];
void _phoneBrowser;
void _desktopBrowser;

const VIEWPORTS = [
  { name: '360x640', use: { ...PHONE, viewport: { width: 360, height: 640 } }, ac: { s1: 'AC-UI-LK-1', s2: 'AC-UI-LK-5', s3: 'AC-UI-LK-10', s4: 'AC-UI-LK-13', s5: 'AC-UI-LK-18' } },
  { name: '1280x800', use: { ...DESKTOP, viewport: { width: 1280, height: 800 } }, ac: { s1: 'AC-UI-LK-2', s2: 'AC-UI-LK-6', s3: 'AC-UI-LK-11', s4: 'AC-UI-LK-14', s5: 'AC-UI-LK-19' } },
] as const;

async function expectScreenHealthy(page: Page, rootTestId: string, label: string): Promise<void> {
  const root = `[data-testid="${rootTestId}"]`;
  await expect(page.locator(root), `${label}: the screen root renders`).toBeVisible();
  await expectTextFits(page, `${root} *:not([id^="a11y-hint-"])`);
  const smallTaps = await page.locator(`${root} [role="button"], ${root} button, ${root} [role="switch"]`).evaluateAll(
    (els, min) => els
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .map((el) => ({ id: el.getAttribute('data-testid') ?? el.textContent ?? '?', box: el.getBoundingClientRect() }))
      .filter((t) => t.box.width < min || t.box.height < min)
      .map((t) => `${t.id} ${Math.round(t.box.width)}x${Math.round(t.box.height)}`),
    MIN_TAP,
  );
  expect.soft(smallTaps, `${label}: every control is at least ${MIN_TAP}x${MIN_TAP}`).toEqual([]);
}

function allStepsAs(status: 'Done' | 'ToDo'): JsonPatch {
  return (body) => {
    const kit = body as LaunchKit;
    const steps = kit.steps.map((s) => ({ ...s, status, progress: s.progress === null ? null : { ...s.progress, done: status === 'Done' ? s.progress.total : 0 } }));
    return { ...kit, steps, doneCount: status === 'Done' ? kit.totalCount : 0, hidden: false };
  };
}

function firstStepsDone(count: number): JsonPatch {
  return (body) => {
    const kit = body as LaunchKit;
    const steps = kit.steps.map((s, i) => ({ ...s, status: i < count ? 'Done' : 'ToDo' }));
    return { ...kit, steps, doneCount: count, hidden: false };
  };
}

for (const viewport of VIEWPORTS) {
  test.describe(`KEFI-LAUNCH-KIT-1 launch kit look at ${viewport.name}`, () => {
    test.skip(!isProdTarget(), 'kefi runs on prod only; the e2e fixture tenant lives there');
    test.skip(!fixtureTenantAvailable(), FIXTURE_TENANT_SKIP_REASON);
    test.use(viewport.use);

    test.beforeEach(async ({ page }) => {
      await page.addInitScript(() => {
        const original = Storage.prototype.getItem;
        Storage.prototype.getItem = function getItem(key: string) {
          return key.startsWith('__tour-offer-seen:') ? '1' : original.call(this, key);
        };
        document.addEventListener('DOMContentLoaded', () => {
          const style = document.createElement('style');
          style.textContent = '[data-testid="tour-offer"]{display:none!important}';
          document.head.appendChild(style);
        });
      });
    });

    test(`${viewport.ac.s1}, AC-UI-LK-3, AC-UI-LK-4 S1 tile grid in progress, empty and all done, each state fits and matches its frame`, async ({ page, tenant }) => {
      let patch: JsonPatch | null = firstStepsDone(2);
      await patchLaunchKitGet(page, '/launch-kit', () => patch);

      await openScreen(page, dashboardUrl(tenant.eventExternalId));

      await expectScreenHealthy(page, 'launch-kit-grid', `${viewport.ac.s1} in progress`);
      await expect.soft(page.getByTestId('launch-kit-progress'), 'in progress shows 2 of the steps done').toContainText('2');
      await expect.soft(page).toHaveScreenshot(`lk-s1-in-progress-${viewport.name}.png`, frameOptions(page));
      patch = allStepsAs('ToDo');
      await openScreen(page, page.url());
      await expectScreenHealthy(page, 'launch-kit-grid', 'AC-UI-LK-3 empty');
      await expect.soft(page).toHaveScreenshot(`lk-s1-empty-${viewport.name}.png`, frameOptions(page));
      patch = allStepsAs('Done');
      await openScreen(page, page.url());
      await expect.soft(page.getByTestId('launch-kit-done'), 'AC-UI-LK-4 all done collapses to one line').toBeVisible();
      await expect.soft(page.getByTestId('launch-kit-hide'), 'AC-UI-LK-4 all done offers Hide').toBeVisible();
      await expect.soft(page.getByTestId('launch-kit-grid'), 'AC-UI-LK-4 the grid is gone when all is done').toHaveCount(0);
      await expect.soft(page).toHaveScreenshot(`lk-s1-done-${viewport.name}.png`, frameOptions(page));
    });

    test(`${viewport.ac.s2}, AC-UI-LK-8, AC-UI-LK-9 S2 image kit ready, error and empty, each state fits and matches its frame`, async ({ page, tenant }) => {
      let patch: JsonPatch | null = null;
      await patchLaunchKitGet(page, '/launch-kit/social-images', () => patch);

      await openScreen(page, launchKitScreenUrl(tenant.eventExternalId, 'images'));

      await expectScreenHealthy(page, 'kefi-launch-kit-images-page', `${viewport.ac.s2} ready`);
      await expect.soft(page.locator('[data-testid^="launch-kit-image-"][data-testid$="-frame"]'), 'ready shows 5 frames').toHaveCount(5);
      await expect.soft(page.getByTestId('launch-kit-images-download-all'), 'ready enables Download all').toBeEnabled();
      await expect.soft(page).toHaveScreenshot(`lk-s2-ready-${viewport.name}.png`, frameOptions(page));
      patch = (body) => ({ ...(body as SocialKit), photos: [UNUSABLE_PHOTO] });
      await openScreen(page, page.url());
      await expect.soft(page.locator('[data-testid^="launch-kit-image-"][data-testid$="-retry"]').first(), 'AC-UI-LK-8 a failed image offers Try again').toBeVisible();
      await expect.soft(page.locator('[data-testid^="launch-kit-image-"][data-testid$="-upload"]').first(), 'AC-UI-LK-8 a failed image offers Upload photo').toBeVisible();
      await expectScreenHealthy(page, 'kefi-launch-kit-images-page', 'AC-UI-LK-8 error');
      await expect.soft(page).toHaveScreenshot(`lk-s2-error-${viewport.name}.png`, frameOptions(page));
      patch = (body) => ({ ...(body as SocialKit), photos: [] });
      await openScreen(page, page.url());
      await expect.soft(page.getByTestId('launch-kit-images-no-photos'), 'AC-UI-LK-9 no photos shows the note').toBeVisible();
      await expect.soft(page.getByTestId('launch-kit-images-add-photos'), 'AC-UI-LK-9 the note offers Add photos').toBeVisible();
      await expect.soft(page).toHaveScreenshot(`lk-s2-empty-${viewport.name}.png`, frameOptions(page));
    });

    test(`${viewport.ac.s3}, AC-UI-LK-12 S3 captions filled and missing data, each state fits and matches its frame`, async ({ page, tenant }) => {
      let patch: JsonPatch | null = null;
      await patchLaunchKitGet(page, '/launch-kit/captions', () => patch);

      await openScreen(page, launchKitScreenUrl(tenant.eventExternalId, 'captions'));

      await expectScreenHealthy(page, 'kefi-launch-kit-captions-page', `${viewport.ac.s3} filled`);
      await expect.soft(page.getByTestId('launch-kit-captions-stepper'), 'filled shows the moment pager').toBeVisible();
      await expect.soft(page.locator('[data-testid^="launch-kit-caption-"][data-testid$="-text"]').first(), 'filled shows the caption text').not.toBeEmpty();
      await expect.soft(page).toHaveScreenshot(`lk-s3-filled-${viewport.name}.png`, frameOptions(page));
      patch = (body) => {
        const set = body as { moments: Array<Record<string, unknown> & { channels: Array<Record<string, unknown>> }> };
        const [first, ...rest] = set.moments;
        const disabled = { ...first, status: 'Disabled', reason: 'SetEarlyBirdDate', channels: first.channels.map((c) => ({ ...c, text: null })) };
        return { ...set, moments: [disabled, ...rest] };
      };
      await openScreen(page, page.url());
      await expect.soft(page.locator('[data-testid^="launch-kit-caption-"][data-testid$="-set-date"]').first(), 'AC-UI-LK-12 a moment without its date offers Set early bird date').toBeVisible();
      await expectScreenHealthy(page, 'kefi-launch-kit-captions-page', 'AC-UI-LK-12 missing data');
      await expect.soft(page).toHaveScreenshot(`lk-s3-missing-${viewport.name}.png`, frameOptions(page));
    });

    test(`${viewport.ac.s4}, AC-UI-LK-15, AC-UI-LK-16, AC-UI-LK-17 S4 promoter links partly sent, empty, error and all sent, each state fits and matches its frame`, async ({ page, kitApi, tenant }) => {
      const marker = runMarker();
      const sent = await kitApi.createPromoter({ name: `${marker} sent`, role: 'teacher', phone: ARRANGED_PHONE });
      const unsent = await kitApi.createPromoter({ name: `${marker} unsent`, role: 'ambassador', email: 'launch-kit@example.invalid' });
      const noContact = await kitApi.createPromoter({ name: `${marker} nocontact`, role: 'ambassador' });
      try {
        await kitApi.markWhatsAppSent(sent.externalId);
        const ownIds = [sent.externalId, unsent.externalId, noContact.externalId];
        let patch: JsonPatch | null = onlyRows(ownIds);
        await patchLaunchKitGet(page, '/launch-kit/promoter-links', () => patch);
        await page.route((url) => url.pathname.endsWith(`/${unsent.externalId}/email`), (route) => route.fulfill({ json: { outcome: 'Failed' } }));

        await openScreen(page, launchKitScreenUrl(tenant.eventExternalId, 'promoters'));

        await expectScreenHealthy(page, 'kefi-launch-kit-promoters-page', `${viewport.ac.s4} partly sent`);
        for (const part of ['whatsapp', 'their-page']) {
          await expect.soft(page.getByTestId(`launch-kit-promoter-${sent.externalId}-${part}`), `partly sent: the phone row offers ${part}`).toBeVisible();
        }
        await expect.soft(page.getByTestId(`launch-kit-promoter-${sent.externalId}-status`), 'partly sent: the sent row reads Sent').toHaveText('Sent');
        await expect.soft(page).toHaveScreenshot(`lk-s4-partly-${viewport.name}.png`, promoterFrameOptions(page));
        await page.getByTestId(`launch-kit-promoter-${unsent.externalId}-email`).click();
        await expect.soft(page.getByTestId(`launch-kit-promoter-${unsent.externalId}-email-failed`), 'AC-UI-LK-16 a failed email says so on the row').toBeVisible();
        await expect.soft(page.getByTestId(`launch-kit-promoter-${noContact.externalId}-no-contact`), 'AC-UI-LK-16 a row without phone or email says which is missing').toBeVisible();
        await page.evaluate(() => document.querySelectorAll('*').forEach((el) => { el.scrollTop = 0; }));
        await expect.soft(page).toHaveScreenshot(`lk-s4-error-${viewport.name}.png`, promoterFrameOptions(page));
        patch = () => [];
        await openScreen(page, page.url());
        await expect.soft(page.getByTestId('launch-kit-promoters-empty'), 'AC-UI-LK-15 no people shows the empty state').toBeVisible();
        await expect.soft(page.getByTestId('launch-kit-promoters-add-people'), 'AC-UI-LK-15 the empty state offers Add people').toBeVisible();
        await expect.soft(page).toHaveScreenshot(`lk-s4-empty-${viewport.name}.png`, promoterFrameOptions(page));
        const sentAt = new Date().toISOString();
        patch = onlyRows(ownIds, (rows) => rows.map((r) => ({ ...r, lastSentAtUtc: sentAt, lastChannel: 'WhatsApp' })));
        await openScreen(page, page.url());
        const rows = page.locator('[data-testid^="launch-kit-promoter-"][data-testid$="-status"]');
        await expect.soft(rows.filter({ hasNotText: 'Sent' }), 'AC-UI-LK-17 every row reads Sent').toHaveCount(0);
        await expectScreenHealthy(page, 'kefi-launch-kit-promoters-page', 'AC-UI-LK-17 all sent');
        await expect.soft(page).toHaveScreenshot(`lk-s4-all-sent-${viewport.name}.png`, promoterFrameOptions(page));
      } finally {
        await kitApi.deletePromoter(sent.externalId);
        await kitApi.deletePromoter(unsent.externalId);
        await kitApi.deletePromoter(noContact.externalId);
      }
    });

    test(`${viewport.ac.s5}, AC-UI-LK-20 S5 profile set-up with ready bio and the done state with one switch per link, fits and matches its frame`, async ({ page, kitApi, tenant }) => {
      await kitApi.saveSocialProfiles('https://www.facebook.com/e2e.kefi.launchkit', 'e2e.kefi.launchkit');
      await kitApi.setVisibility(true, true);

      await openScreen(page, launchKitScreenUrl(tenant.eventExternalId, 'profiles'));

      await expectScreenHealthy(page, 'kefi-launch-kit-profiles-page', `${viewport.ac.s5} profiles`);
      for (const id of ['launch-kit-profiles-bio-facebook', 'launch-kit-profiles-bio-instagram', 'launch-kit-profiles-open-facebook', 'launch-kit-profiles-open-instagram']) {
        await expect.soft(page.getByTestId(id), `${viewport.ac.s5} shows ${id}`).toBeVisible();
      }
      if (viewport.name === '1280x800') await expectFieldsAligned(page, '[data-testid="launch-kit-profiles-row"]');
      await expect.soft(page.getByTestId('launch-kit-profiles-show-facebook'), 'AC-UI-LK-20 one Show on public page switch for Facebook').toBeVisible();
      await expect.soft(page.getByTestId('launch-kit-profiles-show-instagram'), 'AC-UI-LK-20 one Show on public page switch for Instagram').toBeVisible();
      await expect.soft(page).toHaveScreenshot(`lk-s5-done-${viewport.name}.png`, frameOptions(page));
    });
  });
}
