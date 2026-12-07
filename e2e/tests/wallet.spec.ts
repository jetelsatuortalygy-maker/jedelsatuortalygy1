import { expect, test, type Page } from '@playwright/test';
import { ADMIN, adminDemoLogin, adminPublish, buyerPage, createAndSubmit, goToPayment, siteDemoLogin } from './helpers';

const DEPOSIT = '1 590 000';
const DEPOSIT_TENGE = 1_590_000;

/** Frozen total shown in the wallet, in tenge. Earlier specs (the auction) may have left other holds. */
async function frozenTenge(page: Page): Promise<number> {
  await page.goto('/cabinet/wallet', { waitUntil: 'networkidle' });
  const text = await page.getByTestId('wallet-frozen').innerText();
  return Number(text.replace(/\D/g, ''));
}

test.describe('stage 4: wallet, deposit, admission', () => {
  test('«Готово»: three buyers pay 1 590 000 ₸ in the simulator and are admitted; the wallet shows the money frozen; withdrawing the lot returns it to everyone', async ({
    page,
    browser,
  }) => {
    test.setTimeout(180_000);
    const title = `Квартира задаток ${Date.now()}`;
    await siteDemoLogin(page, 'seller');
    const lotId = await createAndSubmit(page, title);

    const adminCtx = await browser.newContext({ locale: 'ru-RU' });
    const admin = await adminCtx.newPage();
    await adminDemoLogin(admin, 'admin1');
    await adminPublish(admin, lotId);

    const buyers: Page[] = [];
    const frozenBefore: number[] = [];
    for (const [i, key] of ['buyer1', 'buyer2', 'buyer3'].entries()) {
      const b = await buyerPage(browser, key);
      buyers.push(b);
      const before = await frozenTenge(b);
      frozenBefore.push(before);
      await goToPayment(b, lotId);
      await expect(b.getByTestId('demo-pay-purpose')).toContainText(title);
      await b.getByTestId('demo-pay-success').click();
      await expect(b).toHaveURL(new RegExp(`/lots/${lotId}/participate`));
      await expect(b.getByTestId('admitted-name')).toContainText(`Участник ${i + 1}`);

      await b.goto('/cabinet/wallet');
      const hold = b.getByTestId('wallet-holds').locator('li', { hasText: title });
      await expect(hold).toContainText(DEPOSIT);
      // exactly one more deposit is frozen on top of what the buyer already had
      await expect.poll(async () => Number((await b.getByTestId('wallet-frozen').innerText()).replace(/\D/g, ''))).toBe(before + DEPOSIT_TENGE);
      await expect(b.getByTestId('wallet-entry').first()).toContainText(title);
      await b.goto('/cabinet/participations');
      await expect(b.getByTestId('my-participations')).toContainText(title);
    }

    // The seller cannot bid on their own flat.
    await page.goto(`/lots/${lotId}/participate`);
    await expect(page.getByTestId('pay-deposit')).toBeDisabled();

    // Admin: admissions on the lot card, payments, finance.
    await admin.goto(`${ADMIN}/lots/${lotId}`);
    await expect(admin.getByTestId('admission-row')).toHaveCount(3);
    await expect(admin.getByTestId('admission-status').first()).toHaveText('Допущен');
    await expect(admin.getByTestId('admission-row').first()).toContainText('Оплата задатка');
    await admin.goto(`${ADMIN}/payments`);
    await expect(admin.locator('[data-testid=payment-row][data-purpose=DEPOSIT]').filter({ hasText: title })).toHaveCount(3);
    await expect(admin.locator('[data-testid=payment-row][data-purpose=LISTING_FEE]').filter({ hasText: title })).toHaveCount(1);
    await admin.goto(`${ADMIN}/finance`);
    await expect(admin.getByTestId('reconcile')).toHaveAttribute('data-ok', 'true');
    await expect(admin.getByTestId('journal-row').first()).toContainText('Заморожено');

    // Withdrawal returns the deposit to everyone.
    await admin.goto(`${ADMIN}/lots/${lotId}`);
    await admin.getByTestId('withdraw').click();
    await admin.getByTestId('reason-input').fill('Продавец передумал (e2e)');
    await admin.getByTestId('reason-confirm').click();
    await expect(admin.getByTestId('admission-status').first()).toHaveText('Задаток возвращён');
    await admin.goto(`${ADMIN}/payments`);
    await admin.getByTestId('tab-refunds').click();
    // Withdrawn by the platform: the deposits and the seller's entry fee go back.
    const refunds = admin.locator('[data-testid=refund-row][data-purpose=DEPOSIT]').filter({ hasText: title });
    await expect(refunds).toHaveCount(3);
    await expect(admin.locator('[data-testid=refund-row][data-purpose=LISTING_FEE]').filter({ hasText: title })).toHaveCount(1);
    await expect(refunds.getByTestId('refund-row-status').filter({ hasText: 'Выполнен' })).toHaveCount(3, {
      timeout: 20_000,
    });

    for (const [i, b] of buyers.entries()) {
      expect(await frozenTenge(b)).toBe(frozenBefore[i]);
      await expect(b.getByTestId('wallet-holds').locator('li', { hasText: title })).toHaveCount(0);
      await b.goto(`/lots/${lotId}/participate`);
      await expect(b.getByTestId('refund-status')).toBeVisible();
    }
    await admin.goto(`${ADMIN}/finance`);
    await expect(admin.getByTestId('reconcile')).toHaveAttribute('data-ok', 'true');
  });

  test('a failed payment gives no admission; the second attempt admits; a declined refund is retried by the admin', async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000);
    await siteDemoLogin(page, 'buyer4');
    await page.goto('/');
    // A seed lot on the descent nobody has applied to yet (the demo flat is the stage 11 scenario's).
    await page.getByTestId('lot-tile').filter({ hasText: 'Талгар' }).first().click();
    await expect(page).toHaveURL(/\/lots\/[0-9a-f-]{36}$/);
    const lotId = page.url().split('/').pop()!;

    await goToPayment(page, lotId, '954 000');
    await page.getByTestId('demo-pay-fail').click();
    await expect(page.getByTestId('pay-failed')).toBeVisible();
    await expect(page.getByTestId('admitted-name')).toHaveCount(0);
    await page.goto('/cabinet/wallet');
    await expect(page.getByTestId('wallet-frozen')).toHaveText(/^0\s₸$/);
    await expect(page.getByTestId('wallet-holds').locator('li')).toHaveCount(0);

    await page.goto(`/lots/${lotId}/participate`);
    await page.getByTestId('pay-deposit').click();
    await expect(page).toHaveURL(/\/demo\/pay\//);
    await page.getByTestId('demo-pay-success').click();
    await expect(page.getByTestId('admitted-name')).toContainText('Участник 1');

    // The simulated bank declines refunds: the refund waits for an admin, who sends it again.
    const adminCtx = await browser.newContext({ locale: 'ru-RU' });
    const admin = await adminCtx.newPage();
    await adminDemoLogin(admin, 'owner');
    await admin.goto(`${ADMIN}/demo`);
    await expect(admin.getByTestId('psp-refund-mode')).toHaveAttribute('data-fail', 'false');
    await admin.getByTestId('psp-refund-toggle').click();
    await expect(admin.getByTestId('psp-refund-mode')).toHaveAttribute('data-fail', 'true');
    try {
      await admin.goto(`${ADMIN}/lots/${lotId}`);
      await expect(admin.getByTestId('admission-row')).toHaveCount(1);
      await admin.getByTestId('withdraw').click();
      await admin.getByTestId('reason-input').fill('Проверка отказа банка (e2e)');
      await admin.getByTestId('reason-confirm').click();
      await admin.goto(`${ADMIN}/payments`);
      await admin.getByTestId('tab-refunds').click();
      await admin.getByTestId('refund-status-filter').selectOption('FAILED');
      // The deposit and the seller's entry fee (the platform withdrew the lot) wait for the bank.
      await expect(admin.getByTestId('refund-retry')).toHaveCount(2, { timeout: 30_000 });
    } finally {
      await admin.goto(`${ADMIN}/demo`);
      await admin.getByTestId('psp-refund-toggle').click();
      await expect(admin.getByTestId('psp-refund-mode')).toHaveAttribute('data-fail', 'false');
    }
    await admin.goto(`${ADMIN}/payments`);
    await admin.getByTestId('tab-refunds').click();
    await admin.getByTestId('refund-status-filter').selectOption('FAILED');
    await admin.getByTestId('refund-retry').first().click();
    await admin.getByTestId('reason-input').fill('Банк снова принимает возвраты');
    await admin.getByTestId('reason-confirm').click();
    await expect(admin.getByText('Возврат отправлен повторно')).toBeVisible();
    await expect(admin.getByTestId('refund-retry')).toHaveCount(1, { timeout: 20_000 });
  });

  test('participation and wallet pages fit a phone screen @mobile', async ({ page }) => {
    await siteDemoLogin(page, 'buyer1');
    for (const path of ['/cabinet/wallet', '/cabinet/participations']) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, path).toBeLessThanOrEqual(0);
    }
  });
});
