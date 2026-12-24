import { INK, LINE, LINE_STRONG, MARGIN, PORTRAIT, SOFT, startPdf, type StoreLogo } from '@commerce/core';
import type { z } from 'zod';
import { KIND_INFO } from './amounts.js';
import type { documentView } from './documents.service.js';

type Language = 'en' | 'ar';
type Text = Record<Language, string>;
type Document = z.input<typeof documentView>;

/**
 * An invoice, credit note, bill or supplier credit as a plain PDF: the store, the document and who it is for, the
 * lines, the tax by rate, the total, and what is still owed. In English or Arabic. Not a tax invoice: the words a tax
 * authority asks for (6.4) are not on it yet. See docs/invoicing.md.
 */
export interface DocumentPdfInput {
  document: Document;
  language: Language;
  store: { name: string; country: string; logo?: StoreLogo | undefined };
  madeAt: Date;
}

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

export async function documentPdf(input: DocumentPdfInput): Promise<Buffer> {
  const { document, language } = input;
  const rightToLeft = language === 'ar';
  const kind = KIND_INFO[document.kind];
  const title = document.number ? `${kind.label[language]} ${document.number}` : kind.label[language];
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
  page.text(input.store.name, x, y + 16, { size: 12, bold: true, width: inner / 2 - x });
  page.text(countryText(input.store.country, language), x, y + 31, { size: 9, color: SOFT, width: inner / 2 - x });
  page.text(kind.label[language], inner / 2, y + 16, { size: 20, bold: true, width: inner / 2, align: 'end' });
  const status =
    document.status === 'draft'
      ? words.draft[language]
      : document.status === 'cancelled'
        ? words.cancelled[language]
        : '';
  page.text([document.number ?? '', status].filter(Boolean).join(' · '), inner / 2, y + 33, {
    size: 10,
    color: SOFT,
    width: inner / 2,
    align: 'end',
  });
  y += 70;

  // Who it is for, and its dates.
  const party = document.party;
  const partyLines = [
    typed(party.name),
    typed(party.email),
    typed(party.phone),
    [typed(party.city), countryText(party.country, language)].filter(Boolean).join(language === 'ar' ? '، ' : ', '),
    party.taxNumber ? `${words.taxNumber[language]}: ${party.taxNumber}` : '',
  ].filter(Boolean);
  page.text(kind.side === 'sales' ? words.to[language] : words.from[language], 0, y, { size: 9, color: SOFT });
  partyLines.forEach((line, i) => {
    page.text(line, 0, y + 15 + i * 13, { size: i === 0 ? 11 : 9.5, bold: i === 0, width: inner / 2 - 10 });
  });
  const facts: [string, string][] = [
    [words.date[language], dayText(document.date, language)],
    ...(kind.credit ? [] : [[words.due[language], dayText(document.dueDate, language)] as [string, string]]),
    ...(document.reference ? [[words.reference[language], typed(document.reference)] as [string, string]] : []),
    ...(document.credits?.number ? [[words.against[language], document.credits.number] as [string, string]] : []),
  ];
  facts.forEach(([label, value], i) => {
    const at = y + 15 + i * 14;
    page.text(label, inner / 2, at, { size: 9.5, color: SOFT, width: inner / 4 });
    page.text(value, (inner * 3) / 4, at, { size: 9.5, width: inner / 4, align: 'end' });
  });
  y += 15 + Math.max(partyLines.length * 13, facts.length * 14) + 22;

  // The lines. Columns from the start side: description, quantity, price, tax, amount.
  const amountWidth = 90;
  const taxWidth = 50;
  const priceWidth = 85;
  const quantityWidth = 45;
  const descriptionWidth = inner - amountWidth - taxWidth - priceWidth - quantityWidth;
  const columns = {
    description: 0,
    quantity: descriptionWidth,
    price: descriptionWidth + quantityWidth,
    tax: descriptionWidth + quantityWidth + priceWidth,
    amount: inner - amountWidth,
  };
  const heading = (top: number) => {
    page.text(words.description[language], columns.description, top, { size: 9, bold: true, color: SOFT });
    page.text(words.quantity[language], columns.quantity, top, {
      size: 9,
      bold: true,
      color: SOFT,
      width: quantityWidth,
      align: 'end',
    });
    page.text(words.price[language], columns.price, top, {
      size: 9,
      bold: true,
      color: SOFT,
      width: priceWidth,
      align: 'end',
    });
    page.text(words.tax[language], columns.tax, top, {
      size: 9,
      bold: true,
      color: SOFT,
      width: taxWidth,
      align: 'end',
    });
    page.text(words.amount[language], columns.amount, top, {
      size: 9,
      bold: true,
      color: SOFT,
      width: amountWidth,
      align: 'end',
    });
    page.rule(0, inner, top + 7, LINE_STRONG);
    return top + 7 + ROW;
  };
  y = heading(y);
  for (const line of document.lines) {
    if (y > page.height - BOTTOM - ROW) {
      doc.addPage({ size: PORTRAIT, margin: 0 });
      y = heading(MARGIN);
    }
    page.text(typed(line.description), columns.description, y, { size: 9.5, width: descriptionWidth - 10 });
    page.text(line.quantity, columns.quantity, y, { size: 9.5, width: quantityWidth, align: 'end' });
    page.text(money(line.unitPrice), columns.price, y, { size: 9.5, width: priceWidth, align: 'end' });
    page.text(line.tax?.rateText ?? '–', columns.tax, y, { size: 9.5, width: taxWidth, align: 'end' });
    page.text(money(line.net), columns.amount, y, { size: 9.5, width: amountWidth, align: 'end' });
    page.rule(0, inner, y + 7, LINE);
    y += ROW;
  }

  // The totals, under the amounts.
  const totals: [string, string, boolean][] = [
    [words.subtotal[language], money(document.subtotal), false],
    ...document.taxes.map(
      (each) => [`${each.name} ${each.rateText}`, money(each.amount), false] as [string, string, boolean],
    ),
    [words.total[language], money(document.total), true],
    ...(document.status === 'posted' && document.settled > 0
      ? [
          [words.settled[language], money(document.settled), false] as [string, string, boolean],
          [words.owed[language], money(document.open), true] as [string, string, boolean],
        ]
      : []),
  ];
  const labelAt = inner / 2;
  if (y + totals.length * ROW + 10 > page.height - BOTTOM) {
    doc.addPage({ size: PORTRAIT, margin: 0 });
    y = MARGIN;
  }
  y += 8;
  for (const [label, value, strong] of totals) {
    page.text(label, labelAt, y, {
      size: strong ? 11 : 9.5,
      bold: strong,
      color: strong ? INK : SOFT,
      width: inner / 4,
    });
    page.text(value, inner - amountWidth - 40, y, {
      size: strong ? 11 : 9.5,
      bold: strong,
      width: amountWidth + 40,
      align: 'end',
    });
    y += ROW;
  }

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
