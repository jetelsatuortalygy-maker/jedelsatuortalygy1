import { resolve } from 'node:path';
import PDFDocument from 'pdfkit';
import { formatAlmaty, formatTiyn } from '@jso/shared';

const FONT_DIR = resolve(__dirname, '../../../assets/fonts');

/** Immutable content of a deposit agreement (docs/09 §2.6). The PDF is built only from it. */
export interface AgreementSnapshot {
  number: string;
  kind: 'BUYER_ADVANCE' | 'SELLER_DEPOSIT';
  createdAt: string;
  operator: { legalName: string; bin: string; address: string };
  payer: { fullName: string; idLabel: string; idMasked: string | null; company: { name: string; bin: string } | null };
  lot: { id: string; title: string; auctionStartsAt: string | null };
  amountTiyn: string;
  amountWords: string;
  method: 'TRANSFER' | 'BALANCE';
  paidAt: string;
  bankRef: string | null;
  refCode: string | null;
  terms: { type: string; version: number; title: string; text: string };
  consent: { phoneMasked: string | null; acceptedAt: string | null; ip: string | null };
}

/** Markdown of a legal text → lines for the PDF: headings, paragraphs and list items (no other markup). */
export function markdownToBlocks(md: string): Array<{ kind: 'h' | 'p' | 'li'; text: string }> {
  const out: Array<{ kind: 'h' | 'p' | 'li'; text: string }> = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ kind: 'p', text: para.join(' ') });
    para = [];
  };
  const clean = (s: string) =>
    s
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/__(.+?)__/g, '$1')
      .replace(/\*(.+?)\*/g, '$1')
      .replace(/`(.+?)`/g, '$1')
      .replace(/\[(.+?)\]\((.+?)\)/g, '$1 ($2)')
      .trim();
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    const h = /^#{1,6}\s+(.*)$/.exec(line);
    const li = /^(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (h) {
      flush();
      out.push({ kind: 'h', text: clean(h[1]!) });
    } else if (li) {
      flush();
      out.push({ kind: 'li', text: clean(li[1]!) });
    } else para.push(clean(line));
  }
  flush();
  return out;
}

/** «Соглашение о взносе» as a PDF (Russian), from the stored snapshot. Repeated rendering gives the same text. */
export function renderAgreementPdf(s: AgreementSnapshot): Promise<Buffer> {
  return new Promise((done, fail) => {
    const title = s.kind === 'BUYER_ADVANCE' ? 'Соглашение об авансе участника торгов' : 'Соглашение о гарантийном взносе продавца';
    const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: `${title} № ${s.number}`, CreationDate: new Date(s.createdAt) } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => done(Buffer.concat(chunks)));
    doc.on('error', fail);
    doc.registerFont('regular', resolve(FONT_DIR, 'DejaVuSans.ttf'));
    doc.registerFont('bold', resolve(FONT_DIR, 'DejaVuSans-Bold.ttf'));

    doc.font('bold').fontSize(15).text(`${title} № ${s.number}`, { align: 'center' });
    doc.moveDown(0.3).font('regular').fontSize(10).fillColor('#555').text(`от ${formatAlmaty(s.createdAt)}`, { align: 'center' }).fillColor('#000');
    doc.moveDown(1);

    const row = (label: string, value: string) => {
      const y = doc.y;
      doc.font('regular').fontSize(10).fillColor('#555').text(label, 50, y, { width: 190 });
      doc.fillColor('#000').text(value || '—', 245, y, { width: 300 });
      doc.moveDown(0.35);
    };
    const section = (text: string) => {
      doc.moveDown(0.6).font('bold').fontSize(12).text(text, 50);
      doc.moveDown(0.3);
    };

    section('Стороны');
    row('Оператор', [s.operator.legalName, s.operator.bin ? `БИН ${s.operator.bin}` : '', s.operator.address].filter(Boolean).join(', '));
    row(s.kind === 'BUYER_ADVANCE' ? 'Участник торгов' : 'Продавец', [s.payer.fullName, s.payer.idMasked ? `${s.payer.idLabel} ${s.payer.idMasked}` : ''].filter(Boolean).join(', '));
    if (s.payer.company) row('От имени компании', `${s.payer.company.name}, БИН ${s.payer.company.bin}`);

    section('Предмет');
    row('Лот', s.lot.title);
    row('Номер лота', s.lot.id);
    if (s.lot.auctionStartsAt) row('Начало торгов', formatAlmaty(s.lot.auctionStartsAt));
    row(s.kind === 'BUYER_ADVANCE' ? 'Сумма аванса' : 'Сумма гарантийного взноса', formatTiyn(BigInt(s.amountTiyn)));
    row('Прописью', s.amountWords);
    row('Способ оплаты', s.method === 'TRANSFER' ? 'Перевод по реквизитам' : 'С баланса в личном кабинете');
    row('Дата оплаты', formatAlmaty(s.paidAt));
    if (s.bankRef) row('Номер банковской операции', s.bankRef);
    if (s.refCode) row('Код платежа', s.refCode);

    section(`Условия: ${s.terms.title} (версия ${s.terms.version})`);
    for (const b of markdownToBlocks(s.terms.text)) {
      if (b.kind === 'h') doc.moveDown(0.3).font('bold').fontSize(10).text(b.text, 50);
      else if (b.kind === 'li') doc.font('regular').fontSize(9).text(`•  ${b.text}`, 60, undefined, { width: 485 });
      else doc.font('regular').fontSize(9).text(b.text, 50, undefined, { width: 495, align: 'justify' });
      doc.moveDown(0.25);
    }

    section('Подписание');
    doc
      .font('regular')
      .fontSize(10)
      .text(
        s.consent.acceptedAt
          ? `Принято кодом из SMS на номер ${s.consent.phoneMasked ?? '—'}, ${formatAlmaty(s.consent.acceptedAt, true)}${s.consent.ip ? `, IP ${s.consent.ip}` : ''}.`
          : 'Условия приняты при подаче заявки в личном кабинете.',
        50,
      );
    doc.moveDown(0.5).fillColor('#555').fontSize(8).text('Документ сформирован автоматически из неизменяемой записи платформы. Подлинность проверяется по номеру соглашения у оператора.', 50);
    doc.end();
  });
}
