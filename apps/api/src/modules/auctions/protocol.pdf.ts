import { resolve } from 'node:path';
import PDFDocument from 'pdfkit';
import { formatAlmaty, formatTenge, pseudonym } from '@jso/shared';
import { translate } from '@jso/i18n';
import type { ProtocolJson } from './auction.engine';

const FONT_DIR = resolve(__dirname, '../../../assets/fonts');

/** Auction protocol as a PDF (Russian; names are pseudonyms). Built only from the stored, immutable JSON. */
export function renderProtocolPdf(p: ProtocolJson, operatorName: string): Promise<Buffer> {
  return new Promise((done, fail) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: `Протокол торгов ${p.number}` } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => done(Buffer.concat(chunks)));
    doc.on('error', fail);
    doc.registerFont('regular', resolve(FONT_DIR, 'DejaVuSans.ttf'));
    doc.registerFont('bold', resolve(FONT_DIR, 'DejaVuSans-Bold.ttf'));

    doc.font('bold').fontSize(16).text(`Протокол торгов № ${p.number}`, { align: 'center' });
    doc.moveDown(0.3).font('regular').fontSize(10).fillColor('#555').text(operatorName, { align: 'center' }).fillColor('#000');
    doc.moveDown(1);

    const row = (label: string, value: string) => {
      const y = doc.y;
      doc.font('regular').fontSize(10).fillColor('#555').text(label, 50, y, { width: 190 });
      doc.fillColor('#000').text(value, 245, y, { width: 300 });
      doc.moveDown(0.35);
    };
    row('Лот', p.lotTitle);
    row('Вид актива', translate('ru', `assets.category.${p.category ?? 'APARTMENT'}.one`));
    if (p.facts) row('Характеристики', p.facts);
    const place = [p.city, p.addressPublic].filter((x) => x && x.trim()).join(', ');
    if (place) row('Место (без точного адреса)', place);
    // Stage 12 (docs/08 §4): the basis of the sale and the bank selling the lot; absent in older protocols.
    if (p.saleBasis && p.saleBasis !== 'OWNER') row('Основание продажи', translate('ru', `bank.basis.${p.saleBasis}.title`));
    if (p.sellerBank) row('Продавец — банк', p.sellerBank);
    row('Номер лота', p.lotId);
    row('Версия карточки / правил', `${p.cardVersion} / ${p.rulesVersion}`);
    row('Начало торгов', formatAlmaty(p.startedAt ?? p.startsAt, true));
    row('Окончание торгов', formatAlmaty(p.finishedAt, true));
    row('Стартовая цена', formatTenge(BigInt(p.startPriceTenge)));
    row('Итоговая цена', formatTenge(BigInt(p.finalPriceTenge)));
    row('Шаг / таймер', `+${p.bidStepBp / 100}% / ${p.timerSeconds} с`);
    row('Допущено участников', String(p.participants));
    if (p.quorumMin !== undefined) row('Кворум / допущено на стоп заявок', `${p.quorumMin} / ${p.admittedAtClose ?? p.participants}`);
    if (p.postponements) row('Переносы торгов', `${p.postponements}${p.originalStartsAt ? `, исходная дата ${formatAlmaty(p.originalStartsAt, true)}` : ''}`);
    row('Победитель', pseudonym(p.winnerNo));
    row('Второе место', p.runnerUpNo ? pseudonym(p.runnerUpNo) : '—');

    // Stage 11 (docs/08 §3.6): the descent before the live session. Older protocols have no such block.
    if (p.dutch !== undefined) {
      doc.moveDown(0.8).font('bold').fontSize(12).text('Спуск цены', 50);
      doc.moveDown(0.4);
      if (p.dutch === null) {
        row('Спуск', 'не проводился (торги без спуска)');
      } else {
        if (p.basePriceTenge !== undefined) row('Базовая цена (начало спуска)', formatTenge(BigInt(p.basePriceTenge)));
        row('Минимальная цена спуска', formatTenge(BigInt(p.startPriceTenge)));
        row('Ступеней снижения', String(p.dutch.steps));
        row('Спуск', `${formatAlmaty(p.dutch.startsAt, true)} — ${formatAlmaty(p.dutch.closesAt, true)}`);
        row(
          'Фиксация цены',
          p.dutch.fixedPriceTenge !== null && p.dutch.fixedByNo !== null && p.dutch.fixedAt
            ? `${formatTenge(BigInt(p.dutch.fixedPriceTenge))} — ${pseudonym(p.dutch.fixedByNo)}, ${formatAlmaty(p.dutch.fixedAt, true)}`
            : 'никто не зафиксировал цену',
        );
      }
    }

    doc.moveDown(0.8).font('bold').fontSize(12).text('Принятые ставки', 50);
    doc.moveDown(0.4);
    const cols = [50, 80, 190, 300, 420];
    const line = (cells: string[], bold = false) => {
      if (doc.y > 760) doc.addPage();
      const y = doc.y;
      doc.font(bold ? 'bold' : 'regular').fontSize(10);
      cells.forEach((c, i) => doc.text(c, cols[i]!, y, { width: (cols[i + 1] ?? 545) - cols[i]! - 5 }));
      doc.moveDown(0.3);
    };
    line(['№', 'Участник', 'Сумма', 'Вид', 'Время (Алматы)'], true);
    for (const b of p.bids) {
      line([String(b.seq), pseudonym(b.pseudonymNo), formatTenge(BigInt(b.amountTenge)), b.kind === 'DUTCH' ? 'Фиксация на спуске' : 'Ставка', formatAlmaty(b.acceptedAt, true)]);
    }

    doc.moveDown(1).font('regular').fontSize(8).fillColor('#555');
    doc.text('Время указано по Алматы (UTC+5). Имена участников обезличены. Документ сформирован автоматически платформой.', 50, doc.y, { width: 495 });
    doc.end();
  });
}
