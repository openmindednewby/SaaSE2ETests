import fs from 'fs';
import os from 'os';
import path from 'path';

import { test as base, type Page, type Route } from '@playwright/test';

import { KefiAdminClient } from './kefiAdminClient.js';
import { bffLogin, proofOrganizer } from './kefiBrowserLogin.js';
import { getKefiFixtureTenant, type KefiFixtureTenant } from './kefiFixtureTenant.js';
import { KefiLaunchKitServerClient } from './kefiLaunchKitClient.js';
import { getKefiUrls } from './kefiUrls.js';

interface LaunchKitTestFixtures {
  tenant: KefiFixtureTenant;
  kitApi: KefiLaunchKitServerClient;
}

interface LaunchKitWorkerFixtures {
  organizerStatePath: string;
  organizerBearer: string;
}

export const launchKitTest = base.extend<LaunchKitTestFixtures, LaunchKitWorkerFixtures>({
  organizerStatePath: [
    async ({ browser }, use, workerInfo) => {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto(`${getKefiUrls().webUrl}/login`, { waitUntil: 'domcontentloaded' });
      await bffLogin(page, proofOrganizer());
      const file = path.join(os.tmpdir(), `kefi-launch-kit-${process.pid}-${workerInfo.workerIndex}.json`);
      await context.storageState({ path: file });
      await context.close();
      await use(file);
      fs.rmSync(file, { force: true });
    },
    { scope: 'worker' },
  ],
  organizerBearer: [
    async ({ browser }, use) => {
      void browser;
      const tenant = getKefiFixtureTenant();
      const bearer = await new KefiAdminClient().getTenantOwnerBearer({
        email: tenant.organizerEmail,
        password: tenant.organizerPassword,
      });
      await use(bearer);
    },
    { scope: 'worker' },
  ],
  storageState: async ({ organizerStatePath }, use) => {
    await use(organizerStatePath);
  },
  tenant: async ({ organizerBearer }, use) => {
    void organizerBearer;
    await use(getKefiFixtureTenant());
  },
  kitApi: async ({ organizerBearer }, use) => {
    await use(new KefiLaunchKitServerClient(organizerBearer, getKefiFixtureTenant().eventExternalId));
  },
});

export function dashboardUrl(eventExternalId: string): string {
  return `${getKefiUrls().webUrl}/organizer?event=${eventExternalId}`;
}

export function launchKitScreenUrl(eventExternalId: string, screen: 'images' | 'captions' | 'promoters' | 'profiles'): string {
  return `${getKefiUrls().webUrl}/organizer/events/${eventExternalId}/launch-kit/${screen}`;
}

export const TILE_SELECTOR = '[data-testid^="launch-kit-tile-"]:not([data-testid$="-detail"]):not([data-testid$="-status"])';

export type JsonPatch = (body: unknown) => unknown;

export async function patchLaunchKitGet(page: Page, pathSuffix: string, patchOf: () => JsonPatch | null): Promise<void> {
  await page.route(
    (url) => url.pathname.endsWith(pathSuffix),
    async (route: Route) => {
      const request = route.request();
      const patch = patchOf();
      const isApiRead = request.method() === 'GET' && ['fetch', 'xhr'].includes(request.resourceType());
      if (!isApiRead || patch === null) return route.continue();
      const real = await route.fetch();
      return route.fulfill({ response: real, json: patch(await real.json()) });
    },
  );
}

export function pngSize(png: Buffer): { width: number; height: number } {
  const WIDTH_OFFSET = 16;
  const HEIGHT_OFFSET = 20;
  return { width: png.readUInt32BE(WIDTH_OFFSET), height: png.readUInt32BE(HEIGHT_OFFSET) };
}

export function runMarker(): string {
  return `e2e-lk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}
