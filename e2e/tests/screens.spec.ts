import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { ADMIN, MVP_AUCTION, PRODUCTION_AUCTION, adminDemoLogin, dealStatus, finishedAuction, publishOpenLot, setAuctionSettings, siteDemoLogin, siteLogin } from './helpers';

/**
 * Screenshots for the customer (not a check): `SCREENS_DIR=/path pnpm test:e2e -- --grep @screens`.
 * Skipped in normal runs.
 */
const dir = process.env.SCREENS_DIR;
test.describe('screens @screens', () => {
  test.skip(!dir, 'SCREENS_DIR not set');
  test.use({ deviceScaleFactor: 2 });

  const shot = async (page: Page, name: string) => {
    mkdirSync(dir!, { recursive: true });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
  };

  test('site and admin screens', async ({ page, browser }, info) => {
    test.setTimeout(900_000);
    const p = info.project.name === 'mobile' ? 'mobile-' : '';
    await page.goto('/register');
    await shot(page, `${p}01-register-type`);
    await page.getByTestId('reg-type-person').click();
    await shot(page, `${p}02-register-iin`);
    await page.goto('/login');
    await shot(page, `${p}03-login`);
    // different accounts per project: the SMS resend interval is 60 s per phone
    if (p) await siteLogin(page, '880808400000', '+77000000010');
    else await siteLogin(page, '910707300003', '+77000000011');
    await shot(page, `${p}04-cabinet`);
    await page.getByTestId('demo-toggle').click();
    await shot(page, `${p}05-demo-panel`);
    await page.getByTestId('demo-toggle').click();
    await page.goto('/cabinet/lots/new');
    await page.getByTestId('pick-APARTMENT').click();
    await page.getByTestId('lot-proposedBaseTenge').fill('30000000');
    await shot(page, `${p}06-seller-lot-form`);
    await page.goto('/cabinet/lots');
    await page.waitForLoadState('networkidle');
    await shot(page, `${p}07-seller-lots`);

    const ctx = await browser.newContext({
      locale: 'ru-RU',
      viewport: page.viewportSize() ?? undefined,
      deviceScaleFactor: 2,
    });
    const admin = await ctx.newPage();
    await admin.goto(`${ADMIN}/login`);
    await shot(admin, `${p}10-admin-login`);
    await adminDemoLogin(admin, 'owner');
    for (const [path, name] of [
      ['/users', '11-admin-users'],
      ['/organizations', '12-admin-poa-queue'],
      ['/verifications', '13-admin-verifications'],
      ['/legal', '14-admin-legal'],
      ['/operator', '15-admin-operator'],
      ['/admins', '16-admin-admins'],
      ['/demo', '17-admin-demo'],
    ] as const) {
      await admin.goto(`${ADMIN}${path}`);
      await admin.waitForLoadState('networkidle');
      await shot(admin, `${p}${name}`);
    }
    // stage 3: moderation queue → lot card → publication → calendar (the seeded demo flat)
    await admin.goto(`${ADMIN}/moderation`);
    await admin.waitForLoadState('networkidle');
    await shot(admin, `${p}20-admin-moderation`);
    const open = admin
      .getByTestId('moderation-row')
      .filter({ hasText: 'ботанического сада' })
      .getByTestId('moderation-open');
    if (await open.isVisible()) {
      await open.click();
      await admin.getByTestId('checklist').waitFor();
      await shot(admin, `${p}21-admin-lot-review`);
      await publishOpenLot(admin);
      await shot(admin, `${p}22-admin-lot-published`);
    }
    for (const [path, name] of [
      ['/lots', '23-admin-lots'],
      ['/calendar', '24-admin-calendar'],
    ] as const) {
      await admin.goto(`${ADMIN}${path}`);
      await admin.waitForLoadState('networkidle');
      await shot(admin, `${p}${name}`);
    }
    await ctx.close();

    await page.goto('/');
    await page.getByTestId('lot-tile').first().waitFor();
    await shot(page, `${p}30-catalog`);
    await page.getByTestId('lot-tile').first().click();
    await page.getByTestId('lot-title').waitFor();
    await shot(page, `${p}31-lot-page`);

    // stage 4: deposit → admission → wallet (buyer 4 on desktop, buyer 1 on mobile), then the admin side
    const bctx = await browser.newContext({
      locale: 'ru-RU',
      viewport: page.viewportSize() ?? undefined,
      deviceScaleFactor: 2,
    });
    const buyer = await bctx.newPage();
    await siteDemoLogin(buyer, p ? 'buyer1' : 'buyer4');
    let lotId = '';
    if (!p) {
      await buyer.goto('/');
      await buyer.getByTestId('lot-tile').filter({ hasText: 'Самал-2' }).first().click();
      await buyer.getByTestId('lot-title').waitFor();
      lotId = buyer.url().split('/').pop()!;
      await buyer.getByTestId('participate').click();
      await buyer.getByTestId('participate-lot').waitFor();
      await buyer.getByTestId('accept-DEPOSIT_TERMS').check();
      await buyer.getByTestId('accept-PUBLIC_OFFER').check();
      await shot(buyer, '40-participate');
      await buyer.getByTestId('pay-deposit').click();
      await buyer.getByTestId('demo-pay-success').waitFor();
      await shot(buyer, '41-demo-pay');
      await buyer.getByTestId('demo-pay-success').click();
      await buyer.getByTestId('admitted-name').waitFor();
      await shot(buyer, '42-admitted');
    }
    await buyer.goto('/cabinet/wallet');
    await buyer.getByTestId('wallet-entry').first().waitFor();
    await shot(buyer, `${p}43-wallet`);
    await buyer.goto('/cabinet/participations');
    await buyer.getByTestId('my-participations').waitFor();
    await shot(buyer, `${p}44-my-participations`);
    const mobileBuyer = p ? buyer : null;
    if (!mobileBuyer) await bctx.close();

    if (!p) {
      const actx = await browser.newContext({ locale: 'ru-RU', deviceScaleFactor: 2 });
      const adm = await actx.newPage();
      await adminDemoLogin(adm, 'admin1');
      await adm.goto(`${ADMIN}/lots/${lotId}`);
      await adm.getByTestId('admission-row').first().waitFor();
      await shot(adm, '45-admin-admissions');
      await adm.goto(`${ADMIN}/payments`);
      await adm.getByTestId('payment-row').first().waitFor();
      await shot(adm, '46-admin-payments');
      await adm.goto(`${ADMIN}/finance`);
      await adm.getByTestId('journal-row').first().waitFor();
      await shot(adm, '47-admin-finance');
      // stage 5: live auction on the demo flat — two bidders, a guest, the admin monitor, pause, the result
      const open = async (key: string) => {
        const c = await browser.newContext({ locale: 'ru-RU', deviceScaleFactor: 2 });
        const pg = await c.newPage();
        await siteDemoLogin(pg, key);
        await pg.goto(`/lots/${lotId}/auction`);
        await pg.getByTestId('dutch-panel').waitFor(); // before the session (stage 11: the descent)
        return pg;
      };
      const u1 = await open('buyer1');
      const u2 = await open('buyer2');
      const gctx = await browser.newContext({ locale: 'ru-RU', deviceScaleFactor: 2 });
      const guest = await gctx.newPage();
      await guest.goto(`/lots/${lotId}/auction`);
      await guest.getByTestId('dutch-panel').waitFor();
      await shot(u1, '50-auction-before-start');
      await adm.goto(`${ADMIN}/monitor`);
      const row = adm.getByTestId('monitor-row').filter({ hasText: 'Самал-2' });
      await row.getByTestId('start-soon').click();
      await u1.getByTestId('bid-button').waitFor({ timeout: 30_000 });
      await shot(u1, '51-auction-first-bid');
      await u1.getByTestId('bid-button').click();
      await u1.getByTestId('confirm-amount').waitFor();
      await shot(u1, '52-auction-confirm');
      await u1.getByTestId('confirm-bid').click();
      await u1.getByTestId('you-lead').waitFor();
      // Each buyer bids on the price on their screen: wait until the previous bid has arrived (a deployed stand
      // delivers it a few hundred milliseconds later).
      await expect(u2.getByTestId('auction-bids-count')).toHaveText('Ставок: 1');
      await u2.getByTestId('bid-button').click();
      await u2.getByTestId('confirm-bid').click();
      await u2.getByTestId('you-lead').waitFor();
      await expect(u1.getByTestId('auction-bids-count')).toHaveText('Ставок: 2');
      await u1.getByTestId('bid-button').click();
      await u1.getByTestId('confirm-bid').click();
      await u1.getByTestId('you-lead').waitFor();
      await shot(u1, '53-auction-leader');
      await u2.getByTestId('outbid').waitFor();
      await shot(u2, '54-auction-outbid');
      await shot(guest, '55-auction-guest');
      await adm.waitForTimeout(2500);
      await shot(adm, '56-admin-monitor');
      await row.getByTestId('pause').click();
      await adm.getByTestId('reason-input').fill('Проверка связи');
      await adm.getByTestId('reason-confirm').click();
      await u2.getByTestId('paused').waitFor();
      await shot(u2, '57-auction-paused');
      await row.getByTestId('resume').click();
      await adm.getByTestId('reason-input').fill('Связь проверена');
      await adm.getByTestId('reason-confirm').click();
      await u1.getByTestId('last-seconds').waitFor({ timeout: 60_000 });
      await shot(u1, '58-auction-last-seconds');
      await u1.getByTestId('auction-result').waitFor({ timeout: 30_000 });
      await shot(u1, '59-auction-won');
      await u1.getByTestId('protocol-link').click();
      await u1.getByTestId('protocol-pdf').waitFor({ timeout: 20_000 });
      await shot(u1, '60-protocol');
      await row.getByRole('link').first().click();
      await adm.getByTestId('admin-bid-row').first().waitFor();
      await shot(adm, '61-admin-auction-bids');
      await gctx.close();

      // losers' deposits are on their way back
      await adm.goto(`${ADMIN}/payments`);
      await adm.getByTestId('tab-refunds').click();
      await adm.getByTestId('refund-row').first().waitFor();
      await adm.waitForTimeout(4000);
      await shot(adm, '48-admin-refunds');

      // stage 6: the deal on the sold demo flat — the seller is silent, then agrees; notary; completion
      const hi = { deviceScaleFactor: 2 };
      await u1.goto('/cabinet/deals');
      await u1.getByTestId('deal-card').first().click();
      await dealStatus(u1, 'AWAITING_SELLER');
      await shot(u1, '70-buyer-deal-waiting');
      const sctx = await browser.newContext({ locale: 'ru-RU', ...hi });
      const seller = await sctx.newPage();
      await siteDemoLogin(seller, 'seller');
      await seller.goto('/cabinet/deals');
      await seller.getByTestId('deal-card').first().waitFor();
      await shot(seller, '71-seller-deals');
      await seller.getByTestId('deal-card').first().click();
      await seller.getByTestId('deal-agree').waitFor();
      await shot(seller, '72-seller-deal-question');
      await seller.getByTestId('deal-refuse').click();
      await seller.getByTestId('refuse-send-code').waitFor();
      await shot(seller, '73-seller-refuse-warning');
      await seller.keyboard.press('Escape');
      await seller.reload();
      await adm.goto(`${ADMIN}/deals`);
      await adm.getByTestId('board-deal').first().waitFor();
      await shot(adm, '74-admin-deals-board');
      await adm.getByTestId('board-col-AWAITING_SELLER').getByTestId('board-deal').first().click();
      await adm.getByTestId('demo-skip').click();
      await dealStatus(adm, 'SELLER_SILENT');
      await shot(adm, '75-admin-deal-seller-silent');
      await dealStatus(seller, 'SELLER_SILENT');
      await seller.getByTestId('deal-frozen-banner').waitFor();
      await shot(seller, '76-seller-frozen');
      await seller.getByTestId('deal-agree').click();
      await seller.getByTestId('deal-agree-confirm').waitFor();
      await shot(seller, '77-seller-agree-confirm');
      await seller.getByTestId('deal-agree-confirm').click();
      await dealStatus(seller, 'NOTARY_PENDING');
      await dealStatus(adm, 'NOTARY_PENDING');
      await adm.getByTestId('meeting-at').fill(new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 11) + '11:00');
      await adm.getByTestId('meeting-notary').fill('Нотариус Ахметова А. А.');
      await adm.getByTestId('meeting-address').fill('Алматы, пр. Абая 10, офис 5');
      await adm.getByTestId('meeting-save').click();
      await adm.getByText('Сохранено').waitFor();
      await shot(adm, '78-admin-deal-notary');
      await seller.getByText('Нотариус Ахметова А. А.').waitFor({ timeout: 20_000 });
      await shot(seller, '79-seller-deal-notary');
      await u1.getByText('Нотариус Ахметова А. А.').waitFor({ timeout: 20_000 });
      await shot(u1, '80-buyer-deal-notary');
      await adm.getByTestId('deal-signed').click();
      await dealStatus(adm, 'COMPLETION_PENDING');
      await seller.getByTestId('deal-confirm').click({ timeout: 20_000 });
      await u1.getByTestId('deal-confirm').waitFor({ timeout: 20_000 });
      await shot(u1, '81-buyer-confirm');
      await u1.getByTestId('deal-confirm').click();
      await adm.getByTestId('check-payment').check();
      await adm.getByTestId('check-documents').check();
      await adm.locator('[data-testid=deal-complete]:enabled').waitFor({ timeout: 20_000 });
      await shot(adm, '82-admin-final-review');
      await adm.getByTestId('deal-complete').click({ timeout: 20_000 });
      await dealStatus(adm, 'COMPLETED');
      await shot(adm, '83-admin-deal-completed');
      await dealStatus(seller, 'COMPLETED');
      await shot(seller, '84-seller-deal-completed');
      await seller.goto('/cabinet/wallet');
      await seller.getByTestId('wallet-entry').first().waitFor();
      await shot(seller, '85-seller-wallet');
      await sctx.close();

      // stage 6: the buyer's default on another flat — two admins, the penalty, the offer to the runner-up
      const dctx = await browser.newContext({ locale: 'ru-RU', ...hi });
      const s2 = await dctx.newPage();
      const flat = 'Квартира на Сатпаева (пример дефолта)';
      await setAuctionSettings(browser, MVP_AUCTION); // the MVP auction of stage 6: no descent, quorum 1
      const d = await finishedAuction(browser, s2, flat, 'buyer2', 'buyer3', hi);
      await setAuctionSettings(browser, PRODUCTION_AUCTION);
      await s2.goto('/cabinet/deals');
      await s2.getByTestId('deal-card').filter({ hasText: flat }).click();
      await s2.getByTestId('deal-agree').click();
      await s2.getByTestId('deal-agree-confirm').click();
      await dealStatus(s2, 'NOTARY_PENDING');
      await d.winner.getByTestId('deals-link').click();
      await d.winner.getByTestId('deal-card').filter({ hasText: flat }).click();
      await d.winner.getByTestId('deal-buyer-refuse').click();
      await d.winner.getByTestId('refuse-send-code').click();
      await d.winner.getByTestId('refuse-code').fill('000000');
      await shot(d.winner, '86-buyer-refuse');
      await d.winner.getByTestId('refuse-confirm').click();
      await dealStatus(d.winner, 'BUYER_DEFAULT_REVIEW');
      await d.admin.goto(`${ADMIN}/deals`);
      await d.admin.getByTestId('board-col-BUYER_DEFAULT_REVIEW').getByTestId('board-deal').filter({ hasText: flat }).waitFor({ timeout: 20_000 });
      await shot(d.admin, '87-admin-board-review');
      await d.admin.getByTestId('board-col-BUYER_DEFAULT_REVIEW').getByTestId('board-deal').filter({ hasText: flat }).click();
      await d.admin.getByTestId('deal-default').click();
      await d.admin.getByTestId('default-percent-50').check();
      await d.admin.getByTestId('default-reason').fill('Покупатель объяснил: кнопку нажал ребёнок');
      await shot(d.admin, '88-admin-default-request');
      await d.admin.getByTestId('default-send').click();
      await d.admin.getByTestId('approval-own').waitFor();
      await shot(d.admin, '89-admin-own-request');
      const a2ctx = await browser.newContext({ locale: 'ru-RU', ...hi });
      const adm2 = await a2ctx.newPage();
      await adminDemoLogin(adm2, 'admin2');
      await adm2.goto(d.admin.url());
      await adm2.getByTestId('approval-approve').waitFor();
      await shot(adm2, '90-admin2-approval');
      await adm2.getByTestId('approval-approve').click();
      await dealStatus(adm2, 'BUYER_DEFAULTED');
      await shot(adm2, '91-admin-penalty-and-offer');
      await dealStatus(s2, 'BUYER_DEFAULTED');
      await shot(s2, '92-seller-compensation');
      await d.runnerUp.goto('/cabinet/deals');
      await d.runnerUp.getByTestId('offer-accept').waitFor();
      await shot(d.runnerUp, '93-runner-up-offer');
      await a2ctx.close();
      await dctx.close();
      await actx.close();
    }
    if (mobileBuyer) {
      // mobile runs after desktop: the demo auction is finished, buyer 1 is the winner
      await mobileBuyer.getByTestId('my-participations').locator('a').first().click();
      await mobileBuyer.getByTestId('auction-price').waitFor();
      await shot(mobileBuyer, `${p}59-auction-won`);
      await mobileBuyer.getByTestId('protocol-link').click();
      await mobileBuyer.getByTestId('protocol-number').waitFor();
      await shot(mobileBuyer, `${p}60-protocol`);
      await mobileBuyer.goto('/cabinet/deals');
      await mobileBuyer.getByTestId('deal-card').first().waitFor();
      await shot(mobileBuyer, `${p}70-deals`);
      await mobileBuyer.getByTestId('deal-card').first().click();
      await mobileBuyer.getByTestId('deal-status').waitFor();
      await shot(mobileBuyer, `${p}71-deal`);
      await bctx.close();
    }
  });
});
