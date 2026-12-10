import { expect, test } from '@playwright/test';
import { ADMIN, API, dealStatus, finishedAuction, useMvpAuctionSettings } from './helpers';

const T = { timeout: 20_000 };

test.describe('stage 6: deal', () => {
  // MVP-style auctions in this file: no descent, applications until the start, quorum 1 (stage 11 defaults are back after it).
  useMvpAuctionSettings();

  test('§21.2 steps 5–6: silent seller is frozen, agrees, notary, both confirm, admin completes, fee is taken (AT04, AT05, AT10)', async ({ page, browser }) => {
    test.setTimeout(360_000);
    const title = `Квартира сделка ${Date.now()}`;
    const { admin, runnerUp, winner } = await finishedAuction(browser, page, title, 'buyer1', 'buyer2');

    // The winner sees the deal: the seller has not answered yet, contacts are hidden (AT04).
    await winner.getByTestId('deals-link').click();
    await winner.getByTestId('deal-card').filter({ hasText: title }).click();
    await dealStatus(winner, 'AWAITING_SELLER');
    await expect(winner.getByTestId('deal-price')).toContainText('16 377 000');
    await expect(winner.getByTestId('deal-waiting')).toBeVisible();
    await expect(winner.getByTestId('deal-contacts')).toHaveCount(0);

    // Admin board: the deal waits for the seller; demo «перемотать срок» = 24 hours passed (AT05).
    await admin.goto(`${ADMIN}/deals`);
    await admin.getByTestId('board-col-AWAITING_SELLER').getByTestId('board-deal').filter({ hasText: title }).click();
    await dealStatus(admin, 'AWAITING_SELLER');
    await admin.getByTestId('demo-skip').click();
    await dealStatus(admin, 'SELLER_SILENT');
    await expect(admin.getByTestId('deal-card-tasks')).toContainText('Продавец молчит');
    await dealStatus(winner, 'SELLER_SILENT');

    // The seller is frozen: nothing but the answer on this deal. No new flats…
    await page.goto('/cabinet');
    await expect(page.getByTestId('frozen-deal-link')).toBeVisible();
    const denied = await page.request.post(`${API}/seller/lots`, { data: {}, headers: { 'x-csrf-token': (await page.context().cookies()).find((c) => c.name === 'jso_csrf')?.value ?? '' } });
    expect(denied.status()).toBe(403);
    expect(((await denied.json()) as { code: string }).code).toBe('ACCOUNT_FROZEN');
    // …but the answer is accepted and unfreezes the account.
    await page.getByTestId('frozen-deal-link').click();
    await expect(page.getByTestId('deal-frozen-banner')).toBeVisible();
    await page.getByTestId('deal-agree').click();
    await page.getByTestId('deal-agree-confirm').click();
    await dealStatus(page, 'NOTARY_PENDING');
    await expect(page.getByTestId('deal-frozen-banner')).toHaveCount(0);

    // Contacts are open to both sides only now; money: fee 5% of 16 377 000 = 818 850 = 500 000 from the entry fee
    // + 318 850 from the deposit, the seller gets 1 590 000 − 318 850 = 1 271 150 (docs/08 §2.3).
    await expect(page.getByTestId('contact-phone')).toContainText('+77000000022');
    await expect(page.getByTestId('deal-fee')).toContainText('818 850');
    await expect(page.getByTestId('deal-fee-from-listing')).toContainText('500 000');
    await expect(page.getByTestId('deal-fee-from-deposit')).toContainText('318 850');
    await expect(page.getByTestId('deal-money-net')).toContainText('1 271 150');
    await dealStatus(winner, 'NOTARY_PENDING');
    await expect(winner.getByTestId('contact-phone')).toContainText('+77000000010', T);
    await expect(winner.getByTestId('deal-remainder')).toContainText('14 787 000');
    // The deposit moved from the buyer's hold to the seller's balance, frozen under the deal.
    await page.goto('/cabinet/wallet');
    const dealHold = page.getByTestId('wallet-holds').locator('li', { hasText: title }).filter({ hasText: 'Оформление у нотариуса' });
    await expect(dealHold).toContainText('1 590 000');
    // The entry fee waits frozen next to it until the deal is completed.
    await expect(page.getByTestId('wallet-holds').locator('li', { hasText: title }).filter({ hasText: 'Гарантийный взнос' })).toContainText('500 000');
    await page.goBack();

    // Stage 7: the buyer opens a dispute; the admin answers both sides and resolves it, the deal goes on.
    await winner.getByTestId('dispute-open').click(T);
    await winner.getByTestId('dispute-new-text').fill('Продавец не выходит на связь, прошу помочь назначить встречу.');
    await winner.getByTestId('dispute-new-send').click();
    await expect(winner.getByTestId('dispute')).toHaveAttribute('data-status', 'OPEN', T);
    await expect(page.getByTestId('dispute')).toHaveAttribute('data-status', 'OPEN', T); // the seller sees it too
    await admin.goto(`${ADMIN}/disputes`);
    await admin.getByTestId('dispute-row').filter({ hasText: title }).getByTestId('dispute-open').click();
    await admin.getByTestId('dispute-reply-text').fill('Связались с продавцом, встреча будет назначена сегодня.');
    await admin.getByTestId('dispute-reply-send').click();
    await expect(admin.getByTestId('dispute-message')).toHaveCount(2, T);
    await expect(winner.getByTestId('dispute-message')).toHaveCount(2, T);
    await admin.getByTestId('dispute-resolve').click();
    await admin.getByTestId('reason-input').fill('Стороны договорились, сделка продолжается.');
    await admin.getByTestId('reason-confirm').click();
    await expect(admin.getByTestId('dispute-status')).toHaveAttribute('data-status', 'RESOLVED', T);
    await expect(winner.getByTestId('dispute-resolution')).toContainText('Стороны договорились', T);
    await admin.getByTestId('dispute-deal').click();

    // Admin appoints the notary meeting, then marks the contract as signed.
    await dealStatus(admin, 'NOTARY_PENDING');
    const when = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 11) + '10:00';
    await admin.getByTestId('meeting-at').fill(when);
    await admin.getByTestId('meeting-notary').fill('Нотариус Ахметова А. А.');
    await admin.getByTestId('meeting-address').fill('Алматы, пр. Абая 10, офис 5');
    await admin.getByTestId('meeting-save').click();
    await expect(admin.getByText('Сохранено')).toBeVisible();
    await expect(winner.getByTestId('deal-meeting')).toContainText('Нотариус Ахметова А. А.', T);
    await admin.getByTestId('deal-signed').click();
    await dealStatus(admin, 'COMPLETION_PENDING');
    await expect(admin.getByTestId('deal-complete')).toBeDisabled(); // AT10: not without both parties

    // Both parties confirm; the admin checks the payment and the documents and completes.
    await page.getByTestId('deal-confirm').click(T);
    await expect(page.getByTestId('deal-confirmed')).toBeVisible();
    await admin.getByTestId('check-payment').check();
    await admin.getByTestId('check-documents').check();
    await expect(admin.getByTestId('deal-complete')).toBeDisabled(); // only one side confirmed
    await winner.getByTestId('deal-confirm').click(T);
    await expect(winner.getByTestId('deal-confirmed')).toBeVisible();
    await expect(admin.getByTestId('deal-complete')).toBeEnabled(T);
    await admin.getByTestId('deal-complete').click();
    await dealStatus(admin, 'COMPLETED');
    await expect(admin.getByTestId('deal-timeline')).toContainText('Сделка завершена');
    await expect(admin.getByTestId('deal-timeline')).toContainText('Продавец молчит 24 часа');

    // Result: the seller has 1 271 150 available, nothing frozen under the deal or the entry fee; the runner-up got the
    // deposit back.
    await dealStatus(page, 'COMPLETED');
    await expect(page.getByTestId('deal-result')).toContainText('Сделка завершена');
    await dealStatus(winner, 'COMPLETED');
    await expect(winner.getByTestId('deal-result')).toContainText('Поздравляем');
    await expect(page.getByTestId('deal-fee-breakdown')).toContainText('Из взноса: 500 000');
    await page.goto('/cabinet/wallet');
    await expect(page.getByTestId('wallet-available')).toContainText('1 271 150');
    await expect(page.getByTestId('wallet-holds').locator('li', { hasText: title })).toHaveCount(0);
    await runnerUp.goto('/cabinet/wallet');
    await expect(runnerUp.getByTestId('wallet-holds').locator('li', { hasText: title })).toHaveCount(0);
    await admin.goto(`${ADMIN}/deals`);
    await expect(admin.getByTestId('closed-deal').filter({ hasText: title })).toHaveAttribute('data-status', 'COMPLETED');
  });

  test('deal pages fit a phone screen @mobile', async ({ page }) => {
    // the seeded completed deal of the foreign buyer
    await page.goto('/login');
    await page.getByTestId('demo-toggle').click();
    await page.getByTestId('demo-tab-accounts').click();
    await page.getByTestId('demo-login-foreigner').click();
    await expect(page).toHaveURL(/\/cabinet/);
    await page.goto('/cabinet/deals');
    await page.getByTestId('deal-card').first().click();
    await dealStatus(page, 'COMPLETED');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
