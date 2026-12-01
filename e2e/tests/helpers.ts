import { expect, type Page } from '@playwright/test';

export const API = 'http://localhost:3100/api/v1';
export const ADMIN = 'http://localhost:4174';

/** Latest 6-digit code sent to a phone (demo SMS inbox). Waits until a message newer than `since` arrives. */
export async function smsCode(page: Page, phone: string, since = 0): Promise<string> {
  let code: string | undefined;
  await expect
    .poll(
      async () => {
        const res = await page.request.get(`${API}/demo/sms`);
        const rows = (await res.json()) as Array<{ phone: string; text: string; createdAt: string }>;
        const m = rows.find(
          (r) => r.phone === phone && Date.parse(r.createdAt) >= since && /\b\d{6}\b/.test(r.text),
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

/** On the admin lot card: fill the checklist and translations, approve 30 000 000 and publish. */
export async function publishOpenLot(page: Page) {
  const boxes = page.getByTestId('checklist').locator('input[type=checkbox]');
  await expect(boxes).toHaveCount(7);
  for (const box of await boxes.all()) await box.check();
  await page.getByTestId('save-checklist').click();
  await expect(page.getByText('Чек-лист сохранён')).toBeVisible();
  for (const l of ['ru', 'kk', 'en', 'zh-Hans'])
    await page.getByTestId(`tr-title-${l}`).locator('xpath=..').getByRole('button').click();
  await page.getByTestId('save-translations').click();
  await expect(page.getByText('Сохранено')).toBeVisible();
  await page.getByTestId('approved-base').fill('30000000');
  await expect(page.getByTestId('computed')).toContainText('15 900 000');
  await expect(page.getByTestId('computed')).toContainText('1 590 000');
  await page.getByTestId('publish').click();
  await expect(page.getByText('Опубликовано')).toBeVisible();
}

export async function adminPublish(page: Page, lotId: string) {
  await page.goto(`${ADMIN}/moderation`);
  await page.locator(`a[href="/lots/${lotId}"]`).click();
  await publishOpenLot(page);
}
