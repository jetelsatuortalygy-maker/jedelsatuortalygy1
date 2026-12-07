import { expect, test } from '@playwright/test';
import { adminDemoLogin, adminPublish, createAndSubmit, siteLogin, switchLang, useMvpAuctionSettings } from './helpers';

test.describe('stage 3: flats, moderation, catalog', () => {
  // MVP-style auctions in this file: no descent, applications until the start, quorum 1 (stage 11 defaults are back after it).
  useMvpAuctionSettings();

  test('«Готово»: seller lists a flat → admin publishes at 30 000 000 → catalog shows 15 900 000 with a countdown; users are notified', async ({
    page,
    browser,
  }) => {
    const title = `Квартира e2e ${Date.now()}`;
    await siteLogin(page, '880808400000', '+77000000010');
    const lotId = await createAndSubmit(page, title);

    const ctx = await browser.newContext({ locale: 'ru-RU' });
    const admin = await ctx.newPage();
    await adminDemoLogin(admin, 'admin1');
    await adminPublish(admin, lotId);
    await ctx.close();

    await page.goto('/');
    const tile = page.getByTestId('lot-tile').filter({ hasText: title });
    await expect(tile).toContainText('15 900 000');
    await expect(tile.getByTestId('countdown')).toBeVisible();
    await tile.click();
    await expect(page.getByTestId('lot-title')).toHaveText(title);
    await expect(page.getByText('1 590 000')).toBeVisible();
    await expect(page.getByTestId('dutch-starts-in')).toBeVisible(); // the countdown of the pre-session panel
    await expect(page.getByText('ул. Сатпаева 30')).toHaveCount(0); // full address stays private

    await switchLang(page, 'en');
    await expect(page.getByText('Start price', { exact: true }).first()).toBeVisible();

    const buyer = await browser.newContext({ locale: 'ru-RU' });
    const bp = await buyer.newPage();
    await siteLogin(bp, '990101300013', '+77000000024');
    await expect(bp.getByTestId('notifications')).toContainText('Назначены торги');
    await buyer.close();
  });

  test('seller asks to withdraw before the first bid; admin withdraws it with a reason', async ({
    page,
    browser,
  }) => {
    const title = `Снятие e2e ${Date.now()}`;
    await siteLogin(page, '910707300003', '+77000000011');
    const lotId = await createAndSubmit(page, title);
    const ctx = await browser.newContext({ locale: 'ru-RU' });
    const admin = await ctx.newPage();
    await adminDemoLogin(admin, 'admin2');
    await adminPublish(admin, lotId);

    await page.reload();
    await page.getByTestId('withdraw-request').click();
    await page.getByTestId('withdraw-reason').fill('Передумал продавать');
    await page.getByTestId('withdraw-confirm').click();
    await expect(page.getByText(/Запрос на снятие отправлен/)).toBeVisible();

    await admin.reload();
    await expect(admin.getByText('Продавец просит снять: Передумал продавать')).toBeVisible();
    await admin.getByTestId('withdraw').click();
    await admin.getByTestId('reason-input').fill('Просьба продавца до первой заявки');
    await admin.getByTestId('reason-confirm').click();
    await expect(admin.getByText('Снято').first()).toBeVisible();
    await ctx.close();

    await page.goto('/');
    await expect(page.getByTestId('lot-tile').filter({ hasText: title })).toHaveCount(0);
    await page.goto(`/lots/${lotId}`);
    await expect(page.getByText('Лот снят с торгов.')).toBeVisible();
  });

  test('catalog and lot page fit a phone screen @mobile', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText(/Найдено: \d+/)).toBeVisible();
    const tiles = page.getByTestId('lot-tile');
    if ((await tiles.count()) > 0) await tiles.first().click();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
