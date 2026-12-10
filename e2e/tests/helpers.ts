import { expect, test, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';

// A deployed stand can be tested too: E2E_WEB_URL=https://… E2E_ADMIN_URL=https://… E2E_API_URL=https://…/api/v1
export const API = process.env.E2E_API_URL ?? 'http://localhost:3100/api/v1';
export const ADMIN = process.env.E2E_ADMIN_URL ?? 'http://localhost:4174';

/**
 * Latest 6-digit code sent to a phone (demo SMS inbox). Waits until a message newer than `since` arrives. `match`
 * picks the message of this step when another code went to the same phone a moment earlier (`since` keeps a 2 s
 * margin for a stand whose clock differs, so a sign-in code sent just before would otherwise be taken).
 */
export async function smsCode(page: Page, phone: string, since = 0, match?: RegExp): Promise<string> {
  let code: string | undefined;
  await expect
    .poll(
      async () => {
        const res = await page.request.get(`${API}/demo/sms`);
        const rows = (await res.json()) as Array<{ phone: string; text: string; createdAt: string }>;
        const m = rows.find(
          (r) =>
            r.phone === phone &&
            Date.parse(r.createdAt) >= since &&
            /\b\d{6}\b/.test(r.text) &&
            (!match || match.test(r.text)),
        );
        code = m?.text.match(/\b\d{6}\b/)?.[0];
        return code;
      },
      { timeout: 15_000 },
    )
    .toBeTruthy();
  return code!;
}

/** A random ИИН with a valid control digit (born 1990-1999, so it never collides with seed accounts). */
export function randomIin(): string {
  const W1 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const W2 = [3, 4, 5, 6, 7, 8, 9, 10, 11, 1, 2];
  for (;;) {
    const yy = 90 + Math.floor(Math.random() * 10);
    const mm = String(1 + Math.floor(Math.random() * 12)).padStart(2, '0');
    const dd = String(1 + Math.floor(Math.random() * 28)).padStart(2, '0');
    // last 4 serial digits avoid the simulator's special endings (…918/928/938/948/958)
    const serial = String(1000 + Math.floor(Math.random() * 8000)).slice(0, 3) + '1';
    const first11 = `${yy}${mm}${dd}3${serial}`;
    const d = [...first11].map(Number);
    let c = d.reduce((a, x, i) => a + x * W1[i], 0) % 11;
    if (c === 10) c = d.reduce((a, x, i) => a + x * W2[i], 0) % 11;
    if (c !== 10) return first11 + c;
  }
}

export function randomPhone(): string {
  return `+7701${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
}

/** Signs in on the site with ИИН/БИН + SMS code from the demo inbox. */
export async function siteLogin(page: Page, identifier: string, phone: string) {
  await page.goto('/login');
  await page.getByTestId('login-identifier').fill(identifier);
  const since = Date.now() - 2000;
  await page.getByTestId('login-get-code').click();
  const code = await smsCode(page, phone, since);
  await page.getByTestId('login-code').fill(code);
  await page.getByTestId('login-submit').click();
  await expect(page).toHaveURL(/\/cabinet/);
}

/** Admin quick sign-in through the demo panel. */
export async function adminDemoLogin(page: Page, key = 'owner') {
  await page.goto(`${ADMIN}/login`);
  await page.getByTestId('demo-toggle').click();
  await page.getByTestId('demo-tab-accounts').click();
  await page.getByTestId(`demo-login-${key}`).click();
  await expect(page.getByTestId('admin-logout')).toBeVisible();
}

/** Production auction settings (docs/08 §3, `DEFAULT_AUCTION_SETTINGS`): quorum 5, the descent on, the stop 12 h before. */
export const PRODUCTION_AUCTION = { quorumMin: 5, dutchEnabled: true, dutchSteps: 47, admissionStopHours: 12 };
/** MVP-style scenarios (stages 3–10): no descent, applications until the session starts, one admitted is enough. */
export const MVP_AUCTION = { ...PRODUCTION_AUCTION, quorumMin: 1, dutchEnabled: false, admissionStopHours: 0 };

/** The owner changes the auction settings through the admin API (the same call as the settings page). */
export async function setAuctionSettings(browser: Browser, value: typeof PRODUCTION_AUCTION) {
  const ctx = await browser.newContext({ locale: 'ru-RU' });
  const owner = await ctx.newPage();
  await adminDemoLogin(owner, 'owner');
  const csrf = (await ctx.cookies()).find((c) => c.name === 'jso_admin_csrf')?.value ?? '';
  const res = await owner.request.put(`${ADMIN}/api/v1/admin/settings/auction`, { data: { value }, headers: { 'x-csrf-token': csrf } });
  expect(res.ok(), await res.text()).toBeTruthy();
  await ctx.close();
}

/**
 * For the spec file that calls it (never globally): lots published by its tests go without the descent and with
 * quorum 1, as in the MVP; the production settings are put back after the file.
 */
export function useMvpAuctionSettings() {
  test.beforeAll(async ({ browser }) => setAuctionSettings(browser, MVP_AUCTION));
  test.afterAll(async ({ browser }) => setAuctionSettings(browser, PRODUCTION_AUCTION));
}

export interface PublishOptions {
  /** Checklist items of the asset kind: 7 for a flat, 5 for a car. */
  checklistItems?: number;
  baseTenge?: string;
  /** Expected start price (53%) and deposit (10% of it) as shown, with spaces. */
  start?: string;
  deposit?: string;
}

/** On the admin lot card: fill the checklist and translations, approve the base price (30 000 000) and publish. */
export async function publishOpenLot(page: Page, o: PublishOptions = {}) {
  const { checklistItems = 7, baseTenge = '30000000', start = '15 900 000', deposit = '1 590 000' } = o;
  const boxes = page.getByTestId('checklist').locator('input[type=checkbox]');
  await expect(boxes).toHaveCount(checklistItems);
  for (const box of await boxes.all()) await box.check();
  await page.getByTestId('save-checklist').click();
  await expect(page.getByText('Чек-лист сохранён')).toBeVisible();
  for (const l of ['ru', 'kk', 'en', 'zh-Hans'])
    await page.getByTestId(`tr-title-${l}`).locator('xpath=..').getByRole('button').click();
  await page.getByTestId('save-translations').click();
  await expect(page.getByText('Сохранено')).toBeVisible();
  await page.getByTestId('approved-base').fill(baseTenge);
  await expect(page.getByTestId('computed')).toContainText(start);
  await expect(page.getByTestId('computed')).toContainText(deposit);
  await page.getByTestId('publish').click();
  await expect(page.getByText('Опубликовано')).toBeVisible();
}

export async function adminPublish(page: Page, lotId: string, o: PublishOptions = {}) {
  await page.goto(`${ADMIN}/moderation`);
  await page.locator(`a[href="/lots/${lotId}"]`).click();
  await publishOpenLot(page, o);
}

export const JPEG = Buffer.from(
  '/9j/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAYACADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCWAspoAAAAAD//2Q==',
  'base64',
);
export const PDF = Buffer.from('%PDF-1.4\n%%EOF\n');
export const rnd = () => String(100 + Math.floor(Math.random() * 900));

/** On the card page of a saved lot: adds a photo. */
export async function addPhoto(page: Page) {
  await page
    .getByTestId('add-photo')
    .setInputFiles({ name: 'room.jpg', mimeType: 'image/jpeg', buffer: JPEG });
  await expect(page.getByTestId('lot-photos').locator('img')).toHaveCount(1);
}

/** On the card page of a saved lot: uploads a PDF into the document slot of the given type. */
export async function uploadDoc(page: Page, type: string, name = `${type}.pdf`) {
  await page.getByTestId(`upload-${type}`).setInputFiles({ name, mimeType: 'application/pdf', buffer: PDF });
  await expect(page.getByTestId(`doc-${type}`)).toContainText(name);
}

/**
 * On the card page of a saved lot: the seller pays the entry fee in the payment simulator and comes back to the form,
 * which checks the payment with the bank and shows «Оплачен» (stage 10, docs/08 §2).
 */
export async function payEntryFee(page: Page, amount = '500 000') {
  const fee = page.getByTestId('listing-fee');
  await expect(page.getByTestId('listing-fee-state')).toHaveText('Не оплачен');
  await expect(fee).toContainText(amount);
  await page.getByTestId('listing-fee-pay').click();
  await expect(page).toHaveURL(/\/demo\/pay\//);
  await expect(page.getByTestId('demo-pay-purpose')).toContainText('Гарантийный взнос');
  await page.getByTestId('demo-pay-success').click();
  await expect(page).toHaveURL(/\/cabinet\/lots\/[0-9a-f-]{36}\?payment=/);
  await expect(page.getByTestId('listing-fee-state')).toHaveText('Оплачен', { timeout: 15_000 });
}

/** Seller (already signed in) fills a flat card with a photo and the required documents and sends it to moderation. */
export async function createAndSubmit(page: Page, title: string) {
  await page.goto('/cabinet/lots/new');
  await page.getByTestId('pick-APARTMENT').click();
  await expect(page.getByTestId('lot-kind')).toContainText('Квартира');
  await page.getByTestId('attr-cadastralNumber').fill(`20:316:${rnd()}:${rnd()}`);
  await page.getByTestId('attr-areaM2').fill('58,3');
  await page.getByTestId('attr-rooms').fill('2');
  await page.getByTestId('attr-floor').fill('5');
  await page.getByTestId('attr-floorsTotal').fill('9');
  await page.getByTestId('lot-addressFull').fill('Алматы, ул. Сатпаева 30, кв. 12');
  await page.getByTestId('lot-addressPublic').fill('Бостандыкский р-н, ул. Сатпаева');
  await page.getByTestId('lot-proposedBaseTenge').fill('30000000');
  await expect(page.getByText('15 900 000')).toBeVisible(); // start-price hint
  await page.getByTestId('lot-title').fill(title);
  await page
    .getByTestId('lot-description')
    .fill('Светлая квартира с ремонтом, рядом школа и парк. Все документы готовы.');
  await page.getByTestId('lot-save').click();
  await expect(page).toHaveURL(/\/cabinet\/lots\/[0-9a-f-]{36}$/);
  await addPhoto(page);
  await expect(page.getByTestId('submit-missing')).toBeVisible(); // the required documents are not there yet
  await uploadDoc(page, 'title_doc', 'pravo.pdf');
  await uploadDoc(page, 'encumbrance_cert', 'spravka.pdf');
  const lotId = page.url().split('/').pop()!;
  // The last step before moderation is the seller's entry fee.
  await expect(page.getByTestId('submit-missing')).toContainText('Оплатите гарантийный взнос');
  await payEntryFee(page);
  await expect(page.getByTestId('submit-ready')).toBeVisible();
  await page.getByTestId('lot-submit').click();
  await expect(page.getByText('На модерации').first()).toBeVisible();
  return lotId;
}

/** Quick sign-in on the site through the demo panel (no SMS). */
export async function siteDemoLogin(page: Page, key: string) {
  await page.goto('/login');
  await page.getByTestId('demo-toggle').click();
  await page.getByTestId('demo-tab-accounts').click();
  await page.getByTestId(`demo-login-${key}`).click();
  await expect(page).toHaveURL(/\/cabinet/);
}

const DEPOSIT = '1 590 000';

/** Buyer opens the lot, accepts the terms and goes to the (simulated) bank page. */
export async function goToPayment(page: Page, lotId: string, deposit = DEPOSIT) {
  await page.goto(`/lots/${lotId}`);
  await page.getByTestId('participate').click();
  await expect(page).toHaveURL(new RegExp(`/lots/${lotId}/participate`));
  await expect(page.getByText(deposit).first()).toBeVisible();
  await expect(page.getByTestId('pay-deposit')).toBeDisabled(); // nothing without accepting the documents
  await page.getByTestId('accept-DEPOSIT_TERMS').check();
  await page.getByTestId('accept-PUBLIC_OFFER').check();
  await page.getByTestId('pay-deposit').click();
  await expect(page).toHaveURL(/\/demo\/pay\//);
  await expect(page.getByText(deposit).first()).toBeVisible();
}

export async function buyerPage(browser: Browser, key: string, opts: BrowserContextOptions = {}) {
  const ctx = await browser.newContext({ locale: 'ru-RU', ...opts });
  const page = await ctx.newPage();
  await siteDemoLogin(page, key);
  return page;
}


/**
 * A whole auction in the browser: the seller's flat is published, two buyers pay the deposit, the first one bids
 * the start price, the second one outbids and wins after 50 quiet seconds. Returns everybody's pages.
 */
export async function finishedAuction(browser: Browser, seller: Page, title: string, runnerUpKey: string, winnerKey: string, opts: BrowserContextOptions = {}) {
  await siteDemoLogin(seller, 'seller');
  const lotId = await createAndSubmit(seller, title);
  const adminCtx = await browser.newContext({ locale: 'ru-RU', ...opts });
  const admin = await adminCtx.newPage();
  await adminDemoLogin(admin, 'admin1');
  await adminPublish(admin, lotId);
  const pages: Page[] = [];
  for (const key of [runnerUpKey, winnerKey]) {
    const b = await buyerPage(browser, key, opts);
    await goToPayment(b, lotId);
    await b.getByTestId('demo-pay-success').click();
    await expect(b.getByTestId('admitted-name')).toBeVisible();
    await b.getByTestId('to-auction').click();
    await expect(b.getByTestId('dutch-panel')).toBeVisible(); // before the session: the start price, the quorum
    pages.push(b);
  }
  const [runnerUp, winner] = pages as [Page, Page];
  await admin.goto(`${ADMIN}/monitor`);
  await admin.getByTestId('monitor-row').filter({ hasText: title }).getByTestId('start-soon').click();
  for (const [i, p] of [runnerUp, winner].entries()) {
    await expect(p.getByTestId('bid-button')).toBeEnabled({ timeout: 30_000 });
    // A real buyer bids on the price they see: wait until the previous bid has reached this screen (on a deployed
    // stand the update comes over the network a few hundred milliseconds later; bidding earlier is answered with
    // «Цена изменилась», which is correct but not what this scenario checks).
    await expect(p.getByTestId('auction-bids-count')).toHaveText(`Ставок: ${i}`);
    await p.getByTestId('bid-button').click();
    await p.getByTestId('confirm-bid').click();
    await expect(p.getByTestId('you-lead')).toBeVisible();
  }
  await expect(winner.getByTestId('auction-result')).toContainText('Вы победили', { timeout: 80_000 });
  return { lotId, admin, runnerUp, winner };
}

/** Waits until the deal page (site or admin) shows the status. Pages poll every few seconds. */
export async function dealStatus(page: Page, status: string) {
  await expect(page.getByTestId('deal-status')).toHaveAttribute('data-status', status, { timeout: 20_000 });
}

/** Language segments (ҚАЗ · РУС · ENG · 中文). On a phone they live in the header menu, which is opened first. */
export async function switchLang(page: Page, lang: 'kk' | 'ru' | 'en' | 'zh-Hans') {
  const visible = page.getByTestId('lang-switcher').filter({ visible: true });
  if ((await visible.count()) === 0) await page.getByTestId('site-menu').click();
  await visible.first().getByTestId(`lang-${lang}`).click();
}
