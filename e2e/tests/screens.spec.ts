import { mkdirSync } from 'node:fs';
import { test, type Page } from '@playwright/test';
import { ADMIN, adminDemoLogin, publishOpenLot, siteDemoLogin, siteLogin } from './helpers';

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
    test.setTimeout(300_000);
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
    const open = admin.getByTestId('moderation-open').first();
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
        await pg.getByTestId('auction-price').waitFor();
        return pg;
      };
      const u1 = await open('buyer1');
      const u2 = await open('buyer2');
      const gctx = await browser.newContext({ locale: 'ru-RU', deviceScaleFactor: 2 });
      const guest = await gctx.newPage();
      await guest.goto(`/lots/${lotId}/auction`);
      await guest.getByTestId('auction-price').waitFor();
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
      await u2.getByTestId('bid-button').click();
      await u2.getByTestId('confirm-bid').click();
      await u2.getByTestId('you-lead').waitFor();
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
      await bctx.close();
    }
  });
});
