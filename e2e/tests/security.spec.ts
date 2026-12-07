import { mkdirSync } from 'node:fs';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { ADMIN, adminDemoLogin, siteDemoLogin, smsCode } from './helpers';

const T = { timeout: 20_000 };
const dir = process.env.SCREENS_DIR;
/** Screenshots for the stage report; only when SCREENS_DIR is set. */
async function shot(page: Page, name: string) {
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

async function adminPage(browser: Browser, key: string): Promise<Page> {
  const ctx = await browser.newContext({ locale: 'ru-RU', deviceScaleFactor: dir ? 2 : 1 });
  const p = await ctx.newPage();
  await adminDemoLogin(p, key);
  return p;
}

async function openUser(admin: Page, iin: string) {
  await admin.goto(`${ADMIN}/users`);
  await admin.getByTestId('users-search').fill(iin);
  await admin.locator('a[href^="/users/"]').first().click();
  await expect(admin.getByTestId('user-actions')).toBeVisible();
}

test.describe('stage 7: security', () => {
  test('payout: SMS code, money frozen, one admin asks, another approves, the bank gets it; all of it is in the audit log', async ({ page, browser }) => {
    test.setTimeout(180_000);
    const admin1 = await adminPage(browser, 'admin1');
    const admin2 = await adminPage(browser, 'admin2');

    // The seeded seller has 1 162 500 ₸ from a finished deal (stage 10: the entry fee counted towards the fee) and
    // requisites older than 24 hours.
    await siteDemoLogin(page, 'sellerOrg');
    // Demo: a sign-in from a new browser may close withdrawals; the admin lifts the pause on the user card.
    await openUser(admin1, '910707300003');
    await admin1.getByTestId('lift-cooldown').click();
    await expect(admin1.getByTestId('user-note')).toBeVisible();
    await shot(admin1, '06-admin-user-card');

    await page.goto('/cabinet/wallet');
    await expect(page.getByTestId('requisites-masked')).toContainText('KZ86 **** **** **** 0100');
    await expect(page.getByTestId('payout-blocked')).toHaveCount(0);
    await shot(page, '01-wallet-payout');
    await page.getByTestId('payout-open').click();
    await page.getByTestId('payout-amount').fill('250000');
    const since = Date.now() - 2000;
    await page.getByTestId('payout-send-code').click();
    const code = await smsCode(page, '+77000000011', since);
    await page.getByTestId('payout-code').fill(code);
    await shot(page, '02-payout-dialog');
    await page.getByTestId('payout-confirm').click();
    const mine = page.getByTestId('payout-row').first();
    await expect(mine).toHaveAttribute('data-status', 'AWAITING_APPROVAL', T);
    await expect(page.getByTestId('wallet-available')).toContainText('912 500', T); // 1 162 500 − 250 000 frozen
    await shot(page, '03-wallet-payout-waiting');

    // Admin 1 sends it for payment: nothing moves yet and he cannot approve his own request.
    await admin1.goto(`${ADMIN}/payouts`);
    const row1 = admin1.getByTestId('payout-row').first();
    await expect(row1).toContainText('250 000');
    await row1.getByTestId('payout-approve').click();
    await admin1.getByTestId('reason-input').fill('Реквизиты проверены, сделка завершена');
    await admin1.getByTestId('reason-confirm').click();
    await expect(row1.getByTestId('payout-own')).toBeVisible(T);
    await expect(row1).toHaveAttribute('data-status', 'AWAITING_APPROVAL');
    await shot(admin1, '04-admin-payouts');

    // Admin 2 sees the request in «Согласования» and approves: the money goes to the bank.
    await admin2.goto(`${ADMIN}/approvals`);
    const card = admin2.locator('[data-testid=approval][data-action=PAYOUT]').first();
    await expect(card).toContainText('250 000');
    await shot(admin2, '05-admin-approvals');
    await card.getByTestId('approval-approve').click();
    await expect(admin2.locator('[data-testid=approval][data-action=PAYOUT]')).toHaveCount(0, T);
    await admin2.goto(`${ADMIN}/payouts`);
    await expect(admin2.getByTestId('payout-row').first()).toHaveAttribute('data-status', 'SENT', T);
    await expect(mine).toHaveAttribute('data-status', 'SENT', T);
    await expect(page.getByTestId('wallet-available')).toContainText('912 500');

    // The audit log keeps the whole chain.
    await admin2.goto(`${ADMIN}/audit`);
    for (const action of ['PAYOUT_REQUESTED', 'PAYOUT_APPROVED', 'PAYOUT_SENT', 'DEMO_PAYOUT_COOLDOWN_LIFTED'])
      await expect(admin2.locator(`[data-testid=audit-row][data-action=${action}]`).first()).toBeVisible(T);
    await shot(admin2, '12-admin-audit');
    await expect(admin2.getByTestId('audit-export')).toBeVisible();
  });

  test('ban: one admin bans, the user sees why; lifting the ban needs two admins', async ({ page, browser }) => {
    test.setTimeout(180_000);
    const reason = `Подозрительные действия ${Date.now()}`;
    const admin1 = await adminPage(browser, 'admin1');
    const admin2 = await adminPage(browser, 'admin2');
    await siteDemoLogin(page, 'representative');

    await openUser(admin1, '870404400002');
    await expect(admin1.getByTestId('relations')).toBeVisible(); // D07: links to companies, for information only
    await admin1.getByTestId('user-ban').click();
    await admin1.getByTestId('ban-reason').fill(reason);
    await shot(admin1, '07-admin-ban-dialog');
    await admin1.getByTestId('ban-confirm').click();
    await expect(admin1.getByTestId('user-note')).toBeVisible(T);

    // Every session is closed at once; a new sign-in shows the screen with the reason and the support contacts.
    const tryLogin = async () => {
      await page.goto('/login');
      await page.getByTestId('demo-toggle').click();
      await page.getByTestId('demo-tab-accounts').click();
      await page.getByTestId('demo-login-representative').click();
    };
    await tryLogin();
    await expect(page.getByTestId('blocked-screen')).toBeVisible(T);
    await expect(page.getByTestId('blocked-reason')).toContainText(reason);
    await expect(page.getByTestId('blocked-contacts')).toBeVisible();
    await shot(page, '08-blocked-screen');

    // Admin 1 asks to lift the ban; it stays active until admin 2 approves.
    await admin1.goto(`${ADMIN}/sanctions`);
    const ban = admin1.getByTestId('ban-row').filter({ hasText: reason });
    await expect(ban).toHaveAttribute('data-status', 'ACTIVE');
    await ban.getByTestId('unban').click();
    await admin1.getByTestId('reason-input').fill('Разобрались: ошибка, пользователь не виноват');
    await admin1.getByTestId('reason-confirm').click();
    await expect(ban.getByTestId('unban-pending')).toBeVisible(T);
    await expect(ban).toHaveAttribute('data-status', 'ACTIVE');
    await shot(admin1, '09-admin-sanctions');
    await admin1.getByTestId('sanctions-tab-incidents').click();
    await admin1.waitForLoadState('networkidle'); // incidents come from the auction rules; a manual ban is not one
    await shot(admin1, '10-admin-incidents');

    await admin2.goto(`${ADMIN}/approvals`);
    const card = admin2.locator('[data-testid=approval][data-action=UNBAN]').first();
    await card.getByTestId('approval-approve').click();
    await expect(admin2.locator('[data-testid=approval][data-action=UNBAN]')).toHaveCount(0, T);
    await admin2.goto(`${ADMIN}/sanctions`);
    await expect(admin2.getByTestId('ban-row').filter({ hasText: reason })).toHaveAttribute('data-status', 'LIFTED', T);

    await page.getByTestId('blocked-back').click();
    await tryLogin();
    await expect(page).toHaveURL(/\/cabinet/, T);
  });

  test('wallet with the payout block fits a phone screen @mobile', async ({ page }) => {
    await siteDemoLogin(page, 'sellerOrg');
    await page.goto('/cabinet/wallet');
    await expect(page.getByTestId('requisites')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await shot(page, 'm-01-wallet-payout');
  });
});
