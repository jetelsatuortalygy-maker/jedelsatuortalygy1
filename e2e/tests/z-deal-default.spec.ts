import { expect, test } from '@playwright/test';
import { ADMIN, adminDemoLogin, dealStatus, finishedAuction, useMvpAuctionSettings } from './helpers';

const T = { timeout: 20_000 };

/**
 * Runs last on purpose (the file name): it ends with permanent bans of demo accounts (buyer 3 and the seller).
 */
test.describe('stage 6: defaults and bans', () => {
  // MVP-style auctions in this file: no descent, applications until the start, quorum 1 (stage 11 defaults are back after it).
  useMvpAuctionSettings();

  test('§21.3: buyer refuses → two admins, 50% penalty split → offer to the runner-up → new deal → seller refuses and is banned (AT06–AT09, AT21)', async ({ page, browser }) => {
    test.setTimeout(360_000);
    const title = `Квартира дефолт ${Date.now()}`;
    const { admin, runnerUp, winner } = await finishedAuction(browser, page, title, 'buyer1', 'buyer3');

    // The seller agrees.
    await page.goto('/cabinet/deals');
    await page.getByTestId('deal-card').filter({ hasText: title }).click();
    await dealStatus(page, 'AWAITING_SELLER');
    await page.getByTestId('deal-agree').click();
    await page.getByTestId('deal-agree-confirm').click();
    await dealStatus(page, 'NOTARY_PENDING');

    // The buyer refuses with an SMS code: nothing happens automatically, the admin decides.
    await winner.getByTestId('deals-link').click();
    await winner.getByTestId('deal-card').filter({ hasText: title }).click();
    await dealStatus(winner, 'NOTARY_PENDING');
    await winner.getByTestId('deal-buyer-refuse').click();
    await winner.getByTestId('refuse-send-code').click();
    await winner.getByTestId('refuse-code').fill('000000');
    await winner.getByTestId('refuse-confirm').click();
    await dealStatus(winner, 'BUYER_DEFAULT_REVIEW');
    await expect(winner.getByTestId('deal-review')).toBeVisible();

    // Admin 1 asks for the default with a 50% penalty; the same admin cannot approve it (AT21).
    await admin.goto(`${ADMIN}/deals`);
    await expect(admin.getByTestId('deal-task').filter({ hasText: title })).toHaveAttribute('data-type', 'BUYER_DEFAULT_REVIEW', T);
    await admin.getByTestId('board-col-BUYER_DEFAULT_REVIEW').getByTestId('board-deal').filter({ hasText: title }).click();
    await admin.getByTestId('deal-default').click();
    await admin.getByTestId('default-percent-50').check();
    await admin.getByTestId('default-reason').fill('Покупатель объяснил: кнопку нажал ребёнок (e2e)');
    await admin.getByTestId('default-send').click();
    await expect(admin.getByTestId('approval-own')).toBeVisible();
    await expect(admin.getByTestId('approval-approve')).toHaveCount(0);
    const dealUrl = admin.url();
    const dealId = dealUrl.split('/').pop()!;
    const own = await admin.request.get(`${ADMIN}/api/v1/admin/deals/${dealId}`);
    const approvalId = ((await own.json()) as { approvals: Array<{ id: string }> }).approvals[0]!.id;
    const csrf = (await admin.context().cookies()).find((c) => c.name === 'jso_admin_csrf')?.value ?? '';
    const same = await admin.request.post(`${ADMIN}/api/v1/admin/approvals/${approvalId}/decide`, {
      data: { approve: true },
      headers: { 'x-csrf-token': csrf, 'idempotency-key': `e2e-same-${Date.now()}` },
    });
    expect(same.status()).toBe(403);
    expect(((await same.json()) as { code: string }).code).toBe('APPROVAL_SAME_ADMIN');
    await dealStatus(admin, 'BUYER_DEFAULT_REVIEW');

    // Admin 2 approves: penalty 795 000 split 397 500 / 397 500, the other 795 000 goes back to the card (AT07, AT08).
    const ctx2 = await browser.newContext({ locale: 'ru-RU' });
    const admin2 = await ctx2.newPage();
    await adminDemoLogin(admin2, 'admin2');
    await admin2.goto(dealUrl);
    await admin2.getByTestId('approval-approve').click();
    await dealStatus(admin2, 'BUYER_DEFAULTED');
    await expect(admin2.getByTestId('penalty-seller')).toContainText('397 500');
    await expect(admin2.getByTestId('penalty-platform')).toContainText('397 500');
    await expect(admin2.getByTestId('penalty-refund')).toContainText('795 000');
    await expect(admin2.getByTestId('deal-offer')).toHaveAttribute('data-status', 'SENT');
    // The seller got the compensation; the defaulted buyer is banned and signed out.
    await dealStatus(page, 'BUYER_DEFAULTED');
    await expect(page.getByTestId('deal-result')).toContainText('397 500');
    await winner.goto('/cabinet');
    await expect(winner).toHaveURL(/\/login/, T);

    // The runner-up is offered the flat at their own last bid, accepts, and a new deal starts (AT09).
    await runnerUp.goto('/cabinet/deals');
    const offer = runnerUp.getByTestId('offer-card').filter({ hasText: title });
    await expect(offer.getByTestId('offer-accept')).toContainText('15 900 000');
    await offer.getByTestId('offer-accept').click();
    await expect(offer.getByTestId('offer-result')).toBeVisible(T);
    await offer.getByTestId('offer-result').getByRole('link').click();
    await dealStatus(runnerUp, 'AWAITING_SELLER');
    await expect(runnerUp.getByTestId('deal-price')).toContainText('15 900 000');
    await expect(admin2.getByTestId('deal-offer')).toHaveAttribute('data-status', 'ACCEPTED', T);

    // The seller refuses the new deal with an SMS code: permanent ban, the deposit goes back to the buyer (AT06).
    await page.goto('/cabinet/deals');
    await page.getByTestId('deal-card').filter({ hasText: title }).filter({ hasText: 'Ждём ответ продавца' }).click();
    await dealStatus(page, 'AWAITING_SELLER');
    // The warning names the entry fee that will not come back (docs/08 §2.2).
    await expect(page.getByTestId('deal-answer')).toContainText('Взнос 500 000');
    await page.getByTestId('deal-refuse').click();
    await page.getByTestId('refuse-send-code').click();
    await page.getByTestId('refuse-code').fill('000000');
    await page.getByTestId('refuse-confirm').click();
    await dealStatus(runnerUp, 'SELLER_REFUSED');
    await expect(runnerUp.getByTestId('deal-result')).toContainText('Продавец отказался');
    // Half of the seller's entry fee goes to the winner of this deal, to the available balance (AT32).
    await expect(runnerUp.getByTestId('deal-compensation')).toContainText('250 000', T);
    await page.goto('/cabinet');
    await expect(page).toHaveURL(/\/login/, T);
    await runnerUp.goto('/cabinet/wallet');
    await expect(runnerUp.getByTestId('wallet-holds').locator('li', { hasText: title })).toHaveCount(0, T);
    await admin2.getByTestId('next-deal-link').click();
    await dealStatus(admin2, 'SELLER_REFUSED');
    await expect(admin2.getByTestId('deal-timeline')).toContainText('Продавец отказался');
  });
});
