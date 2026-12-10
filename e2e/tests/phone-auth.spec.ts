import { expect, test, type Browser, type Page } from '@playwright/test';
import { JPEG, randomIin, randomPhone, rnd, smsCode } from './helpers';

// Stage 14 («до ТОО», docs/09 §1): the stack with IDENTITY_PROVIDER=manual (playwright.config.ts, ports 3101/4175/4176).
const API_M = process.env.E2E_MANUAL_API_URL ?? 'http://localhost:3101/api/v1';
const ADMIN_M = process.env.E2E_MANUAL_ADMIN_URL ?? 'http://localhost:4176';

/** An open lot whose applications are accepted for at least another hour. */
async function openLot(page: Page): Promise<string> {
  for (let n = 1; n <= 5; n++) {
    const res = await page.request.get(`${API_M}/lots?status=SCHEDULED&lang=ru&page=${n}`);
    expect(res.ok()).toBeTruthy();
    const { items } = (await res.json()) as {
      items: Array<{
        id: string;
        auction: { status: string; admissionClosesAt: string | null } | null;
      }>;
    };
    const lot = items.find(
      (l) =>
        (l.auction?.status === 'SCHEDULED' || l.auction?.status === 'DUTCH') &&
        Date.parse(l.auction.admissionClosesAt ?? '') > Date.now() + 3_600_000,
    );
    if (lot) return lot.id;
    if (items.length === 0) break;
  }
  throw new Error('no open lot in the demo data');
}

async function adminPage(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ locale: 'ru-RU', timezoneId: 'Asia/Almaty' });
  const page = await ctx.newPage();
  await page.goto(`${ADMIN_M}/login`);
  // The administrator signs in by phone in this mode.
  await expect(page.getByTestId('admin-phone')).toBeVisible();
  await page.getByTestId('demo-toggle').click();
  await page.getByTestId('demo-tab-accounts').click();
  await page.getByTestId('demo-login-owner').click();
  await expect(page.getByTestId('admin-logout')).toBeVisible();
  return page;
}

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe('stage 14: sign-in by phone and the анкета', () => {
  test.beforeAll(async ({ request }) => {
    const meta = (await (await request.get(`${API_M}/meta`)).json()) as { identity?: string };
    test.skip(meta.identity !== 'manual', 'this stand does not run IDENTITY_PROVIDER=manual');
  });

  test('a new number → анкета → the administrator approves → the deposit can be paid', async ({
    page,
    browser,
  }) => {
    const lotId = await openLot(page);
    const phone = randomPhone();
    const iin = randomIin();
    const name = `Телефонов Тест ${rnd()}${rnd()}`;

    // 1. One screen for sign-in and registration: phone → code; the code accepts the documents shown under it.
    await page.goto('/login');
    await page.getByTestId('phone-input').fill(phone);
    const since = Date.now() - 2000;
    await page.getByTestId('phone-get-code').click();
    const code = await smsCode(page, phone, since);
    await expect(page.getByTestId('phone-consents')).toBeVisible();
    await page.getByTestId('phone-code').fill(code);
    await page.getByTestId('phone-submit').click();
    await expect(page).toHaveURL(/\/cabinet/);
    await expect(page.getByTestId('kyc-status')).toHaveText('Не заполнена');
    await noHorizontalScroll(page);

    // 2. Without the анкета the lot shows the way to it instead of the payment.
    await page.goto(`/lots/${lotId}/participate`);
    await expect(page.getByTestId('kyc-notice')).toBeVisible();
    await page.getByTestId('accept-DEPOSIT_TERMS').check();
    await page.getByTestId('accept-PUBLIC_OFFER').check();
    await expect(page.getByTestId('pay-deposit')).toBeDisabled();
    await page.getByTestId('kyc-notice-link').click();
    await expect(page).toHaveURL(/\/cabinet/);

    // 3. The анкета: name, ИИН, a photo of the ID card.
    await page.getByTestId('kyc-fullname').fill(name);
    await page.getByTestId('kyc-iin').fill(iin);
    await page
      .getByTestId('kyc-files')
      .setInputFiles({ name: 'id.jpg', mimeType: 'image/jpeg', buffer: JPEG });
    await page.getByTestId('kyc-submit').click();
    await expect(page.getByTestId('kyc-pending')).toBeVisible();
    await expect(page.getByTestId('kyc-status')).toHaveText('На проверке');

    // While it is checked, the notice says so. With payment by requisites (stage 15) the application and the transfer
    // are already possible: the admission waits for the check (AT41, AT45); a card payment stays closed.
    await page.goto(`/lots/${lotId}/participate`);
    await expect(page.getByTestId('kyc-notice')).toBeVisible();
    await page.getByTestId('accept-DEPOSIT_TERMS').check();
    await page.getByTestId('accept-PUBLIC_OFFER').check();
    const manualPayments = ((await (await page.request.get(`${API_M}/meta`)).json()) as { payments?: string }).payments === 'manual';
    if (manualPayments) await expect(page.getByTestId('pay-deposit')).toBeEnabled();
    else await expect(page.getByTestId('pay-deposit')).toBeDisabled();

    // 4. The administrator compares the photo with the анкета and approves it.
    const admin = await adminPage(browser);
    await admin.goto(`${ADMIN_M}/verifications`);
    const row = admin.getByTestId('kyc-row').filter({ hasText: name });
    await expect(row).toHaveCount(1);
    await row.getByTestId('kyc-open').click();
    await expect(admin.getByTestId('kyc-card-name')).toHaveText(name);
    await expect(admin.getByTestId('kyc-card-iin')).toHaveText(iin);
    await expect(admin.getByTestId('kyc-photo').first()).toBeVisible();
    await admin.getByTestId('kyc-approve').click();
    await expect(admin).toHaveURL(/\/verifications$/);
    await expect(admin.getByTestId('kyc-row').filter({ hasText: name })).toHaveCount(0);
    await admin.context().close();

    // 5. The same session: the анкета is verified and the deposit can be paid.
    await page.goto('/cabinet');
    await expect(page.getByTestId('kyc-status')).toHaveText('Подтверждена');
    await page.goto(`/lots/${lotId}/participate`);
    await expect(page.getByTestId('kyc-notice')).toHaveCount(0);
    await page.getByTestId('accept-DEPOSIT_TERMS').check();
    await page.getByTestId('accept-PUBLIC_OFFER').check();
    await expect(page.getByTestId('pay-deposit')).toBeEnabled();
    await noHorizontalScroll(page);
  });
});
