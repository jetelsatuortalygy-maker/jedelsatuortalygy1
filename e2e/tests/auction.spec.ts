import { expect, test, type Page } from '@playwright/test';
import { ADMIN, adminDemoLogin, adminPublish, buyerPage, createAndSubmit, goToPayment, siteDemoLogin, useMvpAuctionSettings } from './helpers';

const START = '15 900 000';
const SECOND = '16 377 000';
const THIRD = '16 868 310';

const seconds = async (p: Page) => Number(await p.getByTestId('auction-timer').getAttribute('data-seconds'));

/** Opens the confirmation with the exact amount and confirms it. */
async function placeBid(p: Page, amount: string) {
  await p.getByTestId('bid-button').click();
  await expect(p.getByTestId('confirm-amount')).toContainText(amount);
  await p.getByTestId('confirm-bid').click();
  await expect(p.getByTestId('you-lead')).toBeVisible();
}

test.describe('stage 5: auction', () => {
  // An MVP auction: no descent, applications until the start, one admitted is enough (stage 11 adds them).
  useMvpAuctionSettings();

  test('§21.2: three buyers, 15 900 000 → 16 377 000 → 16 868 310, pause and resume, the third wins; AT17–AT20 on the screen', async ({ page, browser }) => {
    test.setTimeout(300_000);
    const title = `Квартира торги ${Date.now()}`;
    await siteDemoLogin(page, 'seller');
    const lotId = await createAndSubmit(page, title);
    const adminCtx = await browser.newContext({ locale: 'ru-RU' });
    const admin = await adminCtx.newPage();
    await adminDemoLogin(admin, 'admin1');
    await adminPublish(admin, lotId);

    const buyers: Page[] = [];
    for (const key of ['buyer1', 'buyer2', 'buyer3']) {
      const b = await buyerPage(browser, key);
      await goToPayment(b, lotId);
      await b.getByTestId('demo-pay-success').click();
      await expect(b.getByTestId('admitted-name')).toBeVisible();
      await b.getByTestId('to-auction').click();
      await expect(b.getByTestId('dutch-price')).toContainText(START); // before the session: the start price
      buyers.push(b);
    }
    const [b1, b2, b3] = buyers as [Page, Page, Page];
    const guestCtx = await browser.newContext({ locale: 'ru-RU' });
    const guest = await guestCtx.newPage();
    await guest.goto(`/lots/${lotId}`);
    await expect(guest.getByText(START).first()).toBeVisible(); // the guest sees the card and the start price
    await guest.getByTestId('open-auction').click();
    await expect(guest.getByTestId('bid-button')).toHaveCount(0);

    // Admin starts the auction (demo: «начать через 10 секунд») and watches it on the monitor.
    await admin.goto(`${ADMIN}/monitor`);
    const row = admin.getByTestId('monitor-row').filter({ hasText: title });
    await row.getByTestId('start-soon').click();
    await expect(row.getByTestId('monitor-status')).toHaveText('Торги начались, ждём первую заявку', { timeout: 30_000 });

    // Everybody sees the start without reloading the page.
    for (const p of [b1, b2, b3]) await expect(p.getByTestId('bid-button')).toBeEnabled({ timeout: 15_000 });
    await expect(guest.getByTestId('cannot-bid')).toBeVisible();
    await expect(guest.getByTestId('history-hidden')).toBeVisible();

    // 1) First bid at the start price: the 50-second countdown starts.
    await placeBid(b1, START);
    expect(await seconds(b1)).toBeGreaterThan(44);
    await expect(b1.getByTestId('bid-button')).toBeDisabled(); // the leader cannot outbid themselves
    await expect(b2.getByTestId('next-amount')).toContainText(SECOND);
    await expect(b2.getByTestId('leader-name')).toContainText('Участник 1');
    await expect(guest.getByTestId('auction-price')).toContainText(START);
    await expect(guest.getByTestId('auction-timer')).toBeVisible();
    await expect(guest.getByTestId('history')).toHaveCount(0);
    await expect(row.getByTestId('monitor-price')).toContainText(START);

    // AT17/AT20: the third buyer opens the confirmation for 16 377 000, the second one is faster.
    await b3.getByTestId('bid-button').click();
    await expect(b3.getByTestId('confirm-amount')).toContainText(SECOND);
    await b1.waitForTimeout(3000);
    await placeBid(b2, SECOND);
    expect(await seconds(b2)).toBeGreaterThan(44); // back to a full 50 s
    await expect(b1.getByTestId('outbid')).toBeVisible();
    // The old confirmation is void: the new price is shown and must be confirmed again.
    await expect(b3.getByTestId('stale-notice')).toBeVisible();
    await expect(b3.getByTestId('confirm-bid')).toHaveCount(0);
    await expect(b3.getByTestId('next-amount')).toContainText(THIRD);
    await expect(b3.getByTestId('auction-price')).toContainText(SECOND);

    // AT20: a client loses the connection, comes back and sees the current picture.
    await b1.context().setOffline(true);
    await expect(b1.getByTestId('reconnecting')).toBeVisible({ timeout: 30_000 });
    await placeBid(b3, THIRD);
    await b1.context().setOffline(false);
    await expect(b1.getByTestId('reconnecting')).toHaveCount(0, { timeout: 30_000 });
    await expect(b1.getByTestId('auction-price')).toContainText(THIRD);
    await expect(b1.getByTestId('leader-name')).toContainText('Участник 3');
    await expect(b1.getByTestId('history-row')).toHaveCount(3);
    await expect(b1.getByTestId('history')).not.toContainText('Покупатель'); // pseudonyms only

    // AT19: pause for everybody, then resume with the last accepted price and a new 50 seconds.
    await row.getByTestId('pause').click();
    await admin.getByTestId('reason-input').fill('Проверка связи (e2e)');
    await admin.getByTestId('reason-confirm').click();
    await expect(b2.getByTestId('paused')).toContainText('Проверка связи (e2e)');
    await expect(b2.getByTestId('bid-button')).toHaveCount(0);
    await expect(guest.getByTestId('paused')).toBeVisible();
    await b2.waitForTimeout(4000);
    await row.getByTestId('resume').click();
    await admin.getByTestId('reason-input').fill('Связь проверена, ставки сверены');
    await admin.getByTestId('reason-confirm').click();
    await expect(b2.getByTestId('bid-button')).toBeEnabled();
    await expect(b2.getByTestId('auction-price')).toContainText(THIRD);
    expect(await seconds(b2)).toBeGreaterThan(44);
    await expect(b3.getByTestId('you-lead')).toBeVisible();

    // 4) Nobody bids: after 50 seconds the third buyer wins.
    await expect(b3.getByTestId('last-seconds')).toBeVisible({ timeout: 50_000 });
    await expect(b3.getByTestId('auction-result')).toContainText('Вы победили', { timeout: 30_000 });
    await expect(b2.getByTestId('auction-result')).toContainText('втором месте');
    await expect(b1.getByTestId('auction-result')).toContainText('Вы не победили');
    await expect(guest.getByTestId('auction-result')).toContainText('Торги завершены');
    await expect(guest.getByTestId('auction-price')).toContainText(THIRD);
    await expect(guest.getByTestId('protocol-link')).toHaveCount(0);

    // Protocol in the cabinet, with a PDF.
    await b3.getByTestId('protocol-link').click();
    await expect(b3.getByTestId('protocol-number')).toContainText('JSO-');
    await expect(b3.getByTestId('protocol-final')).toContainText(THIRD);
    await expect(b3.getByTestId('protocol-winner')).toHaveText('Участник 3');
    await expect(b3.getByTestId('protocol-pdf')).toBeVisible({ timeout: 20_000 });
    const pdf = await b3.request.get((await b3.getByTestId('protocol-pdf').getAttribute('href'))!);
    expect(pdf.status()).toBe(200);
    expect((await pdf.body()).subarray(0, 5).toString()).toBe('%PDF-');

    // Deposits: the winner's and the runner-up's stay frozen, the third one is returned.
    await b1.goto('/cabinet/wallet');
    await expect(b1.getByTestId('wallet-holds').locator('li', { hasText: title })).toHaveCount(0);
    await b2.goto('/cabinet/wallet');
    await expect(b2.getByTestId('wallet-holds').locator('li', { hasText: title })).toContainText('1 590 000');

    // Admin: the monitor shows the result, the auction page lists the bids with real people and the protocol.
    await expect(row.getByTestId('monitor-status')).toHaveText('Торги завершены');
    await row.getByRole('link', { name: title }).click();
    await expect(admin.getByTestId('admin-bid-row')).toHaveCount(3);
    await expect(admin.getByTestId('admin-bid-row').first()).toContainText('Участник 3');
    await expect(admin.getByTestId('admin-protocol-number')).toContainText('JSO-');
    // The seller is told that the flat is sold and must answer.
    await page.goto('/cabinet');
    await page.goto(`/lots/${lotId}/protocol`);
    await expect(page.getByTestId('protocol-final')).toContainText(THIRD);
  });

  test('the auction screen fits a phone @mobile', async ({ page }) => {
    await siteDemoLogin(page, 'buyer1');
    await page.goto('/cabinet/participations');
    await page.getByTestId('my-participations').locator('a').first().click();
    await page.goto(page.url().replace(/\/participate.*$/, '/auction'));
    await expect(page.getByTestId('auction-price').or(page.getByTestId('dutch-panel'))).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
