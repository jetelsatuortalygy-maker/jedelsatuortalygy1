import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { ADMIN, addPhoto, adminDemoLogin, dealStatus, payEntryFee, rnd, siteDemoLogin, uploadDoc } from './helpers';

/** Screenshots for the stage report (guide §9): only when SCREENS_DIR is set, named desktop-NN-… / mobile-NN-…. */
const dir = process.env.SCREENS_DIR;
async function shot(page: Page, name: string) {
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

const DEMO_DEAL = '1-комнатная квартира на Левом берегу';
const T = { timeout: 20_000 };

test.describe('stage 10: seller entry fee', () => {
  test.use({ deviceScaleFactor: dir ? 2 : 1 });

  test('the seller pays the entry fee in the lot form, sends the lot to moderation and sees the fee in the wallet and the deal @mobile', async ({ page, browser }, info) => {
    test.setTimeout(240_000);
    const p = info.project.name === 'mobile' ? 'mobile' : 'desktop';
    const title = `Квартира со взносом ${Date.now()}`;
    // On the phone run the individual seller is already banned by z-deal-default (the desktop run ends with it).
    await siteDemoLogin(page, p === 'mobile' ? 'sellerOrg' : 'seller');
    await page.goto('/cabinet/lots/new');
    await page.getByTestId('pick-APARTMENT').click();
    // One rate for everybody: the «рекламирую сам» 2% choice is switched off (docs/08 §2.4).
    await expect(page.getByTestId('lot-selfAds')).toHaveCount(0);
    await page.getByTestId('attr-cadastralNumber').fill(`20:316:${rnd()}:${rnd()}`);
    await page.getByTestId('attr-areaM2').fill('47,8');
    await page.getByTestId('attr-rooms').fill('2');
    await page.getByTestId('attr-floor').fill('3');
    await page.getByTestId('attr-floorsTotal').fill('9');
    await page.getByTestId('lot-addressFull').fill('Алматы, ул. Жандосова 58, кв. 19');
    await page.getByTestId('lot-addressPublic').fill('Бостандыкский р-н, ул. Жандосова');
    await page.getByTestId('lot-proposedBaseTenge').fill('28000000');
    await page.getByTestId('lot-title').fill(title);
    await page.getByTestId('lot-description').fill('Тихая квартира во дворе, рядом школа и сквер. Документы готовы к сделке.');
    await page.getByTestId('lot-save').click();
    await expect(page).toHaveURL(/\/cabinet\/lots\/[0-9a-f-]{36}$/);
    const lotId = page.url().split('/').pop()!;
    await addPhoto(page);
    await uploadDoc(page, 'title_doc', 'pravo.pdf');
    await uploadDoc(page, 'encumbrance_cert', 'spravka.pdf');

    // The fee block: amount, the rule, «не оплачен»; it is the last missing step.
    const fee = page.getByTestId('listing-fee');
    await expect(fee).toContainText('500 000');
    await expect(fee).toContainText('Взнос засчитывается в комиссию 5% после продажи');
    await expect(fee).toContainText('При отказе от продажи после торгов взнос не возвращается');
    await expect(page.getByTestId('submit-missing')).toContainText('Оплатите гарантийный взнос');
    await shot(page, `${p}-01-lot-fee-unpaid`);
    // The server is the source of truth: without the fee the lot is not accepted (AT30).
    await page.getByTestId('lot-submit').click();
    await expect(page.getByText('Сначала оплатите гарантийный взнос')).toBeVisible();

    await payEntryFee(page);
    await expect(page.getByTestId('submit-ready')).toBeVisible();
    await expect(page.getByTestId('listing-fee-refund-open')).toBeVisible();
    await shot(page, `${p}-02-lot-fee-paid`);
    await page.getByTestId('lot-submit').click();
    await expect(page.getByText('На модерации').first()).toBeVisible();
    // After submission the fee goes back only by the rules.
    await expect(page.getByTestId('listing-fee-refund-open')).toHaveCount(0);
    await expect(fee).toContainText('возвращается только по правилам');

    // The wallet: the fee is frozen under the lot; the history has the payment.
    await page.goto('/cabinet/wallet');
    const hold = page.getByTestId('wallet-holds').locator('li', { hasText: title });
    await expect(hold).toContainText('Гарантийный взнос по лоту');
    await expect(hold).toContainText('500 000');
    await expect(page.getByTestId('wallet-entry').filter({ hasText: title }).first()).toContainText('Оплата гарантийного взноса');
    await shot(page, `${p}-03-wallet-fee`);

    // Rules: the fee paragraph; the 2% rate is not mentioned while it is switched off.
    await page.goto('/rules');
    await expect(page.getByTestId('rules-listing-fee')).toContainText('500 000');
    await expect(page.getByTestId('rules-listing-fee')).toContainText('150 000');
    await expect(page.getByTestId('rules-list')).not.toContainText('2%');

    // The completed demo deal (13 250 000 ₸): 662 500 = 500 000 from the entry fee + 162 500 from the deposit.
    const director = await browser.newContext({ locale: 'ru-RU', viewport: page.viewportSize() ?? undefined, deviceScaleFactor: dir ? 2 : 1, isMobile: p === 'mobile', hasTouch: p === 'mobile' });
    const d = await director.newPage();
    await siteDemoLogin(d, 'sellerOrg');
    await d.goto('/cabinet/deals');
    await d.getByTestId('deal-card').filter({ hasText: DEMO_DEAL }).click();
    await dealStatus(d, 'COMPLETED');
    await expect(d.getByTestId('deal-fee')).toContainText('662 500');
    await expect(d.getByTestId('deal-fee-breakdown')).toContainText('Из взноса: 500 000');
    await expect(d.getByTestId('deal-fee-breakdown')).toContainText('из аванса: 162 500');
    await expect(d.getByTestId('deal-fee-breakdown')).toContainText('К выводу: 1 162 500');
    await shot(d, `${p}-04-deal-breakdown`);
    await director.close();

    if (p === 'mobile') {
      // Nothing is wider than the phone.
      for (const path of [`/cabinet/lots/${lotId}`, '/cabinet/wallet']) {
        await page.goto(path);
        await page.waitForLoadState('networkidle');
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), path).toBeLessThanOrEqual(0);
      }
      return;
    }

    // Admin: the fee on the lot card, the 2% switch is gone from publication.
    const ctx = await browser.newContext({ locale: 'ru-RU', deviceScaleFactor: dir ? 2 : 1 });
    const admin = await ctx.newPage();
    await adminDemoLogin(admin, 'owner');
    await admin.goto(`${ADMIN}/lots/${lotId}`);
    await expect(admin.getByTestId('admin-listing-fee-state')).toHaveText('Оплачен');
    await expect(admin.getByTestId('admin-listing-fee')).toContainText('500 000');
    await expect(admin.getByTestId('publish-fee-blocked')).toHaveCount(0);
    await expect(admin.getByText('выбор 2% выключен в настройках')).toBeVisible();
    await shot(admin, 'desktop-05-admin-lot-fee');

    // The withdraw dialog of a published lot: return or keep the fee, with the rule (nothing is withdrawn here).
    await page.goto('/');
    await page.getByTestId('lot-tile').filter({ hasText: 'Талгар' }).first().click();
    await expect(page).toHaveURL(/\/lots\/[0-9a-f-]{36}$/);
    const published = page.url().split('/').pop()!;
    await admin.goto(`${ADMIN}/lots/${published}`);
    await admin.getByTestId('withdraw').click();
    const dialog = admin.getByTestId('withdraw-dialog');
    await expect(dialog).toContainText('Гарантийный взнос 500 000');
    await expect(admin.getByTestId('withdraw-fee-refund')).toBeChecked(); // the platform's own initiative
    await expect(dialog).toContainText('снятие по просьбе продавца — взнос удерживается');
    await admin.getByTestId('reason-input').fill('Проверка окна снятия');
    await admin.waitForTimeout(300);
    await admin.screenshot({ path: dir ? `${dir}/desktop-06-admin-withdraw.png` : test.info().outputPath('withdraw.png') });
    await dialog.getByRole('button', { name: 'Отмена' }).click();
    await expect(dialog).toHaveCount(0);

    // Finance: the frozen entry fees and the revenue from kept ones; the reconciliation checks the fee holds.
    await admin.goto(`${ADMIN}/finance`);
    await expect(admin.getByTestId('fin-listingFeesFrozen')).not.toHaveText(/^0\s₸$/, T);
    await expect(admin.getByTestId('reconcile')).toHaveAttribute('data-ok', 'true');
    await expect(admin.getByTestId('reconcile-fees')).toBeVisible();
    await shot(admin, 'desktop-07-admin-finance');

    // Payments: the purpose column and filter.
    await admin.goto(`${ADMIN}/payments`);
    await admin.getByTestId('purpose-filter').selectOption('LISTING_FEE');
    await expect(admin.locator('[data-testid=payment-row][data-purpose=LISTING_FEE]').filter({ hasText: title })).toHaveCount(1, T);
    await expect(admin.locator('[data-testid=payment-row][data-purpose=DEPOSIT]')).toHaveCount(0);
    await shot(admin, 'desktop-08-admin-payments');

    // The completed demo deal on the admin card: the split of the commission.
    await admin.goto(`${ADMIN}/deals`);
    await admin.getByTestId('closed-deal').filter({ hasText: DEMO_DEAL }).getByRole('link').first().click();
    await dealStatus(admin, 'COMPLETED');
    await expect(admin.getByTestId('deal-fee-from-listing')).toContainText('500 000');
    await expect(admin.getByTestId('deal-fee-from-deposit')).toContainText('162 500');
    await shot(admin, 'desktop-09-admin-deal');

    // Settings: the owner edits the fee (amounts by kind, the winner's share, the 2% switch).
    await admin.goto(`${ADMIN}/settings`);
    const settings = admin.getByTestId('fee-settings');
    await expect(admin.getByTestId('fee-default')).toHaveValue('500000');
    await expect(admin.getByTestId('fee-cat-VEHICLE')).toHaveValue('150000');
    await expect(admin.getByTestId('fee-share')).toHaveValue('50');
    await expect(admin.getByTestId('selfads-enabled')).not.toBeChecked();
    await expect(settings).toBeVisible();
    await shot(admin, 'desktop-10-admin-fee-settings');
    await ctx.close();
  });
});
