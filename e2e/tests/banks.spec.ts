import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { ADMIN, addPhoto, adminDemoLogin, publishOpenLot, rnd, siteDemoLogin, smsCode, uploadDoc } from './helpers';

/**
 * Stage 12 — banks (docs/08 §4, guide stage-12 §7, AT38): a bank employee signs up through the «Банк» card, adds the
 * bank by its БИН, the admin accredits it, the employee lists a pledged flat without the entry fee, the moderator
 * publishes it (the basis items in the checklist), the catalog shows «Продаёт банк» and filters by banks.
 * Screenshots for the customer: `SCREENS_DIR=/mnt/project-files/screens/stage-12/ pnpm test:e2e -- tests/banks.spec.ts`.
 */
const dir = process.env.SCREENS_DIR;
async function shot(page: Page, name: string) {
  if (dir) mkdirSync(dir, { recursive: true });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await page.screenshot({ path: dir ? join(dir, `${name}.png`) : test.info().outputPath(`${name}.png`), fullPage: true });
}

/** АО «Тест Банк» of the identity simulator: its director is not a seeded account (the bank is added in the test). */
const TEST_BANK = { bin: '940540000317', name: 'АО «Тест Банк»', directorIin: '860606400029', phone: '+77010000317' };

test.describe('stage 12: banks', () => {
  test.use({ deviceScaleFactor: dir ? 2 : 1 });

  test('AT38: the employee signs up as a bank, the admin accredits it, a pledged flat goes without the entry fee and is shown with the bank badge', async ({ page, browser }) => {
    test.setTimeout(240_000);
    // 1. «Банк» on the registration page: the path is explained, then the ordinary sign-up of the employee.
    await page.goto('/register');
    await page.getByTestId('reg-type-bank').click();
    await expect(page.getByTestId('reg-bank-path')).toContainText('добавьте банк по БИН');
    await shot(page, 'desktop-01-register-bank');
    await page.getByTestId('reg-bank-start').click();
    await page.getByTestId('reg-iin').fill(TEST_BANK.directorIin);
    for (const type of ['PUBLIC_OFFER', 'PERSONAL_DATA_CONSENT', 'PRIVACY_POLICY']) await page.getByTestId(`consent-${type}`).check();
    await page.getByTestId('reg-start').click();
    await expect(page.getByText('Личность подтверждена')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('reg-next-phone').click();
    await page.getByTestId('reg-phone').fill(TEST_BANK.phone);
    const since = Date.now() - 2000;
    await page.getByTestId('reg-send-code').click();
    await page.getByTestId('reg-code').fill(await smsCode(page, TEST_BANK.phone, since));
    await page.getByTestId('reg-complete').click();
    // The «Банк» path opens the cabinet with «Это банк» ticked.
    await expect(page).toHaveURL(/\/cabinet\?addBank=1/);
    await expect(page.getByTestId('org-is-bank')).toBeChecked();

    // 2. The bank by its БИН: the director gets the rights at once; the bank status waits for the platform.
    const companies = page.getByTestId('companies');
    await page.getByTestId('org-bin').fill(TEST_BANK.bin);
    await page.getByTestId('org-add').click();
    const orgRow = companies.locator('li', { hasText: TEST_BANK.name });
    await expect(orgRow).toContainText('Права подтверждены');
    await expect(orgRow.getByTestId('org-bank-pending')).toHaveText('Ожидает аккредитации');

    // 3. The admin: «Организации» → «Банки» → waiting for accreditation → the card → «Аккредитовать как банк».
    const adminCtx = await browser.newContext({ locale: 'ru-RU', deviceScaleFactor: dir ? 2 : 1 });
    const admin = await adminCtx.newPage();
    await adminDemoLogin(admin, 'admin1');
    await admin.goto(`${ADMIN}/organizations?tab=banks`);
    await expect(admin.getByTestId('org-row').filter({ hasText: 'АО «Демо Банк»' })).toBeVisible(); // the seeded bank
    await expect(admin.getByTestId('org-row').filter({ hasText: TEST_BANK.name })).toHaveCount(0); // not a bank yet
    await admin.getByTestId('orgs-requested').check();
    const row = admin.getByTestId('org-row').filter({ hasText: TEST_BANK.name });
    await expect(row.getByTestId('org-bank-requested')).toHaveText('Просит статус банка');
    await expect(admin.getByTestId('org-row').filter({ hasText: 'АО «Демо Банк»' })).toHaveCount(0);
    await row.getByTestId('org-open').click();
    await expect(admin).toHaveURL(/\/organizations\/[0-9a-f-]{36}$/);
    await expect(admin.getByTestId('org-bank-requested')).toHaveText('Просит статус банка');
    await admin.getByTestId('bank-accredit').click();
    await admin.getByTestId('bank-license').fill('1.2.99/317');
    await admin.getByTestId('bank-reason').fill('Лицензия проверена в реестре АРРФР');
    await shot(admin, 'desktop-02-admin-accredit');
    await admin.getByTestId('bank-accredit-confirm').click();
    await expect(admin.getByTestId('org-bank-info')).toContainText('Лицензия № 1.2.99/317');
    await expect(admin.getByTestId('org-kind')).toHaveText('Банк');
    await expect(admin.getByTestId('org-history').filter({ hasText: 'ORG_BANK_ACCREDITED' })).toHaveCount(1);
    await shot(admin, 'desktop-03-admin-bank-card');

    // 4. The employee acts for the bank and lists a pledged flat: the basis, the pledge documents, no entry fee.
    await page.reload();
    await expect(orgRow.getByTestId('org-bank')).toHaveText('Банк (аккредитован)');
    const acting = page.getByTestId('acting-as');
    await acting.selectOption({ label: TEST_BANK.name });
    await expect(acting).not.toHaveValue('PERSON');
    await page.goto('/cabinet/lots/new');
    await page.getByTestId('pick-APARTMENT').click();
    await expect(page.getByTestId('sale-basis')).toBeVisible();
    await page.getByTestId('basis-PLEDGE').check();
    const title = `Залоговая квартира ${rnd()}`;
    await page.getByTestId('attr-cadastralNumber').fill(`21:320:${rnd()}:${rnd()}`);
    await page.getByTestId('attr-areaM2').fill('64,8');
    await page.getByTestId('attr-rooms').fill('2');
    await page.getByTestId('attr-floor').fill('3');
    await page.getByTestId('attr-floorsTotal').fill('9');
    await page.getByTestId('lot-addressFull').fill('Астана, ул. Кенесары 40, кв. 15');
    await page.getByTestId('lot-addressPublic').fill('р-н Байконур, ул. Кенесары');
    await page.getByTestId('lot-proposedBaseTenge').fill('30000000');
    await page.getByTestId('lot-title').fill(title);
    await page.getByTestId('lot-description').fill('Квартира реализуется банком как залоговое имущество. Право банка подтверждено.');
    await shot(page, 'desktop-04-pledge-lot-form');
    await page.getByTestId('lot-save').click();
    await expect(page).toHaveURL(/\/cabinet\/lots\/[0-9a-f-]{36}$/);
    await expect(page.getByTestId('basis-PLEDGE')).toBeChecked();
    await addPhoto(page);
    for (const type of ['title_doc', 'encumbrance_cert', 'pledge_agreement', 'enforcement_basis', 'default_notice']) await uploadDoc(page, type);
    // No entry fee: «Не требуется», «Банки взнос не платят.»
    await expect(page.getByTestId('listing-fee-state')).toHaveText('Не требуется');
    await expect(page.getByTestId('listing-fee')).toContainText('Банки взнос не платят.');
    await expect(page.getByTestId('submit-ready')).toBeVisible();
    await page.getByTestId('lot-submit').click();
    await expect(page.getByText('На модерации').first()).toBeVisible();
    const lotId = page.url().split('/').pop()!;
    await page.goto('/cabinet/lots');
    await expect(page.getByTestId('portfolio-moderation')).toContainText('1');
    await shot(page, 'desktop-05-bank-portfolio');

    // 5. Moderation: «от банков», the basis block, 7 items of the flat + 2 of the pledge; publication.
    await admin.goto(`${ADMIN}/moderation`);
    await admin.getByTestId('moderation-bank-only').check();
    await expect(admin.getByTestId('moderation-row').filter({ hasText: title })).toBeVisible();
    await expect(admin.getByTestId('moderation-row').filter({ hasText: 'Самал' })).toHaveCount(0);
    await admin.locator(`a[href="/lots/${lotId}"]`).click();
    await expect(admin.getByTestId('review-basis')).toContainText('Залоговое имущество');
    await expect(admin.getByTestId('review-bank')).toHaveText('Банк');
    await expect(admin.getByTestId('basis-checklist')).toBeVisible();
    await expect(admin.getByTestId('admin-listing-fee-state')).toHaveText('Не требуется');
    await shot(admin, 'desktop-06-admin-pledge-moderation');
    await publishOpenLot(admin, { checklistItems: 9 });
    await adminCtx.close();

    // 6. The catalog: «Продаёт банк» with the bank's name, «Залоговое имущество», the bank filter.
    const guestCtx = await browser.newContext({ locale: 'ru-RU', deviceScaleFactor: dir ? 2 : 1 });
    const guest = await guestCtx.newPage();
    await guest.goto('/');
    const tile = guest.getByTestId('lot-tile').filter({ hasText: title });
    await expect(tile.getByTestId('bank-badge')).toHaveText('Продаёт банк');
    await expect(tile.getByTestId('bank-name')).toHaveText(TEST_BANK.name);
    await expect(tile.getByTestId('lot-basis')).toHaveText('Залоговое имущество');
    // An ordinary seller stays anonymous.
    await expect(guest.getByTestId('lot-tile').filter({ hasText: 'Самал-2' }).getByTestId('bank-mark')).toHaveCount(0);
    await guest.getByTestId('f-bankOnly').check();
    await expect(guest).toHaveURL(/bankOnly=true/);
    await expect(guest.getByTestId('lot-tile').filter({ hasText: 'Самал-2' })).toHaveCount(0);
    await expect(tile).toBeVisible();
    await expect(guest.getByTestId('lot-tile').filter({ hasText: 'АО «Демо Банк»' })).toHaveCount(1); // the seeded pledged flat
    for (const t of await guest.getByTestId('lot-tile').all()) await expect(t.getByTestId('bank-badge')).toBeVisible();
    await shot(guest, 'desktop-07-catalog-bank-filter');
    await tile.click();
    await expect(guest.getByTestId('bank-name')).toHaveText(TEST_BANK.name);
    await expect(guest.getByTestId('lot-basis')).toHaveText('Залоговое имущество');
    await expect(guest.getByTestId('lot-title')).toHaveText(title);
    await guestCtx.close();
  });

  test('the seeded bank on a phone: the registration card, the portfolio, the catalog filter and the badge @mobile', async ({ page }, info) => {
    const p = info.project.name === 'mobile' ? 'mobile' : 'desktop';
    const noOverflow = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await page.goto('/register');
    await page.getByTestId('reg-type-bank').click();
    await expect(page.getByTestId('reg-bank-path')).toBeVisible();
    await noOverflow();
    if (p === 'mobile') await shot(page, 'mobile-01-register-bank');
    // «Сотрудник банка»: acting for АО «Демо Банк», «Мои лоты» start with the portfolio.
    await siteDemoLogin(page, 'bank');
    await expect(page.getByTestId('companies').getByTestId('org-bank')).toHaveText('Банк (аккредитован)');
    const acting = page.getByTestId('acting-as');
    await acting.selectOption({ label: 'АО «Демо Банк»' });
    await expect(acting).not.toHaveValue('PERSON');
    await page.goto('/cabinet/lots');
    await expect(page.getByTestId('portfolio')).toBeVisible();
    await expect(page.getByTestId('portfolio-published')).toContainText('1');
    await expect(page.getByTestId('portfolio-drafts')).toContainText('1');
    await expect(page.getByTestId('seller-lots').getByTestId('lot-basis').first()).toBeVisible();
    await noOverflow();
    if (p === 'mobile') await shot(page, 'mobile-02-bank-portfolio');
    // The draft on the bank's balance: the basis and the missing balance certificate.
    await page.getByTestId('seller-lots').locator('a', { hasText: 'Торговое помещение' }).click();
    await expect(page.getByTestId('basis-BANK_OWNED')).toBeChecked();
    await expect(page.getByTestId('submit-missing')).toContainText('Справка о постановке на баланс банка');
    await expect(page.getByTestId('listing-fee-state')).toHaveText('Не требуется');
    await noOverflow();
    if (p === 'mobile') await shot(page, 'mobile-03-bank-lot-form');

    await page.goto('/?bankOnly=true');
    const tile = page.getByTestId('lot-tile').filter({ hasText: 'Залоговая 3-комнатная' });
    await expect(tile.getByTestId('bank-name')).toHaveText('АО «Демо Банк»');
    await expect(page.getByTestId('f-bankOnly')).toBeChecked();
    await noOverflow();
    if (p === 'mobile') await shot(page, 'mobile-04-catalog-bank-filter');
    await tile.click();
    await expect(page.getByTestId('bank-badge')).toHaveText('Продаёт банк');
    await expect(page.getByTestId('lot-basis')).toHaveText('Залоговое имущество');
    await noOverflow();
    if (p === 'mobile') await shot(page, 'mobile-05-bank-lot');
  });
});
