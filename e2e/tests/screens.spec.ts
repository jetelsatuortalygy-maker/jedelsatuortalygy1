import { mkdirSync } from 'node:fs';
import { test, type Page } from '@playwright/test';
import { ADMIN, adminDemoLogin, siteLogin } from './helpers';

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
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
  };

  test('site and admin screens', async ({ page, browser }, info) => {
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

    const ctx = await browser.newContext({ locale: 'ru-RU', viewport: page.viewportSize() ?? undefined, deviceScaleFactor: 2 });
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
    await ctx.close();
  });
});
