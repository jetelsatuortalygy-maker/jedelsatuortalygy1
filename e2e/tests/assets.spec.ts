import { expect, test } from '@playwright/test';
import { ADMIN, addPhoto, adminDemoLogin, adminPublish, payEntryFee, siteDemoLogin, switchLang, uploadDoc } from './helpers';

const VIN_CHARS = 'ABCDEFGHJKLMNPRSTUVWXYZ0123456789';
const randomVin = () => Array.from({ length: 17 }, () => VIN_CHARS[Math.floor(Math.random() * VIN_CHARS.length)]).join('');

test.describe('stage 9: asset kinds', () => {
  test('AT28: seller lists a car through the form → admin publishes it by the car checklist → the lot is in the «Авто» tab', async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000);
    const title = `Hyundai Tucson e2e ${Date.now()}`;
    const vin = randomVin();
    await siteDemoLogin(page, 'seller');

    // Step 0: what is being sold.
    await page.goto('/cabinet/lots/new');
    await expect(page.getByTestId('category-picker').locator('button')).toHaveCount(8);
    await page.getByTestId('pick-VEHICLE').click();
    await expect(page.getByTestId('lot-kind')).toContainText('Автомобиль');
    await expect(page.getByTestId('attr-cadastralNumber')).toHaveCount(0); // flat fields are gone

    // A wrong VIN is caught by the server and shown at the field.
    await page.getByTestId('attr-vin').fill('NOT-A-VIN');
    await page.getByTestId('attr-make').fill('Hyundai');
    await page.getByTestId('attr-model').fill('Tucson');
    await page.getByTestId('attr-year').fill('2021');
    await page.getByTestId('attr-mileageKm').fill('38000');
    await page.getByTestId('attr-fuel').selectOption('PETROL');
    await page.getByTestId('attr-transmission').selectOption('AUTO');
    await page.getByTestId('attr-customsCleared').check();
    await page.getByTestId('lot-addressPublic').fill('Алматы, Бостандыкский р-н');
    await page.getByTestId('lot-proposedBaseTenge').fill('12000000');
    await expect(page.getByText('6 360 000')).toBeVisible(); // start-price hint: 53%
    await page.getByTestId('lot-title').fill(title);
    await page.getByTestId('lot-description').fill('Один владелец, обслуживание у дилера, без ДТП. Зимняя резина в подарок.');
    await page.getByTestId('lot-save').click();
    await expect(page.getByTestId('asset-fields')).toContainText('Неверный VIN: 17 латинских букв и цифр, без I, O, Q.');
    await expect(page).toHaveURL(/\/cabinet\/lots\/new$/);

    await page.getByTestId('attr-vin').fill(vin.toLowerCase());
    await page.getByTestId('lot-save').click();
    await expect(page).toHaveURL(/\/cabinet\/lots\/[0-9a-f-]{36}$/);
    const lotId = page.url().split('/').pop()!;
    await expect(page.getByTestId('attr-vin')).toHaveValue(vin); // stored upper case

    // The car's own documents: registration and the no-pledge certificate are required.
    await expect(page.getByTestId('doc-vehicle_registration')).toBeVisible();
    await expect(page.getByTestId('doc-title_doc')).toHaveCount(0);
    await addPhoto(page);
    await uploadDoc(page, 'vehicle_registration', 'srts.pdf');
    await expect(page.getByTestId('submit-missing')).toContainText('Справка об отсутствии залога');
    await uploadDoc(page, 'no_pledge_cert', 'zalog.pdf');
    // A car's entry fee is 150 000 ₸ (docs/08 §2.1).
    await payEntryFee(page, '150 000');
    await expect(page.getByTestId('submit-ready')).toBeVisible();
    await page.getByTestId('lot-submit').click();
    await expect(page.getByText('На модерации').first()).toBeVisible();

    // The admin sees every field (the VIN too) and the car checklist of 5 items.
    const ctx = await browser.newContext({ locale: 'ru-RU' });
    const admin = await ctx.newPage();
    await adminDemoLogin(admin, 'admin1');
    await admin.goto(`${ADMIN}/moderation`);
    await admin.getByTestId('f-category').selectOption('VEHICLE');
    await expect(admin.getByTestId('moderation-row').filter({ hasText: title })).toBeVisible();
    await expect(admin.getByTestId('moderation-row').filter({ hasText: 'ботанического сада' })).toHaveCount(0);
    await admin.goto(`${ADMIN}/lots/${lotId}`);
    await expect(admin.getByTestId('review-kind')).toContainText('Автомобиль');
    await expect(admin.getByTestId('review-attrs')).toContainText(vin);
    await expect(admin.getByTestId('review-doc-no_pledge_cert')).toContainText('zalog.pdf');
    await adminPublish(admin, lotId, { checklistItems: 5, baseTenge: '12000000', start: '6 360 000', deposit: '636 000' });
    await ctx.close();

    // Catalog: the «Авто» tab shows the car and no flats; the make filter narrows it.
    await page.goto('/');
    await page.getByTestId('tab-VEHICLE').click();
    await expect(page).toHaveURL(/category=VEHICLE/);
    const tile = page.getByTestId('lot-tile').filter({ hasText: title });
    // Published with the production defaults: the descent starts at once, the tile shows its price; the deposit is
    // 10% of the minimum price 6 360 000.
    // The server opens the descent on its next tick (a fraction of a second, longer on a cold start): reload until it has.
    await expect(async () => {
      await page.reload();
      await expect(tile.getByTestId('tile-dutch-price')).toContainText('12 000 000', { timeout: 3_000 });
    }).toPass({ timeout: 30_000 });
    await expect(tile).toContainText('636 000');
    await expect(tile.getByTestId('lot-kind')).toContainText('Автомобиль');
    await expect(page.getByTestId('lot-tile').filter({ hasText: 'Самал-2' })).toHaveCount(0);
    await expect(page.getByTestId('lot-tile').filter({ hasText: 'Camry' })).toHaveCount(1); // the seeded car
    await page.getByTestId('f-make').fill('hyun');
    await page.getByTestId('f-make').press('Enter');
    await expect(page.getByTestId('lot-tile').filter({ hasText: 'Camry' })).toHaveCount(0);
    await expect(tile).toBeVisible();
    await page.getByTestId('tab-APARTMENT').click();
    await expect(page.getByTestId('lot-tile').filter({ hasText: title })).toHaveCount(0);
    await page.getByTestId('tab-VEHICLE').click();

    // The card: public facts only — the VIN stays private.
    await tile.click();
    await expect(page.getByTestId('lot-title')).toHaveText(title);
    await expect(page.getByTestId('fact-make')).toContainText('Hyundai');
    await expect(page.getByTestId('fact-mileageKm')).toContainText('38 000 км');
    await expect(page.getByTestId('fact-vin')).toHaveCount(0);
    await expect(page.getByText(vin)).toHaveCount(0);

    // Four languages.
    for (const [lang, kind, tab] of [
      ['kk', 'Автокөлік', 'Авто'],
      ['en', 'Vehicle', 'Vehicles'],
      ['zh-Hans', '汽车', '汽车'],
    ] as const) {
      await switchLang(page, lang);
      await expect(page.getByTestId('fact-make')).toBeVisible();
      await expect(page.getByTestId('lot-kind').first()).toContainText(kind);
      await page.goto('/?category=VEHICLE');
      await expect(page.getByTestId('tab-VEHICLE')).toContainText(tab);
      await expect(page.getByTestId('lot-tile').filter({ hasText: title })).toBeVisible();
      await page.goto(`/lots/${lotId}`);
    }
  });

  test('a sole proprietor’s business: «ИП» hides the БИН field with a note; the admin card shows «ИП продавца»', async ({ page, browser }) => {
    test.setTimeout(90_000);
    const title = `Кофейня ИП e2e ${Date.now()}`;
    await siteDemoLogin(page, 'sellerOrg');
    await page.goto('/cabinet/lots/new');
    await page.getByTestId('pick-BUSINESS').click();
    await expect(page.getByTestId('attr-businessBin')).toBeVisible();
    await page.getByTestId('attr-legalForm').selectOption('IE');
    await expect(page.getByTestId('attr-businessBin')).toHaveCount(0);
    await expect(page.getByTestId('attr-businessBin-na')).toContainText('проверенному профилю продавца');
    await page.getByTestId('attr-businessName').fill('Кофейня «Тау»');
    await page.getByTestId('attr-industry').fill('Общепит');
    await page.getByTestId('attr-premises').selectOption('RENTED');
    await page.getByTestId('lot-proposedBaseTenge').fill('15000000');
    await page.getByTestId('lot-title').fill(title);
    await page.getByTestId('lot-description').fill('Кофейня у парка: оборудование, бренд и договор аренды до 2028 года.');
    await page.getByTestId('lot-save').click();
    await expect(page).toHaveURL(/\/cabinet\/lots\/[0-9a-f-]{36}$/);
    const lotId = page.url().split('/').pop()!;
    await expect(page.getByTestId('attr-businessBin-na')).toBeVisible();
    // An LLP brings the БИН field back.
    await page.getByTestId('attr-legalForm').selectOption('LLP');
    await expect(page.getByTestId('attr-businessBin')).toBeVisible();
    await expect(page.getByTestId('attr-businessBin-na')).toHaveCount(0);

    const ctx = await browser.newContext({ locale: 'ru-RU' });
    const admin = await ctx.newPage();
    await adminDemoLogin(admin, 'admin1');
    await admin.goto(`${ADMIN}/lots/${lotId}`);
    await expect(admin.getByTestId('review-kind')).toContainText('Готовый бизнес');
    await expect(admin.getByTestId('fact-businessBin')).toContainText('ИП продавца');
    await expect(admin.getByTestId('fact-legalForm')).toBeVisible();
    await ctx.close();
  });

  test('category tabs, the car form and an LLP share card fit a phone screen @mobile', async ({ page }) => {
    const noOverflow = async () =>
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
      ).toBeLessThanOrEqual(0);
    await page.goto('/?category=LLP_SHARE');
    await expect(page.getByTestId('category-tabs')).toBeVisible();
    const share = page.getByTestId('lot-tile').first();
    await expect(share.getByTestId('lot-kind')).toContainText('Доля в ТОО');
    await noOverflow();
    await share.click();
    await expect(page.getByTestId('fact-sharePercent')).toContainText('30');
    await expect(page.getByTestId('fact-companyBin')).toHaveCount(0);
    await noOverflow();
    await siteDemoLogin(page, 'sellerOrg'); // the individual seller is banned by z-deal-default on the desktop run
    await page.goto('/cabinet/lots/new');
    await page.getByTestId('pick-VEHICLE').click();
    await expect(page.getByTestId('attr-vin')).toBeVisible();
    await noOverflow();
  });
});
