import { mkdirSync } from 'node:fs';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { JPEG, randomIin, randomPhone, rnd, smsCode } from './helpers';

// Stage 15 («до ТОО», docs/09 §2): payment by requisites with a receipt, on the manual stack (ports 3101/4175/4176).
const API_M = process.env.E2E_MANUAL_API_URL ?? 'http://localhost:3101/api/v1';
const ADMIN_M = process.env.E2E_MANUAL_ADMIN_URL ?? 'http://localhost:4176';
/** Optional screenshots for the customer: SCREENS_DIR=/path. */
const SCREENS = process.env.SCREENS_DIR;

async function shot(page: Page, name: string) {
  if (!SCREENS) return;
  mkdirSync(SCREENS, { recursive: true });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SCREENS}/${name}.png`, fullPage: true });
}

/** An open lot whose applications are accepted for at least another day (the receipt has time). */
async function openLot(page: Page): Promise<{ id: string; depositTiyn: number }> {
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

async function adminPage(browser: Browser, viewport?: { width: number; height: number }): Promise<Page> {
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
  await page.getByTestId('demo-login-owner').click();
  await expect(page.getByTestId('admin-logout')).toBeVisible();
  return page;
}

/** A new number → the анкета → an administrator approves it: the buyer may pay and be admitted. */
async function verifiedBuyer(page: Page, browser: Browser): Promise<{ phone: string; name: string }> {
  const phone = randomPhone();
  const name = `Переводов Тест ${rnd()}${rnd()}`;
  await page.goto('/login');
  await page.getByTestId('phone-input').fill(phone);
  const since = Date.now() - 2000;
  await page.getByTestId('phone-get-code').click();
  await page.getByTestId('phone-code').fill(await smsCode(page, phone, since));
  await page.getByTestId('phone-submit').click();
  await expect(page).toHaveURL(/\/cabinet/);
  await page.getByTestId('kyc-fullname').fill(name);
  await page.getByTestId('kyc-iin').fill(randomIin());
  await page.getByTestId('kyc-files').setInputFiles({ name: 'id.jpg', mimeType: 'image/jpeg', buffer: JPEG });
  await page.getByTestId('kyc-submit').click();
  await expect(page.getByTestId('kyc-pending')).toBeVisible();
  const admin = await adminPage(browser);
  await admin.goto(`${ADMIN_M}/verifications`);
  await admin.getByTestId('kyc-row').filter({ hasText: name }).getByTestId('kyc-open').click();
  await admin.getByTestId('kyc-approve').click();
  await expect(admin).toHaveURL(/\/verifications$/);
  await admin.context().close();
  return { phone, name };
}

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe('stage 15: payment by requisites with a receipt', () => {
  test.use({ deviceScaleFactor: SCREENS ? 2 : 1 });
  test.beforeAll(async ({ request }) => {
    const meta = (await (await request.get(`${API_M}/meta`)).json()) as { payments?: string };
    test.skip(meta.payments !== 'manual', 'this stand does not run PAYMENT_PROVIDER=manual');
  });

  test('transfer → receipt → the administrator confirms against the statement → admission and the agreement', async ({
    page,
    browser,
  }, info) => {
    test.setTimeout(180_000);
    const p = info.project.name === 'manual-mobile' ? 'mobile-' : '';
    const lot = await openLot(page);
    const buyer = await verifiedBuyer(page, browser);

    // 1. The terms, then «Оплатить»: the choice of the method. The balance is empty, so only the transfer is offered.
    await page.goto(`/lots/${lot.id}/participate`);
    await page.getByTestId('accept-DEPOSIT_TERMS').check();
    await page.getByTestId('accept-PUBLIC_OFFER').check();
    await page.getByTestId('pay-deposit').click();
    await expect(page.getByTestId('pay-method-TRANSFER')).toBeVisible();
    await expect(page.getByTestId('pay-method-BALANCE').locator('input')).toBeDisabled();
    await shot(page, `${p}01-pay-method`);
    // 2. One SMS code accepts the terms and the offer (it replaces the signature).
    const since = Date.now() - 2000;
    await page.getByTestId('pay-code-get').click();
    // The sign-in code went to the same number seconds ago: take the one for the terms of this lot.
    await page.getByTestId('pay-code').fill(await smsCode(page, buyer.phone, since, /по лоту/));
    await page.getByTestId('pay-confirm').click();

    // 3. The payment page: amount, the payment code, the demo requisites, the deadline.
    await expect(page).toHaveURL(/\/pay\/[0-9a-f-]{36}$/);
    const transfer = page.getByTestId('transfer-page');
    await expect(transfer).toHaveAttribute('data-status', 'AWAITING_RECEIPT');
    const code = (await page.getByTestId('transfer-code').innerText()).trim();
    expect(code).toMatch(/^JSO-[0-9A-Z]{6}$/);
    await expect(page.getByTestId('transfer-demo')).toBeVisible();
    await expect(page.getByTestId('req-iban')).toContainText('KZ86125KZT5004100100');
    await expect(page.getByTestId('req-purpose')).toContainText(code);
    await expect(page.getByTestId('transfer-deadline')).toBeVisible();
    await noHorizontalScroll(page);
    await shot(page, `${p}02-transfer-page`);

    // 4. The receipt: the name of the sender is prefilled from the анкета.
    await expect(page.getByTestId('receipt-payer')).toHaveValue(buyer.name);
    // On the phone the demo button draws a sample receipt; on the computer a file is chosen.
    if (p) await page.getByTestId('receipt-demo').click();
    else
      await page
        .getByTestId('receipt-file')
        .setInputFiles({ name: 'receipt.jpg', mimeType: 'image/jpeg', buffer: JPEG });
    await page.getByTestId('receipt-submit').click();
    await expect(transfer).toHaveAttribute('data-status', 'ON_REVIEW');
    await shot(page, `${p}03-receipt-on-review`);
    // The application page sends back to the transfer while it is checked.
    await page.goto(`/lots/${lot.id}/participate`);
    await expect(page.getByTestId('participate-transfer')).toBeVisible();
    await expect(page.getByTestId('pay-open-transfer')).toBeVisible();

    // 5. The administrator: the queue «Чеки», the card, the amount and the operation from the statement.
    const admin = await adminPage(browser, p ? { width: 375, height: 812 } : undefined);
    await admin.goto(`${ADMIN_M}/receipts`);
    const row = admin.getByTestId('receipt-row').filter({ hasText: code });
    await expect(row).toHaveCount(1);
    await shot(admin, `${p}04-admin-receipts`);
    await row.getByTestId('receipt-open').click();
    await expect(admin.getByTestId('receipt-card')).toHaveAttribute('data-status', 'ON_REVIEW');
    await expect(admin.getByTestId('receipt-payer-name')).toHaveText(buyer.name);
    await expect(admin.getByTestId('receipt-image')).toBeVisible();
    await admin.getByTestId('receipt-bank-ref').fill(`OP-${Date.now()}`);
    await expect(admin.getByTestId('receipt-confirm')).toBeDisabled();
    await admin.getByTestId('receipt-seen').check();
    await shot(admin, `${p}05-admin-receipt-card`);
    await admin.getByTestId('receipt-confirm').click();
    await expect(admin).toHaveURL(/\/receipts$/);
    await expect(admin.getByTestId('receipt-row').filter({ hasText: code })).toHaveCount(0);
    await admin.context().close();

    // 6. The buyer: confirmed, admitted, and the agreement PDF appears once it is made.
    await page.goto(`/lots/${lot.id}/participate`);
    await expect(page.getByTestId('admitted-name')).toBeVisible({ timeout: 15_000 });
    await expect(async () => {
      await page.goto('/cabinet/wallet');
      await expect(page.getByTestId('wallet-agreement-download')).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 45_000 });
    await shot(page, `${p}06-wallet-agreements`);
    await noHorizontalScroll(page);
  });
});
