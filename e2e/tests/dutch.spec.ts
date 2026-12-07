import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { ADMIN, API, adminDemoLogin, buyerPage, goToPayment } from './helpers';

/**
 * Stage 11 (docs/08 §3, guide §9): the price descent, the fixation, the quorum and the live session on the screen.
 * The seed lots run with the production settings: quorum 5, 47 steps, the descent on.
 * Screenshots for the customer: `SCREENS_DIR=/mnt/project-files/screens/stage-11/ pnpm test:e2e -- tests/dutch.spec.ts`.
 */
const dir = process.env.SCREENS_DIR;
const hi = dir ? { deviceScaleFactor: 2 } : {};

async function shot(page: Page, name: string) {
  if (dir) mkdirSync(dir, { recursive: true });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
  await page.screenshot({ path: dir ? join(dir, `${name}.png`) : test.info().outputPath(`${name}.png`), fullPage: true });
}

const digits = (s: string | null) => Number((s ?? '').replace(/\D/g, ''));
/** Buyer 2 watches from a phone (375 px): the same screens in the phone layout. */
const PHONE = { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, ...hi };

/** Opens a seed lot from the catalog (as whoever is signed in on the page) and returns its id. */
async function openSeedLot(page: Page, text: string): Promise<string> {
  await page.goto('/');
  await page.getByTestId('lot-tile').filter({ hasText: text }).first().click();
  await expect(page).toHaveURL(/\/lots\/[0-9a-f-]{36}$/);
  return page.url().split('/').pop()!;
}

/** «Зафиксировать цену» → the confirmation → «Да, фиксирую»; when the level drops on the way, confirms the new price. */
async function fixPrice(p: Page): Promise<number> {
  await p.getByTestId('dutch-fix-button').click();
  await expect(p.getByTestId('fix-obligation')).toContainText('обязаны купить');
  for (let i = 0; i < 5; i++) {
    const asked = digits(await p.getByTestId('fix-amount').textContent());
    const [res] = await Promise.all([p.waitForResponse((r) => r.url().includes('/dutch-fix') && r.request().method() === 'POST'), p.getByTestId('confirm-fix').click()]);
    if (res.ok()) return asked;
    // BID_AMOUNT_MISMATCH: the window shows the new price and asks again.
    await expect(p.getByTestId('fix-price-changed')).toBeVisible();
  }
  throw new Error('the price could not be fixed');
}

test.describe('stage 11: the price descent and the quorum', () => {
  test.use(hi);

  test('AT33 on the screen: «спуск за 2 минуты» on the demo flat → buyer 1 fixes the price → buyer 2 sees it → quorum → the session starts with the leader → buyer 2 outbids and wins', async ({ page, browser }) => {
    test.setTimeout(480_000);
    // The guest: the catalog marks the descent with the price of the moment and the quorum.
    const lotId = await openSeedLot(page, 'Самал-2');
    await page.goto('/');
    const tile = page.getByTestId('lot-tile').filter({ hasText: 'Самал-2' });
    await expect(tile.getByTestId('tile-dutch-price')).toBeVisible();
    await expect(tile.getByTestId('tile-quorum')).toHaveText('Заявок: 5 из 5');
    await page.getByTestId('f-status').selectOption('DUTCH');
    await expect(tile).toBeVisible();
    await shot(page, 'desktop-01-catalog');

    // The admin restarts the descent: 2 minutes of applications, the live session 30 s after the stop.
    const adminCtx = await browser.newContext({ locale: 'ru-RU', ...hi });
    const admin = await adminCtx.newPage();
    await adminDemoLogin(admin, 'owner');
    await admin.goto(`${ADMIN}/monitor`);
    const row = admin.getByTestId('monitor-row').filter({ hasText: 'Самал-2' });
    await expect(row.getByTestId('monitor-status')).toHaveText('Спуск цены');
    await expect(row.getByTestId('monitor-quorum')).toHaveText('5 / 5');
    await row.getByTestId('dutch-soon').click();
    await expect(admin.getByText(/Спуск начат заново/)).toBeVisible();
    await expect(row.getByTestId('monitor-level')).toContainText('Уровень');

    // Buyer 1 (admitted) watches the price go down on the auction page; the guest sees «Участвовать».
    const b1 = await buyerPage(browser, 'buyer1', hi);
    await b1.goto(`/lots/${lotId}/auction`);
    const panel1 = b1.getByTestId('dutch-panel');
    await expect(panel1).toHaveAttribute('data-phase', 'DUTCH');
    const first = digits(await b1.getByTestId('dutch-price').getAttribute('data-price'));
    await expect.poll(async () => digits(await b1.getByTestId('dutch-price').getAttribute('data-price')), { timeout: 15_000 }).toBeLessThan(first);
    await expect(b1.getByTestId('dutch-discount')).toContainText('от базовой');
    await expect(b1.getByTestId('dutch-level')).toContainText('из 47');
    await expect(b1.getByTestId('dutch-quorum')).toContainText('Заявок: 5 из 5');
    await expect(b1.getByTestId('dutch-admission-until')).toBeVisible();
    await page.goto(`/lots/${lotId}/auction`);
    await expect(page.getByTestId('dutch-price')).toBeVisible();
    await expect(page.getByTestId('participate')).toContainText('Участвовать');
    await expect(page.getByTestId('dutch-fix-button')).toHaveCount(0);
    await shot(page, 'desktop-02-descent-guest');
    await shot(b1, 'desktop-03-descent-admitted');

    const b2 = await buyerPage(browser, 'buyer2', PHONE);
    await b2.goto(`/lots/${lotId}/auction`);
    await expect(b2.getByTestId('dutch-fix-button')).toBeVisible();

    // Buyer 1 fixes the price: the window repeats the amount and the obligation.
    await b1.getByTestId('dutch-fix-button').click();
    await expect(b1.getByTestId('fix-amount')).toBeVisible();
    await shot(b1, 'desktop-04-fix-window');
    await b1.getByRole('button', { name: 'Отмена' }).click();
    const fixed = await fixPrice(b1);
    await expect(b1.getByTestId('dutch-you-lead')).toHaveText('Вы лидер: цена зафиксирована за вами');
    expect(digits(await b1.getByTestId('dutch-fixed-price').textContent())).toBe(fixed);
    expect(fixed).toBeLessThan(first);

    // Buyer 2 sees the fixation at once; there is nothing to fix any more.
    await expect(b2.getByTestId('dutch-fixed-by')).toContainText('Участник 1', { timeout: 10_000 });
    await expect(b2.getByTestId('dutch-fix-button')).toHaveCount(0);
    expect(digits(await b2.getByTestId('dutch-fixed-price').textContent())).toBe(fixed);
    await shot(b1, 'desktop-05-fixed');
    await shot(b2, 'mobile-06-fixed');
    await expect(row.getByTestId('monitor-fixed')).toHaveText('Зафиксировано', { timeout: 10_000 });
    await shot(admin, 'desktop-10-admin-monitor');

    // The stop of applications: 5 admitted of 5 → «Кворум собран», then the live session with the leader.
    await expect(b2.getByTestId('dutch-ready')).toContainText('Кворум собран (5 из 5)', { timeout: 150_000 });
    await expect(b1.getByTestId('dutch-ready')).toBeVisible();
    await shot(b1, 'desktop-06-quorum-ready');
    await shot(b2, 'mobile-07-quorum-ready');
    await expect(b2.getByTestId('bid-button')).toBeEnabled({ timeout: 60_000 });
    expect(digits(await b2.getByTestId('auction-price').textContent())).toBe(fixed);
    await expect(b2.getByTestId('history-dutch')).toHaveText('Фиксация на спуске');
    await expect(b1.getByTestId('you-lead')).toBeVisible();
    await shot(b1, 'desktop-07-session-with-fixation');
    await shot(b2, 'mobile-08-session-with-fixation');

    // Buyer 2 outbids by 3% and wins after 50 quiet seconds.
    await expect(b2.getByTestId('auction-bids-count')).toHaveText('Ставок: 1');
    await b2.getByTestId('bid-button').click();
    await b2.getByTestId('confirm-bid').click();
    await expect(b2.getByTestId('you-lead')).toBeVisible();
    await expect(b1.getByTestId('outbid')).toBeVisible();
    await expect(b2.getByTestId('auction-result')).toContainText('Вы победили', { timeout: 80_000 });

    // The protocol keeps the descent: who fixed which price.
    await b2.goto(`/lots/${lotId}/protocol`);
    await expect(b2.getByTestId('protocol-dutch-fixed')).toContainText('Участник 1');
    await expect(b2.getByTestId('protocol-winner')).toHaveText('Участник 2');
    await admin.goto(`${ADMIN}/monitor`);
    await expect(row.getByTestId('monitor-status')).toHaveText('Торги завершены');
    await adminCtx.close();
  });

  test('AT36 on the screen: «закрыть приём заявок сейчас» on the car with 2 admitted of 5 → no quorum, deposits back, everybody told', async ({ page, browser }) => {
    test.setTimeout(120_000);
    const b1 = await buyerPage(browser, 'buyer1', hi);
    const lotId = await openSeedLot(b1, 'Camry');
    await b1.goto(`/lots/${lotId}/auction`);
    await expect(b1.getByTestId('dutch-quorum')).toContainText('Заявок: 2 из 5');

    await adminDemoLogin(page, 'admin1');
    await page.goto(`${ADMIN}/monitor`);
    const row = page.getByTestId('monitor-row').filter({ hasText: 'Camry' });
    await expect(row.getByTestId('monitor-quorum')).toHaveText('2 / 5');
    await row.getByTestId('close-book-now').click();
    await expect(page.getByText('Приём заявок закрыт: Отменены: нет кворума')).toBeVisible();
    await expect(row.getByTestId('monitor-status')).toHaveText('Отменены: нет кворума');

    await expect(b1.getByTestId('no-quorum')).toHaveText('Подано заявок: 2 из 5 необходимых. Задатки возвращаются автоматически.', { timeout: 10_000 });
    await shot(b1, 'desktop-08-no-quorum');
    const b2 = await buyerPage(browser, 'buyer2', PHONE);
    await b2.goto(`/lots/${lotId}/auction`);
    await expect(b2.getByTestId('no-quorum')).toBeVisible();
    await shot(b2, 'mobile-09-no-quorum');
    await b1.goto('/cabinet/wallet');
    await expect(b1.getByTestId('wallet-holds').locator('li', { hasText: 'Camry' })).toHaveCount(0);
    await b1.goto('/cabinet');
    await expect(b1.getByTestId('notifications')).toContainText('Торги отменены: нет кворума');

    // Admin: both deposits and the seller's entry fee are returned; the books still agree.
    await page.goto(`${ADMIN}/lots/${lotId}`);
    await expect(page.getByTestId('admission-status').filter({ hasText: 'Задаток возвращён' })).toHaveCount(2);
    await page.goto(`${ADMIN}/finance`);
    await expect(page.getByTestId('reconcile')).toHaveAttribute('data-ok', 'true');
  });

  test('the publication form: the stop of applications, the descent and its preview; the owner’s settings', async ({ page }) => {
    await adminDemoLogin(page, 'owner');
    await page.goto(`${ADMIN}/moderation`);
    await page.getByTestId('moderation-row').filter({ hasText: 'ботанического сада' }).getByTestId('moderation-open').click();
    await expect(page.getByTestId('dutch-enabled')).toBeChecked();
    await expect(page.getByTestId('dutch-start-now')).toBeChecked();
    const preview = page.getByTestId('schedule-preview');
    await expect(preview).toContainText('48 уровней');
    await expect(preview).toContainText('кворум 5');
    // The stop of applications follows the session start: 12 h before it by default.
    await page.getByTestId('starts-at').fill('2027-01-20T15:00');
    await expect(page.getByTestId('admission-closes')).toHaveValue('2027-01-20T03:00');
    await page.getByTestId('first-bid-deadline').fill('2027-01-20T15:30');
    await shot(page, 'desktop-09-admin-publish-form');
    await page.getByTestId('dutch-enabled').uncheck();
    await expect(preview).toContainText('Без спуска');
    // A stop after the session start is refused before it reaches the server.
    await page.getByTestId('admission-closes').fill('2027-01-20T16:00');
    await expect(preview).toContainText('Расписание торгов не сходится');

    await page.goto(`${ADMIN}/settings`);
    const card = page.getByTestId('auction-settings');
    await expect(card.getByTestId('set-quorum')).toHaveValue('5');
    await expect(card.getByTestId('set-steps')).toHaveValue('47');
    await expect(card.getByTestId('set-stop-hours')).toHaveValue('12');
    await expect(card.getByTestId('set-dutch-enabled')).toBeChecked();
    await expect(card.getByTestId('auction-settings-save')).toBeVisible();
  });

  test('the descent on a phone: the guest, the deposit, the fix button at the bottom of the screen @phone', async ({ page, browser }) => {
    test.setTimeout(180_000);
    const overflow = async (p: Page) => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    // The LLP share: its descent starts in 12 h — the base price, «Спуск начнётся через», «Участвовать».
    const lotId = await openSeedLot(page, 'Доля 30%');
    await expect(page.getByTestId('dutch-panel')).toHaveAttribute('data-phase', 'SCHEDULED');
    await expect(page.getByTestId('dutch-starts-in')).toBeVisible();
    await expect(page.getByTestId('participate')).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await shot(page, 'mobile-01-before-descent');

    // The owner starts it now (the demo button; this auction starts in 3 days, so it is not on the monitor yet).
    const adminCtx = await browser.newContext({ locale: 'ru-RU' });
    const admin = await adminCtx.newPage();
    await adminDemoLogin(admin, 'owner');
    const auctionId = ((await (await page.request.get(`${API}/lots/${lotId}`)).json()) as { auction: { id: string } }).auction.id;
    const csrf = (await adminCtx.cookies()).find((c) => c.name === 'jso_admin_csrf')?.value ?? '';
    const res = await admin.request.post(`${ADMIN}/api/v1/admin/demo/auctions/${auctionId}/dutch-soon`, { headers: { 'x-csrf-token': csrf } });
    expect(res.ok(), await res.text()).toBeTruthy();
    await adminCtx.close();

    await expect(page.getByTestId('dutch-panel')).toHaveAttribute('data-phase', 'DUTCH', { timeout: 10_000 });
    await expect(page.getByTestId('dutch-price')).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await shot(page, 'mobile-02-descent-guest');

    const phone = { viewport: page.viewportSize() ?? { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: dir ? 2 : 1 };
    const b = await buyerPage(browser, 'buyer5', phone);
    await goToPayment(b, lotId, '3 180 000');
    await b.getByTestId('demo-pay-success').click();
    await expect(b.getByTestId('admitted-name')).toBeVisible();
    await b.getByTestId('to-auction').click();
    const button = b.getByTestId('dutch-fix-button');
    await expect(button).toBeVisible();
    // Pinned to the bottom of the screen on a phone.
    const box = await button.boundingBox();
    expect(box && box.y + box.height).toBeGreaterThan(phone.viewport.height - 40);
    expect(await overflow(b)).toBeLessThanOrEqual(0);
    await b.waitForTimeout(400);
    await b.screenshot({ path: dir ? join(dir, 'mobile-03-descent-admitted.png') : test.info().outputPath('mobile-03.png') });
    await button.click();
    await expect(b.getByTestId('fix-obligation')).toBeVisible();
    await b.waitForTimeout(400);
    await b.screenshot({ path: dir ? join(dir, 'mobile-04-fix-window.png') : test.info().outputPath('mobile-04.png') });
    await b.getByRole('button', { name: 'Отмена' }).click();

    await page.goto('/');
    await expect(page.getByTestId('lot-tile').first()).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await shot(page, 'mobile-05-catalog');
  });
});
