import {
  INK,
  LINE,
  LINE_STRONG,
  MARGIN,
  PORTRAIT,
  qrCode,
  SOFT,
  startPdf,
  zatcaQrText,
  type StoreLogo,
} from '@commerce/core';
import type { z } from 'zod';
import { placeName, type Scheme } from '../common/places.js';
import { KIND_INFO } from './amounts.js';
import type { documentView } from './documents.service.js';

type Language = 'en' | 'ar';
type Text = Record<Language, string>;
type Document = z.input<typeof documentView>;

/**
 * An invoice, credit note, bill or supplier credit as a PDF: the store, the document and who it is for, the lines, the
 * tax by rate, the total, and what is still owed. In English or Arabic. Once the store is registered for tax, a sales
 * document is a tax invoice with what its country asks for: the title, both tax numbers, the tax on each line, in
 * India the HSN or SAC code and the place of supply, and in Saudi Arabia Arabic beside English and, on a simplified
 * tax invoice, ZATCA's QR code. See docs/tax.md.
 */
export interface DocumentPdfInput {
  document: Document;
  language: Language;
  store: { name: string; country: string; zone: string; logo?: StoreLogo | undefined };
  madeAt: Date;
}

/** What each country calls the tax number. */
const TAX_NUMBER: Record<Scheme, Text> = {
  ae_vat: { en: 'TRN', ar: 'رقم التسجيل الضريبي' },
  sa_vat: { en: 'VAT number', ar: 'الرقم الضريبي' },
  in_gst: { en: 'GSTIN', ar: 'GSTIN' },
};

/** Keeps a number that follows Arabic words in its own left-to-right run, after the label. */
const LTR = '\u200e';

/** The usual name of a tax part, in Arabic too: the part names staff type stay as they are. */
const PART_WORDS: Record<string, Text> = {
  VAT: { en: 'VAT', ar: 'ضريبة القيمة المضافة' },
};

const words = {
  draft: { en: 'Draft', ar: 'مسودة' },
  cancelled: { en: 'Cancelled', ar: 'ملغاة' },
  date: { en: 'Date', ar: 'التاريخ' },
  due: { en: 'Due', ar: 'تاريخ الاستحقاق' },
  reference: { en: 'Reference', ar: 'المرجع' },
  against: { en: 'Against', ar: 'مقابل' },
  to: { en: 'To', ar: 'إلى' },
  from: { en: 'From', ar: 'من' },
  taxNumber: { en: 'Tax number', ar: 'الرقم الضريبي' },
  description: { en: 'Description', ar: 'الوصف' },
  quantity: { en: 'Qty', ar: 'الكمية' },
  price: { en: 'Unit price', ar: 'سعر الوحدة' },
  tax: { en: 'Tax', ar: 'الضريبة' },
  amount: { en: 'Amount', ar: 'المبلغ' },
  subtotal: { en: 'Subtotal', ar: 'المجموع قبل الضريبة' },
  total: { en: 'Total', ar: 'الإجمالي' },
  settled: { en: 'Paid and credited', ar: 'المدفوع والمخصوم' },
  owed: { en: 'Still to pay', ar: 'المتبقي للدفع' },
  notes: { en: 'Notes', ar: 'ملاحظات' },
  page: { en: 'Page {n} of {total}', ar: 'صفحة {n} من {total}' },
  taxInvoice: { en: 'Tax Invoice', ar: 'فاتورة ضريبية' },
  simplified: { en: 'Simplified Tax Invoice', ar: 'فاتورة ضريبية مبسطة' },
  taxCreditNote: { en: 'Tax Credit Note', ar: 'إشعار دائن ضريبي' },
  creditNote: { en: 'Credit Note', ar: 'إشعار دائن' },
  issued: { en: 'Issued', ar: 'وقت الإصدار' },
  placeOfSupply: { en: 'Place of supply', ar: 'مكان التوريد' },
  state: { en: 'State', ar: 'الولاية' },
  code: { en: 'HSN/SAC', ar: 'HSN/SAC' },
  rate: { en: 'Rate', ar: 'النسبة' },
  taxAmount: { en: 'Tax', ar: 'الضريبة' },
  reverseCharge: {
    en: 'Reverse charge: {tax} of {amount} is accounted for by the recipient, not in the total',
    ar: 'احتساب عكسي: {tax} بمبلغ {amount} يحتسبها المستلم، وليست ضمن الإجمالي',
  },
} satisfies Record<string, Text>;

const ROW = 18;
const BOTTOM = 70;

const localeOf = (language: Language) => (language === 'ar' ? 'ar-AE-u-nu-latn' : 'en-GB');

/** An amount in the smallest unit as people read it: "AED 1,050.00". */
export function moneyText(amount: number, currency: string, language: Language) {
  const format = new Intl.NumberFormat(localeOf(language), { style: 'currency', currency });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return format.format(amount / 10 ** digits);
}

const dayText = (day: string, language: Language) =>
  new Intl.DateTimeFormat(localeOf(language), {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));

/**
 * Text someone typed, kept in its own direction: English notes on an Arabic page keep their full stop at the end.
 * The first strong letter decides; nothing is shown for empty text.
 */
const typed = (text: string | null | undefined) => (text ? `\u2068${text}\u2069` : '');

const countryText = (code: string | null, language: Language) =>
  code ? (new Intl.DisplayNames([language === 'ar' ? 'ar' : 'en-GB'], { type: 'region' }).of(code) ?? code) : '';

/** The title of a sales document from a registered store, as its country's rules word it. */
function taxTitle(document: Document): Text | null {
  const seller = document.seller;
  if (!seller || KIND_INFO[document.kind].side !== 'sales') return null;
  if (document.kind === 'credit_note') {
    // UAE: "Tax Credit Note" (Executive Regulation, article 60); Saudi Arabia: its type, "Credit Note" (ZATCA).
    return seller.scheme === 'ae_vat' ? words.taxCreditNote : seller.scheme === 'sa_vat' ? words.creditNote : null;
  }
  // Saudi Arabia: a simplified tax invoice when the buyer has no VAT number (ZATCA, Guideline for Tax Invoicing).
  if (seller.scheme === 'sa_vat' && !document.party.taxNumber) return words.simplified;
  return words.taxInvoice;
}

const timeText = (at: Date, zone: string, language: Language) =>
  new Intl.DateTimeFormat(localeOf(language), {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: zone,
  }).format(at);

/** An amount as a plain decimal, such as "1150.00", for the QR code. */
const decimal = (amount: number, currency: string) => {
  const digits =
    new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
  return (amount / 10 ** digits).toFixed(digits);
};

export async function documentPdf(input: DocumentPdfInput): Promise<Buffer> {
  const { document, language } = input;
  const rightToLeft = language === 'ar';
  const kind = KIND_INFO[document.kind];
  const seller = kind.side === 'sales' ? document.seller : null;
  const scheme = seller?.scheme ?? null;
  // Saudi tax invoices are in Arabic; an English one carries the Arabic beside it.
  const both = scheme === 'sa_vat' && language === 'en';
  /** A label, with the Arabic after it on a Saudi invoice in English. */
  const say = (word: Text) => (both ? `${word.en} / ${word.ar}` : word[language]);
  // A tax total: the rate stays with the English words, so its digits do not jump to the other side of the Arabic.
  const taxLine = (name: string, rate: string) => {
    const known = PART_WORDS[name];
    if (!known) return `${name} ${rate}`;
    return both ? `${known.en} ${rate} / ${known.ar}` : `${known[language]} ${rate}`;
  };
  const heading = taxTitle(document);
  const name = heading ? heading[language] : kind.label[language];
  const title = document.number ? `${name} ${document.number}` : name;
  const { doc, page, done } = startPdf({
    size: PORTRAIT,
    title,
    author: input.store.name,
    language,
    rightToLeft,
  });
  const money = (amount: number) => moneyText(amount, document.currency, language);
  const inner = page.inner;

  // The store, and the document's name and number on the other side.
  let y = MARGIN;
  let x = 0;
  const logo = input.store.logo;
  if (logo && logo.width > 0 && logo.height > 0) {
    const scale = Math.min(40 / logo.height, 140 / logo.width);
    const width = logo.width * scale;
    doc.image(logo.png, page.left(0, width), y, { width, height: logo.height * scale });
    x = width + 12;
  }
  page.text(seller?.legalName || input.store.name, x, y + 16, { size: 12, bold: true, width: inner / 2 - x });
  const sellerLines = seller
    ? [
        ...seller.address
          .split('\n')
          .map((line) => typed(line.trim()))
          .filter(Boolean)
          .slice(0, 3),
        ...(scheme === 'in_gst' ? [`${say(words.state)}: ${seller.placeName[language]}`] : []),
        `${say(TAX_NUMBER[scheme!])}: ${LTR}${seller.taxNumber}`,
      ]
    : [countryText(input.store.country, language)];
  sellerLines.forEach((line, i) => {
    page.text(line, x, y + 31 + i * 12, {
      size: 9,
      color: i === sellerLines.length - 1 && seller ? INK : SOFT,
      width: inner / 2 - x,
    });
  });
  page.text(name, inner / 2, y + 16, {
    size: heading && name.length > 14 ? 16 : 20,
    bold: true,
    width: inner / 2,
    align: 'end',
  });
  if (both && heading) {
    page.text(heading.ar, inner / 2, y + 33, { size: 12, bold: true, width: inner / 2, align: 'end' });
  }
  const status =
    document.status === 'draft'
      ? words.draft[language]
      : document.status === 'cancelled'
        ? words.cancelled[language]
        : '';
  page.text([document.number ?? '', status].filter(Boolean).join(' · '), inner / 2, y + (both && heading ? 49 : 33), {
    size: 10,
    color: SOFT,
    width: inner / 2,
    align: 'end',
  });
  y += Math.max(70, 31 + sellerLines.length * 12 + 18);

  // Who it is for, and its dates.
  const party = document.party;
  const partyLines = [
    typed(party.name),
    typed(party.email),
    typed(party.phone),
    [typed(party.city), countryText(party.country, language)].filter(Boolean).join(language === 'ar' ? '، ' : ', '),
    scheme === 'in_gst' && party.region
      ? `${say(words.state)}: ${placeName('in_gst', party.region, language)} (${party.region})`
      : '',
    party.taxNumber ? `${scheme ? say(TAX_NUMBER[scheme]) : words.taxNumber[language]}: ${LTR}${party.taxNumber}` : '',
  ].filter(Boolean);
  page.text(say(kind.side === 'sales' ? words.to : words.from), 0, y, { size: 9, color: SOFT });
  partyLines.forEach((line, i) => {
    page.text(line, 0, y + 15 + i * 13, { size: i === 0 ? 11 : 9.5, bold: i === 0, width: inner / 2 - 10 });
  });
  const facts: [string, string][] = [
    [say(words.date), dayText(document.date, language)],
    ...(scheme === 'sa_vat' && document.postedAt
      ? [[say(words.issued), timeText(document.postedAt, input.store.zone, language)] as [string, string]]
      : []),
    ...(kind.credit ? [] : [[say(words.due), dayText(document.dueDate, language)] as [string, string]]),
    ...(document.place
      ? [
          [
            say(words.placeOfSupply),
            `${placeName('in_gst', document.place.code, language)} (${document.place.code})`,
          ] as [string, string],
        ]
      : []),
    ...(document.reference ? [[say(words.reference), typed(document.reference)] as [string, string]] : []),
    ...(document.credits?.number ? [[say(words.against), document.credits.number] as [string, string]] : []),
  ];
  facts.forEach(([label, value], i) => {
    const at = y + 15 + i * 14;
    page.text(label, inner / 2, at, { size: 9.5, color: SOFT, width: inner / 4 });
    page.text(value, (inner * 3) / 4, at, { size: 9.5, width: inner / 4, align: 'end' });
  });
  y += 15 + Math.max(partyLines.length * 13, facts.length * 14) + 22;

  // The lines. Columns from the start side: description, (India) HSN or SAC, quantity, price, the rate, (on a tax
  // invoice) the tax, and the amount.
  const withCode = scheme === 'in_gst';
  const withTax = !!seller;
  const amountWidth = withTax ? 80 : 90;
  const taxAmountWidth = withTax ? 70 : 0;
  const taxWidth = withTax ? 45 : 50;
  const priceWidth = withTax ? 75 : 85;
  const quantityWidth = withTax ? 40 : 45;
  const codeWidth = withCode ? 55 : 0;
  const descriptionWidth = inner - amountWidth - taxAmountWidth - taxWidth - priceWidth - quantityWidth - codeWidth;
  const columns = {
    description: 0,
    code: descriptionWidth,
    quantity: descriptionWidth + codeWidth,
    price: descriptionWidth + codeWidth + quantityWidth,
    tax: descriptionWidth + codeWidth + quantityWidth + priceWidth,
    taxAmount: descriptionWidth + codeWidth + quantityWidth + priceWidth + taxWidth,
    amount: inner - amountWidth,
  };
  const head = (top: number) => {
    const cells: [Text, number, number, 'start' | 'end'][] = [
      [words.description, columns.description, descriptionWidth - 10, 'start'],
      ...(withCode ? [[words.code, columns.code, codeWidth - 6, 'start'] as [Text, number, number, 'start']] : []),
      [words.quantity, columns.quantity, quantityWidth, 'end'],
      [words.price, columns.price, priceWidth, 'end'],
      [withTax ? words.rate : words.tax, columns.tax, taxWidth, 'end'],
      ...(withTax
        ? [[words.taxAmount, columns.taxAmount, taxAmountWidth, 'end'] as [Text, number, number, 'end']]
        : []),
      [words.amount, columns.amount, amountWidth, 'end'],
    ];
    for (const [word, at, width, align] of cells) {
      page.text(word[language], at, top, { size: 9, bold: true, color: SOFT, width, align });
      if (both) page.text(word.ar, at, top + 11, { size: 8, bold: true, color: SOFT, width, align });
    }
    const under = top + (both ? 18 : 7);
    page.rule(0, inner, under, LINE_STRONG);
    return under + ROW;
  };
  y = head(y);
  for (const line of document.lines) {
    if (y > page.height - BOTTOM - ROW) {
      doc.addPage({ size: PORTRAIT, margin: 0 });
      y = head(MARGIN);
    }
    page.text(typed(line.description), columns.description, y, { size: 9.5, width: descriptionWidth - 10 });
    if (withCode) page.text(line.code ?? '', columns.code, y, { size: 9.5, width: codeWidth - 6 });
    page.text(line.quantity, columns.quantity, y, { size: 9.5, width: quantityWidth, align: 'end' });
    page.text(money(line.unitPrice), columns.price, y, { size: 9.5, width: priceWidth, align: 'end' });
    page.text(line.tax?.rateText ?? '–', columns.tax, y, { size: 9.5, width: taxWidth, align: 'end' });
    if (withTax) {
      page.text(money(line.taxAmount), columns.taxAmount, y, { size: 9.5, width: taxAmountWidth, align: 'end' });
    }
    page.text(money(line.net), columns.amount, y, { size: 9.5, width: amountWidth, align: 'end' });
    page.rule(0, inner, y + 7, LINE);
    y += ROW;
  }

  // The totals, under the amounts.
  const charged = document.taxes.filter((each) => !each.reverseCharge);
  const reversed = document.taxes.filter((each) => each.reverseCharge);
  const totals: [string, string, boolean][] = [
    [say(words.subtotal), money(document.subtotal), false],
    ...charged.map(
      (each) => [taxLine(each.name, each.rateText), money(each.amount), false] as [string, string, boolean],
    ),
    [say(words.total), money(document.total), true],
    ...(document.status === 'posted' && document.settled > 0
      ? [
          [say(words.settled), money(document.settled), false] as [string, string, boolean],
          [say(words.owed), money(document.open), true] as [string, string, boolean],
        ]
      : []),
  ];
  // A simplified tax invoice in Saudi Arabia carries ZATCA's QR code (phase 1): seller, VAT number, time, total, VAT.
  const qr =
    heading === words.simplified && document.status === 'posted' && document.postedAt && seller
      ? qrCode(
          zatcaQrText({
            sellerName: seller.legalName,
            vatNumber: seller.taxNumber,
            at: document.postedAt,
            total: decimal(document.total, document.currency),
            vat: decimal(document.tax, document.currency),
          }),
        )
      : null;
  const QR_SIZE = 96;
  const labelAt = both ? inner * 0.4 : inner / 2;
  const needed = Math.max(totals.length * ROW, qr ? QR_SIZE : 0) + reversed.length * 14 + 24;
  if (y + needed > page.height - BOTTOM) {
    doc.addPage({ size: PORTRAIT, margin: 0 });
    y = MARGIN;
  }
  y += 8;
  if (qr) {
    const quiet = 4;
    const cell = QR_SIZE / (qr.length + quiet * 2);
    const left = page.left(0, QR_SIZE);
    doc
      .save()
      .rect(left, y - 4, QR_SIZE, QR_SIZE)
      .fill('#ffffff');
    doc.fillColor('#000000');
    qr.forEach((row, r) =>
      row.forEach((dark, c) => {
        if (dark) doc.rect(left + (c + quiet) * cell, y - 4 + (r + quiet) * cell, cell, cell);
      }),
    );
    doc.fill().restore();
  }
  const totalsTop = y;
  for (const [label, value, strong] of totals) {
    page.text(label, labelAt, y, {
      size: strong ? 11 : 9.5,
      bold: strong,
      color: strong ? INK : SOFT,
      width: inner - amountWidth - 40 - labelAt,
    });
    page.text(value, inner - amountWidth - 40, y, {
      size: strong ? 11 : 9.5,
      bold: strong,
      width: amountWidth + 40,
      align: 'end',
    });
    y += ROW;
  }
  for (const each of reversed) {
    y += 4;
    page.text(
      words.reverseCharge[language]
        .replace('{tax}', `${each.name} ${each.rateText}`)
        .replace('{amount}', money(each.amount)),
      labelAt,
      y,
      { size: 8.5, color: SOFT, width: inner - labelAt },
    );
    y += 10;
  }
  if (qr) y = Math.max(y, totalsTop + QR_SIZE);

  // The notes, line by line as they were written.
  if (document.notes) {
    y += 14;
    page.text(words.notes[language], 0, y, { size: 9, bold: true, color: SOFT });
    for (const line of document.notes.split('\n').slice(0, 30)) {
      y += 13;
      if (y > page.height - BOTTOM) {
        doc.addPage({ size: PORTRAIT, margin: 0 });
        y = MARGIN;
      }
      page.text(typed(line), 0, y, { size: 9.5, width: inner });
    }
  }

  // Page numbers.
  const range = doc.bufferedPageRange();
  for (let index = 0; index < range.count; index++) {
    doc.switchToPage(range.start + index);
    const bottom = page.height - MARGIN + 6;
    page.rule(0, inner, bottom - 14, LINE);
    page.text(`${input.store.name} · ${title}`, 0, bottom, { size: 8, color: SOFT, width: inner * 0.75 });
    page.text(
      words.page[language].replace('{n}', String(index + 1)).replace('{total}', String(range.count)),
      0,
      bottom,
      { size: 8, color: SOFT, width: inner, align: 'end' },
    );
  }
  doc.end();
  return done;
}
