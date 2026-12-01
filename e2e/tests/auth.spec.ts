import { expect, test } from '@playwright/test';
import { ADMIN, adminDemoLogin, randomIin, randomPhone, siteLogin, smsCode } from './helpers';

test.describe('stage 2: registration, sign-in, companies, admins', () => {
  test('registers with a demo ИИН step by step and lands in the cabinet @mobile', async ({ page }) => {
    const iin = randomIin();
    const phone = randomPhone();
    await page.goto('/register');
    await page.getByTestId('reg-type-person').click();
    await page.getByTestId('reg-iin').fill(iin);
    for (const type of ['PUBLIC_OFFER', 'PERSONAL_DATA_CONSENT', 'PRIVACY_POLICY'])
      await page.getByTestId(`consent-${type}`).check();
    await page.getByTestId('reg-start').click();
    await expect(page.getByText('Личность подтверждена')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('reg-next-phone').click();
    await page.getByTestId('reg-phone').fill(phone);
    const since = Date.now() - 2000;
    await page.getByTestId('reg-send-code').click();
    const code = await smsCode(page, phone, since);
    await page.getByTestId('reg-code').fill(code);
    await page.getByTestId('reg-complete').click();
    await expect(page).toHaveURL(/\/cabinet/);
    await expect(page.getByTestId('me-name')).not.toBeEmpty();
    await expect(page.getByTestId('notifications')).toContainText('Профиль подтверждён');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('invalid ИИН and provider outage show clear messages without duplicates', async ({ page }) => {
    await page.goto('/register');
    await page.getByTestId('reg-type-person').click();
    await page.getByTestId('reg-iin').fill('950505300017');
    for (const type of ['PUBLIC_OFFER', 'PERSONAL_DATA_CONSENT', 'PRIVACY_POLICY'])
      await page.getByTestId(`consent-${type}`).check();
    await page.getByTestId('reg-start').click();
    await expect(page.getByRole('alert')).toContainText('ИИН');
    // …948 = identity provider unavailable in the simulator
    await page.getByTestId('reg-iin').fill('800101300948');
    await page.getByTestId('reg-start').click();
    await expect(page.getByTestId('reg-retry')).toBeVisible({ timeout: 15_000 });
  });

  test('signs in with the SMS code; a wrong code is refused', async ({ page }) => {
    await page.goto('/login');
    await page.getByTestId('login-identifier').fill('890101300012');
    const since = Date.now() - 2000;
    await page.getByTestId('login-get-code').click();
    const code = await smsCode(page, '+77000000023', since);
    await page.getByTestId('login-code').fill(code === '111111' ? '222222' : '111111');
    await page.getByTestId('login-submit').click();
    await expect(page.getByText(/Неверный код/)).toBeVisible();
    await page.getByTestId('login-code').fill(code);
    await page.getByTestId('login-submit').click();
    await expect(page).toHaveURL(/\/cabinet/);
    await expect(page.getByTestId('sessions')).toContainText('Это устройство');
  });

  test('representative uploads a power of attorney, admin approves it, then acts for the company', async ({
    page,
    browser,
  }) => {
    await siteLogin(page, '000101500001', '+77000000022');
    await page.getByTestId('org-bin').fill('150540000126');
    await page.getByTestId('org-add').click();
    await expect(page.getByTestId('companies')).toContainText('Нужна доверенность');
    await page.getByTestId('poa-file').setInputFiles({
      name: 'poa.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%%EOF\n'),
    });
    await page.getByTestId('poa-valid').fill('2030-12-31');
    await page.getByTestId('poa-submit').click();
    await expect(page.getByTestId('companies')).toContainText('На проверке');

    const adminCtx = await browser.newContext({ locale: 'ru-RU' });
    const admin = await adminCtx.newPage();
    await adminDemoLogin(admin, 'admin1');
    await admin.goto(`${ADMIN}/organizations`);
    const row = admin.getByTestId('member-row').filter({ hasText: 'Нурлан Покупатель-2' });
    await row.getByTestId('member-approve').click();
    await admin.getByTestId('reason-input').fill('Доверенность проверена');
    await admin.getByTestId('reason-confirm').click();
    await expect(row).toHaveCount(0);
    await adminCtx.close();

    await page.reload();
    await expect(page.getByTestId('companies')).toContainText('Права подтверждены');
    const acting = page.getByTestId('acting-as');
    const orgOption = acting.locator('option').nth(1);
    await acting.selectOption((await orgOption.getAttribute('value'))!);
    await expect(acting).not.toHaveValue('PERSON');
  });

  test('admin signs in with SMS + TOTP, reveals a ИИН (audited) and publishes a legal version', async ({
    page,
  }) => {
    await page.goto(`${ADMIN}/users`);
    await expect(page).toHaveURL(/\/login/);
    await page.getByTestId('admin-iin').fill('900101300007');
    const since = Date.now() - 2000;
    await page.getByTestId('admin-login-submit').click();
    await page.getByTestId('admin-code').fill(await smsCode(page, '+77000000001', since));
    await page.getByTestId('admin-login-submit').click();
    await page.getByTestId('admin-totp').fill('000000');
    await page.getByTestId('admin-login-submit').click();
    await expect(page).toHaveURL(/\/users$/);
    await page.getByTestId('users-search').fill('930909300005');
    await page.getByRole('link', { name: /Айгерим/ }).click();
    await page.getByTestId('reveal').click();
    await page.getByTestId('reason-input').fill('Проверка по обращению');
    await page.getByTestId('reason-confirm').click();
    await expect(page.getByTestId('user-iin')).toHaveText('930909300005');

    await page.goto(`${ADMIN}/legal`);
    await page.getByTestId('legal-edit-DEPOSIT_TERMS').click();
    await page.getByTestId('legal-publish').click();
    await expect(page.getByText('Версия 2')).toBeVisible();
  });

  test('foreigner signs in with a demo digital signature and registers a phone', async ({ page }) => {
    await page.goto('/login?tab=eds');
    await page.getByTestId('eds-cert').selectOption('DEMO-NONRES-002');
    await page.getByTestId('eds-sign').click();
    for (const type of ['PUBLIC_OFFER', 'PERSONAL_DATA_CONSENT', 'PRIVACY_POLICY'])
      await page.getByTestId(`consent-${type}`).check();
    const phone = randomPhone();
    await page.getByTestId('eds-phone').fill(phone);
    const since = Date.now() - 2000;
    await page.getByRole('button', { name: 'Отправить код' }).click();
    await page.getByTestId('eds-code').fill(await smsCode(page, phone, since));
    await page.getByRole('button', { name: 'Завершить регистрацию' }).click();
    await expect(page).toHaveURL(/\/cabinet/);
    await expect(page.getByText('Нерезидент')).toBeVisible();
  });
});
