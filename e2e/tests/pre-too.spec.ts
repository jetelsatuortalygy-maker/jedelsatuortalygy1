import { writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { JPEG, smsCode } from './helpers';
import {
  ADMIN_M,
  API_M,
  SCREENS,
  adminPage,
  noHorizontalScroll,
  openLot,
  shot,
  verifiedBuyer,
} from './manual-helpers';

/**
 * Stage 17 (guide §1, docs/09 §6 AT46, AT49): the money path of the «до ТОО» mode end to end in the browser, on the
 * manual stack — a receipt rejected and sent again, a wrong amount that goes to the balance, the advance paid from the
 * balance without a receipt, the withdrawal approved by two administrators and sent from the bank by hand.
 * The rest of the path has its own specs: phone-auth (sign-in, анкета), manual-pay (transfer → admission → PDF),
 * postpone (no quorum, exit, notary, settlement).
 * Screenshots: `SCREENS_DIR=/mnt/project-files/screens/pre-too … npx playwright test tests/pre-too.spec.ts`.
 */
const tenge = (tiyn: number) => new Intl.NumberFormat('ru-RU').format(tiyn / 100).replace(/\s/g, ' ');

/** «150 000» in the page text, whatever space the number format uses. */
const amountRe = (tiyn: number) => new RegExp(tenge(tiyn).replace(/ /g, '\\s?'));

/**
 * Asks for an SMS code and returns it. One number gets at most one code a minute: when the site says «Новый код можно
 * запросить через N с», the buyer waits and asks again, as a person would.
 */
async function askCode(page: Page, button: string, phone: string, match: RegExp): Promise<string> {
  for (let i = 0; i < 3; i++) {
    const since = Date.now() - 2000;
    const [res] = await Promise.all([
      page.waitForResponse(
        (r) => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/code'),
      ),
      page.getByTestId(button).click(),
    ]);
    if (res.status() !== 429) return smsCode(page, phone, since, match);
    const body = (await res.json()) as { details?: { seconds?: number } };
    await page.waitForTimeout(((body.details?.seconds ?? 60) + 1) * 1000);
  }
  throw new Error(`no SMS code for ${button}`);
}

async function uploadReceipt(page: Page, phone: boolean) {
  // On the phone the demo button draws a sample receipt; on the computer a file is chosen.
  if (phone) await page.getByTestId('receipt-demo').click();
  else
    await page
      .getByTestId('receipt-file')
      .setInputFiles({ name: 'receipt.jpg', mimeType: 'image/jpeg', buffer: JPEG });
  await page.getByTestId('receipt-submit').click();
}

test.describe('stage 17: the money path of the «до ТОО» mode', () => {
  test.use({ deviceScaleFactor: SCREENS ? 2 : 1 });
  test.beforeAll(async ({ request }) => {
    const meta = (await (await request.get(`${API_M}/meta`)).json()) as {
      payments?: string;
      identity?: string;
    };
    test.skip(
      meta.payments !== 'manual' || meta.identity !== 'manual',
      'this stand does not run the «до ТОО» mode',
    );
  });

  test('a rejected receipt is sent again; a wrong amount goes to the balance; the advance is paid from it; the rest is withdrawn and sent by hand', async ({
    page,
    browser,
  }, info) => {
    test.setTimeout(480_000);
    const phone = info.project.name === 'manual-mobile';
    const p = phone ? 'mobile-' : '';
    const adminView = phone ? { width: 375, height: 812 } : undefined;
    const lot = await openLot(page);
    const buyer = await verifiedBuyer(page, browser);
    const extra = 50_000_00; // tiyn: the buyer sends 50 000 ₸ more than the advance

    // 1. The application and the transfer.
    await page.goto(`/lots/${lot.id}/participate`);
    await page.getByTestId('accept-DEPOSIT_TERMS').check();
    await page.getByTestId('accept-PUBLIC_OFFER').check();
    await page.getByTestId('pay-deposit').click();
    await page.getByTestId('pay-code').fill(await askCode(page, 'pay-code-get', buyer.phone, /по лоту/));
    await page.getByTestId('pay-confirm').click();
    await expect(page).toHaveURL(/\/pay\/[0-9a-f-]{36}$/);
    const transfer = page.getByTestId('transfer-page');
    const code = (await page.getByTestId('transfer-code').innerText()).trim();
    await uploadReceipt(page, phone);
    await expect(transfer).toHaveAttribute('data-status', 'ON_REVIEW');

    // 2. The administrator does not see the money in the statement: rejects with the reason.
    const admin = await adminPage(browser, adminView);
    await admin.goto(`${ADMIN_M}/receipts`);
    await admin.getByTestId('receipt-row').filter({ hasText: code }).getByTestId('receipt-open').click();
    await admin.getByTestId('receipt-reject-open').click();
    await admin.getByTestId('receipt-reason').selectOption('NOT_IN_STATEMENT');
    await shot(admin, `${p}01-admin-receipt-reject`);
    await admin.getByTestId('receipt-reject').click();
    await expect(admin).toHaveURL(/\/receipts$/);

    // 3. The buyer sees why and sends the receipt again (attempt 2 of 3).
    await page.reload();
    await expect(transfer).toHaveAttribute('data-status', 'REJECTED');
    await expect(page.getByTestId('transfer-reject-reason')).toBeVisible();
    await noHorizontalScroll(page);
    await shot(page, `${p}02-transfer-rejected`);
    await uploadReceipt(page, phone);
    await expect(transfer).toHaveAttribute('data-status', 'ON_REVIEW');

    // 4. The money did arrive, but 50 000 ₸ more: confirmed with the real amount → all of it goes to the balance.
    await admin.goto(`${ADMIN_M}/receipts`);
    await admin.getByTestId('receipt-row').filter({ hasText: code }).getByTestId('receipt-open').click();
    // The first, rejected attempt stays in the history of the card.
    await expect(admin.getByTestId('receipt-history').locator('li')).toHaveCount(1);
    await admin.getByTestId('receipt-received').fill(String((lot.depositTiyn + extra) / 100));
    await admin.getByTestId('receipt-bank-ref').fill(`OP-${Date.now()}`);
    await admin.getByTestId('receipt-seen').check();
    await shot(admin, `${p}03-admin-receipt-other-amount`);
    await admin.getByTestId('receipt-confirm').click();
    await expect(admin).toHaveURL(/\/receipts$/);

    await page.goto('/cabinet/wallet');
    await expect(page.getByTestId('wallet-available')).toContainText(amountRe(lot.depositTiyn + extra), {
      timeout: 15_000,
    });
    await shot(page, `${p}04-wallet-balance`);

    // 5. The advance from the balance: one SMS code, admitted at once, no receipt.
    await page.goto(`/lots/${lot.id}/participate`);
    await page.getByTestId('pay-deposit').click();
    await page.getByTestId('pay-method-BALANCE').click();
    await shot(page, `${p}05-pay-from-balance`);
    await page.getByTestId('pay-code').fill(await askCode(page, 'pay-code-get', buyer.phone, /с баланса/));
    await page.getByTestId('pay-confirm').click();
    await expect(page.getByTestId('admitted-name')).toBeVisible({ timeout: 15_000 });
    await shot(page, `${p}06-admitted-from-balance`);

    // 6. Payout requisites (a new IBAN closes withdrawals for 24 hours; the demo admin lifts the pause).
    await page.goto('/cabinet/wallet');
    await expect(page.getByTestId('wallet-available')).toContainText(amountRe(extra));
    await page.getByTestId('requisites-edit').click();
    await page.getByTestId('req-type').selectOption('IBAN');
    await page.getByTestId('req-value').fill('KZ86125KZT5004100100');
    await page
      .getByTestId('req-code')
      .fill(await askCode(page, 'req-send-code', buyer.phone, /реквизитов выплат/));
    await page.getByTestId('req-save').click();
    await expect(page.getByTestId('payout-blocked')).toBeVisible();
    await admin.goto(`${ADMIN_M}/users`);
    await admin.getByTestId('users-search').fill(buyer.iin);
    await admin.locator('a[href^="/users/"]').first().click();
    await admin.getByTestId('lift-cooldown').click();
    await expect(admin.getByTestId('user-note')).toBeVisible();

    // 7. The withdrawal of the rest with an SMS code.
    await page.reload();
    await expect(page.getByTestId('payout-blocked')).toHaveCount(0);
    await page.getByTestId('payout-open').click();
    await page.getByTestId('payout-amount').fill(String(extra / 100));
    await page
      .getByTestId('payout-code')
      .fill(await askCode(page, 'payout-send-code', buyer.phone, /для вывода/));
    await page.getByTestId('payout-confirm').click();
    const mine = page.getByTestId('payout-row').first();
    await expect(mine).toHaveAttribute('data-status', 'AWAITING_APPROVAL', { timeout: 15_000 });
    await admin.context().close();

    // 8. Two administrators: «К выплате», then the approval by the other one.
    const admin1 = await adminPage(browser, adminView, 'admin1');
    await admin1.goto(`${ADMIN_M}/payouts`);
    const row = admin1.getByTestId('payout-row').filter({ hasText: buyer.name });
    await row.getByTestId('payout-approve').click();
    // The reason names the buyer: the approval card of the second administrator is found by it.
    await admin1
      .getByTestId('reason-input')
      .fill(`Остаток после аванса, реквизиты сверены с анкетой: ${buyer.name}`);
    await admin1.getByTestId('reason-confirm').click();
    await expect(row.getByTestId('payout-own')).toBeVisible({ timeout: 15_000 });
    const admin2 = await adminPage(browser, adminView, 'admin2');
    await admin2.goto(`${ADMIN_M}/approvals`);
    const approval = admin2
      .locator('[data-testid=approval][data-action=PAYOUT]')
      .filter({ hasText: buyer.name });
    await approval.getByTestId('approval-approve').click();
    await expect(approval).toHaveCount(0, { timeout: 15_000 });

    // 9. «К отправке»: the full requisites (the view is audited), the bank transfer, «Отправлено» with the proof.
    await admin2.goto(`${ADMIN_M}/payouts`);
    await admin2.getByRole('button', { name: /К отправке/ }).click();
    const send = admin2.getByTestId('manual-payout-row').filter({ hasText: buyer.name });
    await expect(send).toHaveCount(1, { timeout: 15_000 });
    await send.getByTestId('manual-payout-reveal').click();
    await expect(send.getByTestId('manual-payout-requisites')).toContainText('KZ86125KZT5004100100');
    await shot(admin2, `${p}07-admin-payout-to-send`);
    await send.getByTestId('manual-payout-sent').click();
    await admin2.getByTestId('manual-payout-bank-ref').fill(`OUT-${Date.now()}`);
    await admin2
      .getByTestId('manual-payout-proof')
      .setInputFiles({ name: 'proof.jpg', mimeType: 'image/jpeg', buffer: JPEG });
    await admin2.getByTestId('manual-payout-sent-confirm').click();
    await expect(send).toHaveCount(0, { timeout: 15_000 });

    // 10. The buyer: «Отправлено» with the bank operation, the balance is empty, the SMS came.
    await page.reload();
    await expect(mine).toHaveAttribute('data-status', 'SENT', { timeout: 15_000 });
    await expect(page.getByTestId('payout-bank-ref')).toBeVisible();
    await expect(page.getByTestId('wallet-available')).toHaveText(/^\s*0(\s|₸|$)/);
    await noHorizontalScroll(page);
    await shot(page, `${p}08-wallet-payout-sent`);
    await expect
      .poll(
        async () => {
          const rows = (await (await page.request.get(`${API_M}/demo/sms`)).json()) as Array<{
            phone: string;
            text: string;
          }>;
          return rows.some((r) => r.phone === buyer.phone && /отправил|отправлен/i.test(r.text));
        },
        { timeout: 15_000 },
      )
      .toBe(true);

    // 11. The books: the ledger reconciles; the agreement PDF is kept in the wallet.
    await admin2.goto(`${ADMIN_M}/finance`);
    await expect(admin2.getByTestId('bank-balance')).toBeVisible();
    await shot(admin2, `${p}09-admin-finance`);
    if (SCREENS && !phone) {
      // The first page of the agreement for the customer's screenshots (converted to PNG outside the test).
      const list = (await (await page.request.get(`${API_M}/me/agreements`)).json()) as Array<{ id: string }>;
      const file = (await (await page.request.get(`${API_M}/me/agreements/${list[0]!.id}/file`)).json()) as {
        url: string;
      };
      writeFileSync(`${SCREENS}/agreement.pdf`, await (await page.request.get(file.url)).body());
    }
    await admin1.context().close();
    await admin2.context().close();
  });
});
