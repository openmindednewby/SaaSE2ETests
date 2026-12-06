import fs from 'fs';

import { expect, type Download } from '@playwright/test';

import { openEventOps } from '../../helpers/kefi/kefiEventOpsFixture.js';
import { fixtureTenantAvailable, FIXTURE_TENANT_SKIP_REASON } from '../../helpers/kefi/kefiFixtureTenant.js';
import { KefiMailbox, loadAutomationMailboxConfig } from '../../helpers/kefi/kefiMailboxClient.js';
import {
  dashboardUrl,
  launchKitScreenUrl,
  launchKitTest as test,
  pngSize,
  runMarker,
  TILE_SELECTOR,
} from '../../helpers/kefi/kefiLaunchKitSession.js';
import { isProdTarget } from '../../helpers/target.js';

const PROMOTER_LINKS_STEP = 'promoter-links';
const ARRANGED_PHONE = '+35799000001';
const FACEBOOK_PAGE_URL = 'https://www.facebook.com/e2e.kefi.launchkit';
const INSTAGRAM_HANDLE = 'e2e.kefi.launchkit';
const PUBLIC_POLL_MS = 60_000;

test.describe('KEFI-LAUNCH-KIT-1 launch kit on the e2e tenant', () => {
  test.skip(!isProdTarget(), 'kefi runs on prod only; the e2e fixture tenant lives there');
  test.skip(!fixtureTenantAvailable(), FIXTURE_TENANT_SKIP_REASON);

  test('AC-26 with the e2e event, the grid matches the API and Download all saves 5 PNGs at their exact sizes', async ({ page, kitApi, tenant }) => {
    const kit = await kitApi.kit();
    const socialKit = await kitApi.socialKit();
    const expectedSizes = socialKit.formats.map((f) => `${f.width}x${f.height}`).sort();
    const downloads: Download[] = [];
    page.on('download', (d) => downloads.push(d));
    await page.goto(dashboardUrl(tenant.eventExternalId));
    await expect(page.getByTestId('launch-kit-grid'), 'the launch-kit grid is on the event overview').toBeVisible();
    await expect(page.locator(TILE_SELECTOR), 'one tile per step the API returns').toHaveCount(kit.steps.length);
    await page.getByTestId('launch-kit-tile-images').click();
    await expect(page.getByTestId('kefi-launch-kit-images-page'), 'the images tile opens S2').toBeVisible();
    await expect(page.locator('[data-testid^="launch-kit-image-"][data-testid$="-frame"]'), 'S2 shows one frame per format').toHaveCount(socialKit.formats.length);

    await page.getByTestId('launch-kit-images-download-all').click();

    await expect.poll(() => downloads.length, { message: 'Download all saves one file per format' }).toBe(socialKit.formats.length);
    const sizes = await Promise.all(downloads.map(async (d) => {
      const png = fs.readFileSync(await d.path());
      const { width, height } = pngSize(png);
      return `${width}x${height}`;
    }));
    expect(sizes.sort(), 'every PNG has the exact pixel size of its format').toEqual(expectedSizes);
  });

  test('AC-27 with 2 arranged promoters, one emailed from S4 and one marked sent on WhatsApp, S4 shows both sent and S1 progress moves without a reload', async ({ page, kitApi, tenant }) => {
    test.fixme(true, 'AC-27 parked until the automation mailbox password is reset (Q-N5 in the KEFI-LAUNCH-KIT-1 task doc, owner)');
    const mailbox = loadAutomationMailboxConfig();
    const marker = runMarker();
    const emailed = await kitApi.createPromoter({ name: `${marker} emailed`, role: 'teacher', email: mailbox.user });
    const whatsapped = await kitApi.createPromoter({ name: `${marker} whatsapp`, role: 'ambassador', phone: ARRANGED_PHONE });
    try {
      await kitApi.markWhatsAppSent(whatsapped.externalId);
      const before = await kitApi.stepProgress(PROMOTER_LINKS_STEP);
      const emailedRow = (await kitApi.promoterLinks()).find((r) => r.memberExternalId === emailed.externalId);
      await page.goto(dashboardUrl(tenant.eventExternalId));
      await page.evaluate(() => { (window as unknown as Record<string, number>).launchKitSameDocument = 1; });
      const tileDetail = page.getByTestId(`launch-kit-tile-${PROMOTER_LINKS_STEP}-detail`);
      await expect(tileDetail, 'S1 shows the API progress before the send').toContainText(`${before.done} of ${before.total}`);
      await page.getByTestId(`launch-kit-tile-${PROMOTER_LINKS_STEP}`).click();
      const emailResponse = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(`/${emailed.externalId}/email`));

      await page.getByTestId(`launch-kit-promoter-${emailed.externalId}-email`).click();

      expect((await emailResponse).status(), 'the email send is accepted').toBe(200);
      await expect.soft(page.getByTestId(`launch-kit-promoter-${emailed.externalId}-status`), 'the emailed row reads Sent').toHaveText('Sent');
      await expect.soft(page.getByTestId(`launch-kit-promoter-${whatsapped.externalId}-status`), 'the WhatsApp row reads Sent').toHaveText('Sent');
      const mail = await new KefiMailbox(mailbox).waitForMessageTo(mailbox.user, { preferNewest: true });
      expect.soft(mail.bodyText, 'the mail carries the promoter personal page').toContain(emailedRow?.ledgerUrl ?? 'ledger url missing on the row');
      await page.getByTestId('launch-kit-back').click();
      const after = await kitApi.stepProgress(PROMOTER_LINKS_STEP);
      expect.soft(after.done, 'the email raised promoter-links progress by one').toBe(before.done + 1);
      await expect(tileDetail, 'S1 shows the new progress').toContainText(`${after.done} of ${after.total}`);
      expect(await page.evaluate(() => (window as unknown as Record<string, number>).launchKitSameDocument), 'the page was not reloaded').toBe(1);
    } finally {
      await kitApi.deletePromoter(emailed.externalId);
      await kitApi.deletePromoter(whatsapped.externalId);
    }
  });

  test('AC-28 with a sent personal link, the promoter ledger page lists only their own referral', async ({ page, kitApi }) => {
    const ops = await openEventOps();
    const marker = runMarker();
    const own = await kitApi.createPromoter({ name: `${marker} own`, role: 'teacher', phone: ARRANGED_PHONE });
    const other = await kitApi.createPromoter({ name: `${marker} other`, role: 'teacher', phone: ARRANGED_PHONE });
    try {
      const ownReferral = await ops.importAttendee({ name: 'E2E', surname: `${marker}-own-ref`, email: `${marker}-own-ref@e2e-kefi.invalid`, passCode: 'FULL', referredBy: own.name });
      const otherReferral = await ops.importAttendee({ name: 'E2E', surname: `${marker}-other-ref`, email: `${marker}-other-ref@e2e-kefi.invalid`, passCode: 'FULL', referredBy: other.name });
      await kitApi.ensurePersonalLink(own.externalId);
      await kitApi.markWhatsAppSent(own.externalId);
      const ownRow = (await kitApi.promoterLinks()).find((r) => r.memberExternalId === own.externalId);
      expect(ownRow?.ledgerUrl, 'the sent row carries a personal page URL').toBeTruthy();

      await page.goto(ownRow?.ledgerUrl ?? 'about:blank');

      await expect(page.getByText(ownReferral.surname), 'the own referral is listed').toBeVisible();
      await expect(page.getByText(otherReferral.surname), 'another promoter referral is not listed').toHaveCount(0);
    } finally {
      await ops.cleanup();
      await kitApi.deletePromoter(own.externalId);
      await kitApi.deletePromoter(other.externalId);
    }
  });

  test('AC-34 with launch-kit FB and IG links, hiding then showing Instagram in S5 removes then restores it on the public page while Facebook stays', async ({ page, kitApi, tenant }) => {
    await kitApi.saveSocialProfiles(FACEBOOK_PAGE_URL, INSTAGRAM_HANDLE);
    await kitApi.setVisibility(true, true);
    await page.goto(launchKitScreenUrl(tenant.eventExternalId, 'profiles'));
    const instagramSwitch = page.getByTestId('launch-kit-profiles-show-instagram');
    const visibilitySaved = (): Promise<unknown> => page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith('/social-profiles/visibility') && r.ok());

    await test.step('hide Instagram', async () => {
      const saved = visibilitySaved();
      await instagramSwitch.click();
      await saved;
    });

    await expect.poll(() => kitApi.publicLandingJson(tenant.slug), { message: 'the public page drops the Instagram link', timeout: PUBLIC_POLL_MS }).not.toContain(INSTAGRAM_HANDLE);
    expect.soft(await kitApi.publicLandingJson(tenant.slug), 'the Facebook link stays while Instagram is hidden').toContain('facebook.com/e2e.kefi.launchkit');
    await test.step('show Instagram again', async () => {
      const saved = visibilitySaved();
      await instagramSwitch.click();
      await saved;
    });
    await expect.poll(() => kitApi.publicLandingJson(tenant.slug), { message: 'the public page shows the Instagram link again', timeout: PUBLIC_POLL_MS }).toContain(INSTAGRAM_HANDLE);
    expect.soft(await kitApi.publicLandingJson(tenant.slug), 'the Facebook link is still there').toContain('facebook.com/e2e.kefi.launchkit');
  });
});
