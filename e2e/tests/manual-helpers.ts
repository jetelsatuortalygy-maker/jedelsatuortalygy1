import { mkdirSync } from 'node:fs';
import { expect, type Browser, type Page } from '@playwright/test';
import { JPEG, randomIin, randomPhone, rnd, smsCode } from './helpers';

// «До ТОО» (docs/09): the manual stack — sign-in by phone, payments by requisites (ports 3101/4175/4176).
export const API_M = process.env.E2E_MANUAL_API_URL ?? 'http://localhost:3101/api/v1';
export const ADMIN_M = process.env.E2E_MANUAL_ADMIN_URL ?? 'http://localhost:4176';
/** Optional screenshots for the customer: SCREENS_DIR=/path. */
export const SCREENS = process.env.SCREENS_DIR;

export async function shot(page: Page, name: string) {
  if (!SCREENS) return;
  mkdirSync(SCREENS, { recursive: true });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SCREENS}/${name}.png`, fullPage: true });
}

/** An open lot whose applications are accepted for at least another day (the receipt has time). */
export async function openLot(page: Page): Promise<{ id: string; depositTiyn: number }> {
  for (let n = 1; n <= 5; n++) {
    const res = await page.request.get(`${API_M}/lots?status=SCHEDULED&lang=ru&page=${n}`);
    expect(res.ok()).toBeTruthy();
    const { items } = (await res.json()) as {
      items: Array<{
        id: string;
        depositTiyn: number | null;
        auction: { status: string; admissionClosesAt: string | null } | null;
      }>;
    };
    const lot = items.find(
      (l) =>
        (l.auction?.status === 'SCHEDULED' || l.auction?.status === 'DUTCH') &&
        Date.parse(l.auction.admissionClosesAt ?? '') > Date.now() + 6 * 3_600_000,
    );
    if (lot) return { id: lot.id, depositTiyn: lot.depositTiyn ?? 0 };
    if (items.length === 0) break;
  }
  throw new Error('no open lot in the demo data');
}

/** The admin panel of the manual stack, signed in with a demo account (`owner`, `admin1`, `admin2`). */
export async function adminPage(
  browser: Browser,
  viewport?: { width: number; height: number },
  who = 'owner',
): Promise<Page> {
  const ctx = await browser.newContext({
    locale: 'ru-RU',
    timezoneId: 'Asia/Almaty',
    viewport: viewport ?? { width: 1440, height: 900 },
    deviceScaleFactor: SCREENS ? 2 : 1,
  });
  const page = await ctx.newPage();
  await page.goto(`${ADMIN_M}/login`);
  await page.getByTestId('demo-toggle').click();
  await page.getByTestId('demo-tab-accounts').click();
  await page.getByTestId(`demo-login-${who}`).click();
  await expect(page.getByTestId('admin-logout')).toBeVisible();
  return page;
}

/** A new number → the анкета → an administrator approves it: the buyer may pay and be admitted. */
export async function verifiedBuyer(
  page: Page,
  browser: Browser,
): Promise<{ phone: string; name: string; iin: string }> {
  const phone = randomPhone();
  const name = `Переводов Тест ${rnd()}${rnd()}`;
  const iin = randomIin();
  await page.goto('/login');
  await page.getByTestId('phone-input').fill(phone);
  const since = Date.now() - 2000;
  await page.getByTestId('phone-get-code').click();
  await page.getByTestId('phone-code').fill(await smsCode(page, phone, since));
  await page.getByTestId('phone-submit').click();
  await expect(page).toHaveURL(/\/cabinet/);
  await page.getByTestId('kyc-fullname').fill(name);
  await page.getByTestId('kyc-iin').fill(iin);
  await page.getByTestId('kyc-files').setInputFiles({ name: 'id.jpg', mimeType: 'image/jpeg', buffer: JPEG });
  await page.getByTestId('kyc-submit').click();
  await expect(page.getByTestId('kyc-pending')).toBeVisible();
  const admin = await adminPage(browser);
  await admin.goto(`${ADMIN_M}/verifications`);
  await admin.getByTestId('kyc-row').filter({ hasText: name }).getByTestId('kyc-open').click();
  await admin.getByTestId('kyc-approve').click();
  await expect(admin).toHaveURL(/\/verifications$/);
  await admin.context().close();
  return { phone, name, iin };
}

export async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}
