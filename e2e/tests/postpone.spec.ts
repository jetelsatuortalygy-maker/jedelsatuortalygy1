import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { ADMIN, adminDemoLogin, buyerPage, dealStatus, goToPayment, siteDemoLogin } from './helpers';

/**
 * Stage 16 (docs/09 §3, guide stage 16 §9): the postponement without a quorum, «Выйти и вернуть аванс», the seller's
 * settlement and the notary of a deal, the company on the site. The seeded «до ТОО» lots keep the new rules even on
 * this database, whose settings are the MVP ones for the older suites.
 * Screenshots for the customer: `SCREENS_DIR=/mnt/project-files/screens/stage-16/ … npx playwright test tests/postpone.spec.ts`.
 */
const dir = process.env.SCREENS_DIR;
const hi = dir ? { deviceScaleFactor: 2 } : {};
const PHONE = { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, ...hi };

const STOP = 'Склад 1 200 м²';
const MOVED = 'Магазин 95 м²';
const CAR = 'Kia Rio 2019';
const DEBT = '2-комнатная квартира в Астане';

async function shot(page: Page, name: string) {
  if (dir) mkdirSync(dir, { recursive: true });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
  await page.screenshot({
    path: dir ? join(dir, `${name}.png`) : test.info().outputPath(`${name}.png`),
    fullPage: true,
  });
}

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function openSeedLot(page: Page, text: string): Promise<string> {
  await page.goto('/');
  await page.getByTestId('lot-tile').filter({ hasText: text }).first().click();
  await expect(page).toHaveURL(/\/lots\/[0-9a-f-]{36}$/);
  return page.url().split('/').pop()!;
}

test.describe('stage 16: advance, postponement, settlement', () => {
  test('no quorum: the auction moves by 7 days, a buyer leaves with the advance back, the quorum is collected after the move', async ({
    page,
    browser,
  }) => {
    test.setTimeout(180_000);
    const lotId = await openSeedLot(page, STOP);
    await expect(page.getByText('300 000').first()).toBeVisible();

    const adminCtx = await browser.newContext({ locale: 'ru-RU', ...hi });
    const admin = await adminCtx.newPage();
    await adminDemoLogin(admin, 'owner');
    await admin.goto(`${ADMIN}/monitor`);
    const row = admin.getByTestId('monitor-row').filter({ hasText: STOP });
    await expect(row.getByTestId('monitor-status')).toHaveText('Спуск цены');
    await expect(row.getByTestId('monitor-quorum')).toHaveText('4 / 5');
    // «Закрыть приём заявок сейчас»: 4 of 5 — postponed instead of cancelled, the descent holds its price.
    await row.getByTestId('close-book-now').click();
    await expect(admin.getByText(/Торги перенесены/)).toBeVisible();
    await expect(row.getByTestId('monitor-status')).toHaveText('Спуск цены');
    await expect(row.getByTestId('monitor-postponed')).toHaveText('Переносы без кворума: 1 из 3');
    await shot(admin, 'desktop-01-admin-monitor-postponed');
    // «Перенести торги» by hand: days or a date and a reason (the dialog only; the API suite moves an auction).
    await admin.getByTestId('monitor-row').filter({ hasText: MOVED }).getByTestId('postpone').click();
    await expect(admin.getByTestId('postpone-dialog')).toBeVisible();
    await shot(admin, 'desktop-01b-admin-postpone-dialog');
    await admin.getByRole('button', { name: 'Отмена' }).click();
    await expect(admin.getByTestId('postpone-dialog')).toHaveCount(0);

    // Buyer 7 sees the new date and leaves: the SMS code, the advance back at once.
    const b7 = await buyerPage(browser, 'buyer7', hi);
    await b7.goto(`/lots/${lotId}/auction`);
    const banner = b7.getByTestId('postponed-banner');
    await expect(banner).toContainText('Торги перенесены на');
    await expect(banner).toContainText('заявок 4 из 5');
    await expect(banner).toContainText('Перенос 1 из 3');
    await expect(b7.getByTestId('postponed-original')).toContainText('Исходная дата');
    await expect(b7.getByTestId('dutch-held')).toContainText('Спуск остановлен');
    await shot(b7, 'desktop-02-buyer-postponed');
    await b7.getByTestId('exit-open').click();
    await expect(b7.getByTestId('exit-text')).toContainText('300 000');
    await b7.getByTestId('exit-code-get').click();
    await b7.getByTestId('exit-code').fill('000000');
    await shot(b7, 'desktop-03-exit-dialog');
    await b7.getByTestId('exit-confirm').click();
    await expect(b7.getByTestId('exit-row')).toHaveCount(0);
    await b7.goto(`/lots/${lotId}/participate`);
    await expect(b7.getByText('Вы вышли из торгов. Аванс возвращён.')).toBeVisible();
    await b7.goto('/cabinet/wallet');
    await expect(b7.getByTestId('wallet-holds').locator('li', { hasText: STOP })).toHaveCount(0);
    await b7.goto('/cabinet/participations');
    await expect(b7.getByTestId('my-participation').filter({ hasText: STOP })).toContainText(
      'Вышел после переноса',
    );

    // Two new buyers pay the advance while applications are open again: 5 of 5.
    await admin.reload();
    await expect(row.getByTestId('monitor-quorum')).toHaveText('3 / 5');
    for (const key of ['buyer6', 'foreigner']) {
      const b = await buyerPage(browser, key, hi);
      await goToPayment(b, lotId, '300 000');
      await b.getByTestId('demo-pay-success').click();
      await expect(b.getByTestId('admitted-name')).toBeVisible();
      await b.context().close();
    }
    await admin.reload();
    await expect(row.getByTestId('monitor-quorum')).toHaveText('5 / 5');
    await row.getByTestId('close-book-now').click();
    await expect(row.getByTestId('monitor-status')).toHaveText(/Кворум собран|Торги начались/);

    // The history of the move on the auction's admin page.
    await row.getByRole('link').first().click();
    await expect(admin.getByTestId('postponements')).toBeVisible();
    await expect(admin.getByTestId('postpone-row')).toHaveCount(1);
    await expect(admin.getByTestId('postpone-row').first()).toContainText('нет кворума');
    await shot(admin, 'desktop-04-admin-postponements');
    await adminCtx.close();
  });

  test('deals at the notary: the seller sees the settlement (a payout or a debt), the buyer the notary; the company page', async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000);
    // The seller: commission below the guarantee deposit — the rest is paid out; above it — the debt at the notary.
    await siteDemoLogin(page, 'seller');
    await page.goto('/cabinet/deals');
    await page.getByTestId('deal-card').filter({ hasText: CAR }).click();
    await dealStatus(page, 'NOTARY_PENDING');
    await expect(page.getByTestId('deal-settlement')).toBeVisible();
    await expect(page.getByTestId('deal-settlement-result')).toHaveAttribute('data-debt', '0');
    await expect(page.getByTestId('deal-settlement-result')).toHaveAttribute('data-to-seller', '14930000');
    await expect(page.getByTestId('deal-settlement')).toContainText('149 300');
    await shot(page, 'desktop-05-seller-settlement');
    await page.goto('/cabinet/deals');
    await page.getByTestId('deal-card').filter({ hasText: DEBT }).click();
    await dealStatus(page, 'NOTARY_PENDING');
    await expect(page.getByTestId('deal-settlement-result')).toHaveAttribute('data-debt', '26000000');
    await expect(page.getByTestId('deal-settlement')).toContainText('260 000');
    await shot(page, 'desktop-06-seller-debt');

    // The buyer: the default notary and the term.
    const b6 = await buyerPage(browser, 'buyer6', hi);
    await b6.goto('/cabinet/deals');
    await b6.getByTestId('deal-card').filter({ hasText: CAR }).click();
    await dealStatus(b6, 'NOTARY_PENDING');
    await expect(b6.getByTestId('deal-notary-name')).toContainText('Нотариус Демо');
    await expect(b6.getByTestId('deal-notary-term')).toBeVisible();
    await expect(b6.getByTestId('deal-settlement')).toHaveCount(0);
    await shot(b6, 'desktop-07-buyer-notary');

    // The admin: the settlement on the card, the meeting form filled with the default notary.
    const adminCtx = await browser.newContext({ locale: 'ru-RU', ...hi });
    const admin = await adminCtx.newPage();
    await adminDemoLogin(admin, 'admin1');
    await admin.goto(`${ADMIN}/deals`);
    await admin
      .getByTestId('board-col-NOTARY_PENDING')
      .getByTestId('board-deal')
      .filter({ hasText: DEBT })
      .click();
    await dealStatus(admin, 'NOTARY_PENDING');
    await expect(admin.getByTestId('deal-settlement-debt')).toContainText('260 000');
    await expect(admin.getByTestId('meeting-notary')).toHaveValue(/Нотариус Демо/);
    await shot(admin, 'desktop-08-admin-deal-settlement');
    await adminCtx.close();

    // The company on the site: the home block, the footer link, the about page.
    await page.goto('/');
    await expect(page.getByTestId('home-company')).toContainText('Жедел Сату Орталығы (демо)');
    await page.getByTestId('footer-about').click();
    await expect(page).toHaveURL(/\/about$/);
    await expect(page.getByTestId('company-name')).toHaveText('Жедел Сату Орталығы (демо)');
    await expect(page.getByTestId('company-status')).toContainText('ТОО в процессе регистрации');
    await shot(page, 'desktop-09-about');
  });

  test('a postponed auction on a phone: the banner, the held price and the exit button fit the screen @mobile', async ({
    browser,
  }) => {
    const b = await buyerPage(browser, 'buyer6', PHONE);
    const lotId = await openSeedLot(b, MOVED);
    await b.goto(`/lots/${lotId}/auction`);
    await expect(b.getByTestId('postponed-banner')).toContainText('Перенос 1 из 3');
    await expect(b.getByTestId('exit-open')).toBeVisible();
    expect(await overflow(b)).toBeLessThanOrEqual(0);
    await shot(b, 'mobile-01-postponed');
    await b.goto('/about');
    await expect(b.getByTestId('company-card')).toBeVisible();
    expect(await overflow(b)).toBeLessThanOrEqual(0);
    await shot(b, 'mobile-02-about');
    await b.context().close();
  });
});
