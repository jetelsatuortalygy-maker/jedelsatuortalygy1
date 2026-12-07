import { expect, test } from '@playwright/test';
import { adminDemoLogin, switchLang } from './helpers';

test.describe('stage 1: foundation', () => {
  test('site opens with demo banner and switches between 4 languages @mobile', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('demo-banner')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Прозрачные онлайн-торги');
    await expect(page.getByTestId('home-kinds')).toContainText('Квартиры, коммерческая недвижимость, земля, авто');
    await switchLang(page, 'kk');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Ашық');
    await switchLang(page, 'en');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Transparent');
    await switchLang(page, 'zh-Hans');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('透明');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('rules page shows numbers from platform settings and legal placeholders', async ({ page }) => {
    await page.goto('/rules');
    await expect(page.getByTestId('rules-list')).toContainText('53%');
    await expect(page.getByTestId('rules-list')).toContainText('50');
    await page.getByRole('main').getByRole('link', { name: 'Условия задатка' }).click();
    await expect(page.getByText('[Текст будет предоставлен после регистрации ТОО]')).toBeVisible();
  });

  test('admin panel opens with the full menu @mobile', async ({ page }) => {
    await adminDemoLogin(page);
    await expect(page.getByTestId('demo-banner')).toBeVisible();
    const vw = page.viewportSize()?.width ?? 1280;
    if (vw < 1024) await page.getByRole('button', { name: 'Меню' }).click();
    const menu = page.getByTestId('admin-menu').last();
    await expect(menu).toContainText('Модерация');
    await expect(menu).toContainText('Сделки');
    await expect(menu).toContainText('Согласования');
  });
});
