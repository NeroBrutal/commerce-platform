import { placeName, type Scheme, type TaxKind } from '../../invoicing/public.js';

/**
 * The boxes of a tax return, worked out from the posted invoices, bills and credits of its period. Pure: the service
 * reads the documents into `Fact`s, and this lays them out as the country's form lays them out. The layouts follow the
 * authorities' own forms (sources in docs/tax.md):
 * - UAE, the FTA's VAT 201: boxes 1a to 14.
 * - Saudi Arabia, ZATCA's VAT return: fields 1 to 12, the total VAT due and the corrections.
 * - India, GSTR-3B: tables 3.1, 3.1.1, 3.2, 4 and 5. Table 6.1 (paying, and setting credit off between taxes) is
 *   worked out on the GST portal itself.
 */

type Text = { en: string; ar: string };

/** One invoice or bill line, as it counts for tax. */
export interface Fact {
  documentId: string;
  side: 'sales' | 'purchases';
  /** 1, or -1 for a credit, and turned over again for a cancellation in the period. */
  sign: 1 | -1;
  kind: TaxKind | null;
  net: number;
  /** The tax by part; reverse charge has the account it is owed on as well. */
  parts: { name: string; role: string | null; amount: number; due: boolean }[];
  /** Where the customer or supplier is: their country, and in India the state the supply is made in. */
  country: string | null;
  place: string | null;
  /** The customer or supplier has a tax number of their own. */
  registered: boolean;
}

export interface Adjustment {
  id: string;
  box: string;
  column: string;
  amount: number;
  note: string;
}

export interface Column {
  id: string;
  label: Text;
}

export interface Row {
  box: string;
  label: Text;
  /** A cell for each column it has; null where the form has none. */
  values: Record<string, number | null>;
  /**
   * Where its numbers come from: the documents, the authority (it fills them in; copied in as adjustments), the
   * accountant's adjustments alone, or other boxes.
   */
  source: 'documents' | 'authority' | 'total' | 'adjustments';
  /** The columns an accountant may adjust. */
  adjustable: string[];
  note?: Text;
}

export interface Section {
  id: string;
  title: Text;
  columns: Column[];
  rows: Row[];
}

export interface Built {
  sections: Section[];
  /** What is due to the authority (above nothing) or to be refunded or carried forward (below nothing). */
  net: number;
  /** Every box with the documents behind it. */
  sources: Map<string, Set<string>>;
  /** Lines the return could not place: no tax rate, or a tax part of no known kind. */
  unplaced: number;
}

export interface Settings {
  scheme: Scheme;
  /** The emirate (UAE) or the state's GST code (India) the store is established in. */
  place: string | null;
}

/** The standard rate in Saudi Arabia, which the form uses for the VAT on an adjustment (ZATCA). */
const SAUDI_RATE = 1500;

const t = (en: string, ar: string): Text => ({ en, ar });

/** Rows and sections being filled in. */
class Sheet {
  readonly sections: Section[] = [];
  readonly sources = new Map<string, Set<string>>();
  private readonly rows = new Map<string, Row>();
  unplaced = 0;

  section(id: string, title: Text, columns: Column[]) {
    this.sections.push({ id, title, columns, rows: [] });
    return this;
  }

  /** A row in the last section, with cells for `cells` (every column when left out). */
  row(
    box: string,
    label: Text,
    source: Row['source'],
    options: { cells?: string[]; adjustable?: string[]; note?: Text } = {},
  ) {
    const section = this.sections.at(-1)!;
    const cells = options.cells ?? section.columns.map((column) => column.id);
    const row: Row = {
      box,
      label,
      values: Object.fromEntries(section.columns.map((column) => [column.id, cells.includes(column.id) ? 0 : null])),
      source,
      adjustable:
        // What the authority fills in is copied in as an adjustment, so the net matches what it charges.
        options.adjustable ?? (source === 'total' ? [] : cells),
      ...(options.note ? { note: options.note } : {}),
    };
    section.rows.push(row);
    this.rows.set(box, row);
    return this;
  }

  has(box: string) {
    return this.rows.has(box);
  }

  add(box: string, column: string, amount: number, documentId?: string) {
    const row = this.rows.get(box);
    if (!row || row.values[column] === null || row.values[column] === undefined) return;
    row.values[column] = row.values[column]! + amount;
    if (documentId) {
      const set = this.sources.get(box) ?? new Set<string>();
      set.add(documentId);
      this.sources.set(box, set);
    }
  }

  set(box: string, column: string, amount: number) {
    const row = this.rows.get(box);
    if (row && row.values[column] !== null) row.values[column] = amount;
  }

  get(box: string, column: string) {
    return this.rows.get(box)?.values[column] ?? 0;
  }

  /** The sum of a column over boxes. */
  sum(boxes: string[], column: string) {
    return boxes.reduce((total, box) => total + this.get(box, column), 0);
  }

  /** Puts the accountant's adjustments in, where the form takes them. */
  adjust(adjustments: Adjustment[]) {
    for (const each of adjustments) {
      const row = this.rows.get(each.box);
      if (row?.adjustable.includes(each.column)) this.add(each.box, each.column, each.amount);
    }
  }
}

const taxOf = (fact: Fact) => fact.parts.reduce((sum, part) => sum + part.amount, 0);

/** Lays the facts out as the scheme's return, with the adjustments in. */
export function buildReturn(settings: Settings, facts: Fact[], adjustments: Adjustment[] = []): Built {
  switch (settings.scheme) {
    case 'ae_vat':
      return uae(settings, facts, adjustments);
    case 'sa_vat':
      return saudi(facts, adjustments);
    case 'in_gst':
      return india(settings, facts, adjustments);
  }
}

/** Whether an adjustment can go in this box and column of the scheme's return. */
/** The number a box has on the form, or nothing for a total the form leaves unnumbered (Saudi due and net, India's payable). */
export function boxNumber(box: string) {
  return /^\d/.test(box) ? box.split(':')[0]! : '';
}

export function adjustable(scheme: Scheme, box: string, column: string) {
  const built = buildReturn({ scheme, place: scheme === 'sa_vat' ? null : '' }, []);
  return built.sections.some((section) =>
    section.rows.some((row) => row.box === box && row.adjustable.includes(column)),
  );
}

// UAE: VAT 201 ---------------------------------------------------------------------------------------------------------

const EMIRATE_BOXES: [string, string, Text][] = [
  ['1a', 'abu_dhabi', t('Standard rated supplies in Abu Dhabi', 'التوريدات الخاضعة للنسبة الأساسية في أبوظبي')],
  ['1b', 'dubai', t('Standard rated supplies in Dubai', 'التوريدات الخاضعة للنسبة الأساسية في دبي')],
  ['1c', 'sharjah', t('Standard rated supplies in Sharjah', 'التوريدات الخاضعة للنسبة الأساسية في الشارقة')],
  ['1d', 'ajman', t('Standard rated supplies in Ajman', 'التوريدات الخاضعة للنسبة الأساسية في عجمان')],
  [
    '1e',
    'umm_al_quwain',
    t('Standard rated supplies in Umm Al Quwain', 'التوريدات الخاضعة للنسبة الأساسية في أم القيوين'),
  ],
  [
    '1f',
    'ras_al_khaimah',
    t('Standard rated supplies in Ras Al Khaimah', 'التوريدات الخاضعة للنسبة الأساسية في رأس الخيمة'),
  ],
  ['1g', 'fujairah', t('Standard rated supplies in Fujairah', 'التوريدات الخاضعة للنسبة الأساسية في الفجيرة')],
];

function uae(settings: Settings, facts: Fact[], adjustments: Adjustment[]): Built {
  const sheet = new Sheet();
  const fta = t(
    'Filled in by the FTA: copy its figures here as an adjustment',
    'تملؤه الهيئة الاتحادية للضرائب: انسخ أرقامها هنا تعديلاً',
  );
  sheet.section(
    'outputs',
    t('VAT on sales and all other outputs', 'ضريبة القيمة المضافة على المبيعات وجميع المخرجات الأخرى'),
    [
      { id: 'amount', label: t('Amount', 'المبلغ') },
      { id: 'vat', label: t('VAT amount', 'مبلغ الضريبة') },
      { id: 'adjustment', label: t('Adjustment', 'التعديل') },
    ],
  );
  for (const [box, , label] of EMIRATE_BOXES) sheet.row(box, label, 'documents');
  sheet
    .row(
      '2',
      t(
        'Tax refunds provided to tourists under the Tax Refunds for Tourists Scheme',
        'المبالغ المستردة للسياح وفق نظام رد الضريبة للسياح',
      ),
      'authority',
      { cells: ['amount', 'vat'], note: fta },
    )
    .row(
      '3',
      t('Supplies subject to the reverse charge provisions', 'التوريدات الخاضعة لآلية الاحتساب العكسي'),
      'documents',
      { cells: ['amount', 'vat'] },
    )
    .row('4', t('Zero rated supplies', 'التوريدات الخاضعة لنسبة الصفر'), 'documents', { cells: ['amount'] })
    .row('5', t('Exempt supplies', 'التوريدات المعفاة'), 'documents', { cells: ['amount'] })
    .row('6', t('Goods imported into the UAE', 'السلع المستوردة إلى الدولة'), 'authority', {
      cells: ['amount', 'vat'],
      note: t(
        'Filled in by the FTA from the import declarations: copy its figures here as an adjustment',
        'تملؤه الهيئة من بيانات الاستيراد الجمركية: انسخ أرقامها هنا تعديلاً',
      ),
    })
    .row(
      '7',
      t('Adjustments to goods imported into the UAE', 'تعديلات على السلع المستوردة إلى الدولة'),
      'adjustments',
      { cells: ['amount', 'vat'] },
    )
    .row('8', t('Totals', 'الإجمالي'), 'total');
  sheet.section(
    'inputs',
    t('VAT on expenses and all other inputs', 'ضريبة القيمة المضافة على المصروفات وجميع المدخلات الأخرى'),
    [
      { id: 'amount', label: t('Amount', 'المبلغ') },
      { id: 'vat', label: t('Recoverable VAT amount', 'مبلغ الضريبة القابل للاسترداد') },
      { id: 'adjustment', label: t('Adjustment', 'التعديل') },
    ],
  );
  sheet
    .row('9', t('Standard rated expenses', 'المصروفات الخاضعة للنسبة الأساسية'), 'documents')
    .row(
      '10',
      t('Supplies subject to the reverse charge provisions', 'التوريدات الخاضعة لآلية الاحتساب العكسي'),
      'documents',
      { cells: ['amount', 'vat'] },
    )
    .row('11', t('Totals', 'الإجمالي'), 'total');
  sheet.section('net', t('Net VAT due', 'صافي الضريبة المستحقة'), [{ id: 'vat', label: t('VAT', 'الضريبة') }]);
  sheet
    .row('12', t('Total value of due tax for the period', 'إجمالي قيمة الضريبة المستحقة عن الفترة'), 'total')
    .row(
      '13',
      t('Total value of recoverable tax for the period', 'إجمالي قيمة الضريبة القابلة للاسترداد عن الفترة'),
      'total',
    )
    .row('14', t('Payable tax for the period', 'الضريبة المستحقة الدفع عن الفترة'), 'total');

  // A store established in the UAE reports its sales in the emirate of its establishment (FTA, box 1).
  const salesBox = EMIRATE_BOXES.find(([, emirate]) => emirate === settings.place)?.[0] ?? '1a';
  for (const fact of facts) {
    const net = fact.sign * fact.net;
    const tax = fact.sign * taxOf(fact);
    const put = (box: string, withTax = true) => {
      sheet.add(box, 'amount', net, fact.documentId);
      if (withTax) sheet.add(box, 'vat', tax, fact.documentId);
    };
    if (fact.side === 'sales') {
      if (fact.kind === 'standard') put(salesBox);
      else if (fact.kind === 'zero') put('4', false);
      else if (fact.kind === 'exempt') put('5', false);
      else if (fact.kind !== 'out_of_scope') sheet.unplaced++;
    } else if (fact.kind === 'standard') put('9');
    else if (fact.kind === 'reverse_charge') {
      // Due on the outputs side, and recovered on the inputs side.
      put('3');
      put('10');
    } else if (fact.kind === null) sheet.unplaced++;
  }
  sheet.adjust(adjustments);
  const outputs = [...EMIRATE_BOXES.map(([box]) => box), '2', '3', '4', '5', '6', '7'];
  for (const column of ['amount', 'vat', 'adjustment']) {
    sheet.set('8', column, sheet.sum(outputs, column));
    sheet.set('11', column, sheet.sum(['9', '10'], column));
  }
  const due = sheet.get('8', 'vat') + sheet.get('8', 'adjustment');
  const recoverable = sheet.get('11', 'vat') + sheet.get('11', 'adjustment');
  sheet.set('12', 'vat', due);
  sheet.set('13', 'vat', recoverable);
  sheet.set('14', 'vat', due - recoverable);
  return { sections: sheet.sections, net: due - recoverable, sources: sheet.sources, unplaced: sheet.unplaced };
}

// Saudi Arabia: ZATCA's VAT return ----------------------------------------------------------------------------------

function saudi(facts: Fact[], adjustments: Adjustment[]): Built {
  const sheet = new Sheet();
  const columns = [
    { id: 'amount', label: t('Amount', 'المبلغ') },
    { id: 'adjustment', label: t('Adjustments', 'التعديلات') },
    { id: 'vat', label: t('VAT amount', 'مبلغ الضريبة') },
  ];
  const valueOnly = { adjustable: ['adjustment'] };
  sheet.section('sales', t('VAT on sales', 'ضريبة القيمة المضافة على المبيعات'), columns);
  sheet
    .row('1', t('Standard rated sales', 'المبيعات الخاضعة للنسبة الأساسية'), 'documents', valueOnly)
    .row(
      '2',
      t('Sales on which the government bears the VAT', 'المبيعات التي تتحمل الدولة ضريبتها'),
      'adjustments',
      valueOnly,
    )
    .row('3', t('Zero rated domestic sales', 'المبيعات المحلية الخاضعة لنسبة الصفر'), 'documents', valueOnly)
    .row('4', t('Exports', 'الصادرات'), 'documents', valueOnly)
    .row('5', t('Exempt sales', 'المبيعات المعفاة'), 'documents', valueOnly)
    .row('6', t('Total sales', 'إجمالي المبيعات'), 'total');
  sheet.section('purchases', t('VAT on purchases', 'ضريبة القيمة المضافة على المشتريات'), columns);
  sheet
    .row(
      '7',
      t('Standard rated domestic purchases', 'المشتريات المحلية الخاضعة للنسبة الأساسية'),
      'documents',
      valueOnly,
    )
    .row(
      '8',
      t('Imports subject to VAT paid on import', 'الاستيرادات الخاضعة للضريبة المدفوعة عند الاستيراد'),
      'adjustments',
      {
        ...valueOnly,
        note: t('From the customs declarations: add them as an adjustment', 'من البيانات الجمركية: أضفها تعديلاً'),
      },
    )
    .row(
      '9',
      t(
        'Imports subject to VAT accounted for through the reverse charge mechanism',
        'الاستيرادات الخاضعة للضريبة المحتسبة بآلية الاحتساب العكسي',
      ),
      'documents',
      {
        ...valueOnly,
        note: t('Its VAT counts as due and as deductible', 'تُحتسب ضريبتها مستحقةً وقابلةً للخصم'),
      },
    )
    .row('10', t('Zero rated purchases', 'المشتريات الخاضعة لنسبة الصفر'), 'documents', valueOnly)
    .row('11', t('Exempt purchases', 'المشتريات المعفاة'), 'documents', valueOnly)
    .row('12', t('Total purchases', 'إجمالي المشتريات'), 'total');
  sheet.section('total', t('Total VAT', 'إجمالي الضريبة'), [{ id: 'vat', label: t('VAT', 'الضريبة') }]);
  sheet
    .row('due', t('Total VAT due for the current period', 'إجمالي الضريبة المستحقة عن الفترة الحالية'), 'total')
    .row('corrections', t('Corrections from previous periods', 'تصحيحات من فترات سابقة'), 'adjustments', {
      adjustable: ['vat'],
      note: t(
        'Only within the limit ZATCA sets on the form; otherwise file a self-amendment',
        'ضمن الحد الذي تحدده الهيئة في النموذج فقط، وإلا فقدّم تعديلاً ذاتياً',
      ),
    })
    .row('net', t('Net VAT', 'صافي الضريبة'), 'total');

  for (const fact of facts) {
    const net = fact.sign * fact.net;
    const tax = fact.sign * taxOf(fact);
    const put = (box: string, withTax = true) => {
      sheet.add(box, 'amount', net, fact.documentId);
      if (withTax) sheet.add(box, 'vat', tax, fact.documentId);
    };
    const abroad = !!fact.country && fact.country !== 'SA';
    if (fact.side === 'sales') {
      if (fact.kind === 'standard') put('1');
      else if (fact.kind === 'zero') put(abroad ? '4' : '3', false);
      else if (fact.kind === 'exempt') put('5', false);
      else if (fact.kind !== 'out_of_scope') sheet.unplaced++;
    } else if (fact.kind === 'standard') put('7');
    else if (fact.kind === 'reverse_charge') put('9');
    else if (fact.kind === 'zero') put('10', false);
    else if (fact.kind === 'exempt') put('11', false);
    else if (fact.kind === null) sheet.unplaced++;
  }
  sheet.adjust(adjustments);
  // The form works out the VAT on an adjustment at the standard rate, on the fields that carry it.
  for (const box of ['1', '2', '7', '8', '9']) {
    sheet.add(box, 'vat', Math.round((sheet.get(box, 'adjustment') * SAUDI_RATE) / 10_000));
  }
  for (const column of ['amount', 'adjustment', 'vat']) {
    sheet.set('6', column, sheet.sum(['1', '2', '3', '4', '5'], column));
    sheet.set('12', column, sheet.sum(['7', '8', '9', '10', '11'], column));
  }
  // Reverse charge is due as well as deductible: the form adds field 9's VAT to what is due, before its adjustment.
  const reverseDue = sheet.get('9', 'vat') - Math.round((sheet.get('9', 'adjustment') * SAUDI_RATE) / 10_000);
  const due = sheet.get('6', 'vat') + reverseDue - sheet.get('12', 'vat');
  sheet.set('due', 'vat', due);
  const net = due + sheet.get('corrections', 'vat');
  sheet.set('net', 'vat', net);
  return { sections: sheet.sections, net, sources: sheet.sources, unplaced: sheet.unplaced };
}

// India: GSTR-3B -------------------------------------------------------------------------------------------------------

const HEADS = ['igst', 'cgst', 'sgst', 'cess'] as const;
type Head = (typeof HEADS)[number];

/** Which tax a part is: by its account's role, else by its name. */
export function headOf(part: { role: string | null; name: string }): Head | null {
  const role = part.role ?? '';
  for (const head of ['igst', 'cgst', 'sgst'] as const) if (role.startsWith(`${head}_`)) return head;
  const name = part.name.toUpperCase();
  if (name.includes('IGST')) return 'igst';
  if (name.includes('CGST')) return 'cgst';
  if (name.includes('SGST') || name.includes('UTGST')) return 'sgst';
  if (name.includes('CESS')) return 'cess';
  return null;
}

function india(settings: Settings, facts: Fact[], adjustments: Adjustment[]): Built {
  const sheet = new Sheet();
  const value = { id: 'value', label: t('Total taxable value', 'إجمالي القيمة الخاضعة للضريبة') };
  const heads = [
    { id: 'igst', label: t('Integrated tax', 'الضريبة المتكاملة') },
    { id: 'cgst', label: t('Central tax', 'الضريبة المركزية') },
    { id: 'sgst', label: t('State/UT tax', 'ضريبة الولاية') },
    { id: 'cess', label: t('Cess', 'الرسوم الإضافية') },
  ];
  sheet.section(
    '3.1',
    t(
      '3.1 Outward supplies and inward supplies liable to reverse charge',
      '3.1 التوريدات الخارجة والتوريدات الواردة الخاضعة للاحتساب العكسي',
    ),
    [value, ...heads],
  );
  sheet
    .row(
      '3.1(a)',
      t(
        'Outward taxable supplies (other than zero rated, nil rated and exempted)',
        'التوريدات الخارجة الخاضعة للضريبة (عدا نسبة الصفر والمعفاة)',
      ),
      'documents',
    )
    .row('3.1(b)', t('Outward taxable supplies (zero rated)', 'التوريدات الخارجة الخاضعة لنسبة الصفر'), 'documents')
    .row(
      '3.1(c)',
      t('Other outward supplies (nil rated, exempted)', 'توريدات خارجة أخرى (بنسبة صفر أو معفاة)'),
      'documents',
      { cells: ['value'] },
    )
    .row(
      '3.1(d)',
      t('Inward supplies (liable to reverse charge)', 'التوريدات الواردة (الخاضعة للاحتساب العكسي)'),
      'documents',
    )
    .row('3.1(e)', t('Non-GST outward supplies', 'توريدات خارجة خارج ضريبة السلع والخدمات'), 'documents', {
      cells: ['value'],
    });
  sheet.section('3.1.1', t('3.1.1 Supplies notified under section 9(5)', '3.1.1 التوريدات المحددة وفق المادة 9(5)'), [
    value,
    ...heads,
  ]);
  sheet
    .row(
      '3.1.1(i)',
      t(
        'Taxable supplies on which the electronic commerce operator pays tax under section 9(5)',
        'توريدات يدفع ضريبتها مشغّل التجارة الإلكترونية وفق المادة 9(5)',
      ),
      'adjustments',
    )
    .row(
      '3.1.1(ii)',
      t(
        'Taxable supplies made through an electronic commerce operator, on which it pays tax under section 9(5)',
        'توريدات عبر مشغّل التجارة الإلكترونية الذي يدفع ضريبتها وفق المادة 9(5)',
      ),
      'adjustments',
    );
  sheet.section(
    '3.2',
    t(
      '3.2 Inter-state supplies to unregistered persons, of those in 3.1(a)',
      '3.2 التوريدات بين الولايات لغير المسجلين، من ضمن 3.1(أ)',
    ),
    [value, heads[0]!],
  );
  const unregistered = new Map<string, number>();
  for (const fact of facts) {
    if (
      fact.side === 'sales' &&
      fact.kind === 'standard' &&
      !fact.registered &&
      fact.place &&
      fact.place !== settings.place
    ) {
      unregistered.set(fact.place, 0);
    }
  }
  for (const place of [...unregistered.keys()].sort()) {
    const name = placeName('in_gst', place, 'en');
    sheet.row(
      `3.2:${place}`,
      t(`Unregistered persons, ${name} (${place})`, `أشخاص غير مسجلين، ${name} (${place})`),
      'documents',
    );
  }
  sheet.section('4', t('4 Eligible ITC', '4 ضريبة المدخلات المؤهلة'), heads);
  sheet
    .row('4(A)(1)', t('ITC available: import of goods', 'المتاح: استيراد السلع'), 'adjustments', {
      note: t('From the bills of entry: add it as an adjustment', 'من بيانات الإدخال الجمركية: أضفها تعديلاً'),
    })
    .row('4(A)(2)', t('ITC available: import of services', 'المتاح: استيراد الخدمات'), 'documents')
    .row(
      '4(A)(3)',
      t(
        'ITC available: inward supplies liable to reverse charge (other than 1 & 2 above)',
        'المتاح: التوريدات الواردة الخاضعة للاحتساب العكسي (عدا 1 و2)',
      ),
      'documents',
    )
    .row(
      '4(A)(4)',
      t('ITC available: inward supplies from ISD', 'المتاح: التوريدات الواردة من موزع خدمات المدخلات'),
      'adjustments',
    )
    .row('4(A)(5)', t('ITC available: all other ITC', 'المتاح: كل ضريبة المدخلات الأخرى'), 'documents')
    .row(
      '4(B)(1)',
      t(
        'ITC reversed: as per rules 38, 42 and 43 of CGST Rules and section 17(5)',
        'المعكوس: وفق القواعد 38 و42 و43 والمادة 17(5)',
      ),
      'adjustments',
    )
    .row('4(B)(2)', t('ITC reversed: others', 'المعكوس: أخرى'), 'adjustments')
    .row('4(C)', t('Net ITC available (A) – (B)', 'صافي ضريبة المدخلات المتاحة (أ) – (ب)'), 'total')
    .row(
      '4(D)(1)',
      t(
        'ITC reclaimed which was reversed under Table 4(B)(2) in earlier tax period',
        'ضريبة مستعادة سبق عكسها في 4(ب)(2) في فترة سابقة',
      ),
      'adjustments',
    )
    .row(
      '4(D)(2)',
      t(
        'Ineligible ITC under section 16(4) and ITC restricted due to PoS provisions',
        'ضريبة غير مؤهلة وفق المادة 16(4) أو مقيدة بقواعد مكان التوريد',
      ),
      'adjustments',
    );
  sheet.section(
    '5',
    t(
      '5 Values of exempt, nil-rated and non-GST inward supplies',
      '5 قيم التوريدات الواردة المعفاة وبنسبة الصفر وخارج الضريبة',
    ),
    [
      { id: 'inter', label: t('Inter-state supplies', 'بين الولايات') },
      { id: 'intra', label: t('Intra-state supplies', 'داخل الولاية') },
    ],
  );
  sheet
    .row(
      '5(1)',
      t(
        'From a supplier under composition scheme, exempt and nil rated supply',
        'من مورد بنظام التسوية، والتوريدات المعفاة وبنسبة الصفر',
      ),
      'documents',
    )
    .row('5(2)', t('Non-GST supply', 'توريدات خارج ضريبة السلع والخدمات'), 'documents');
  sheet.section(
    'payable',
    t('Tax payable, before credit is set off on the GST portal', 'الضريبة المستحقة قبل مقاصة الرصيد على بوابة الضريبة'),
    heads,
  );
  sheet
    .row(
      'out',
      t(
        'Tax on outward and reverse charge supplies, 3.1 and 3.1.1(i)',
        'ضريبة التوريدات الخارجة والاحتساب العكسي، 3.1 و3.1.1(1)',
      ),
      'total',
    )
    .row('itc', t('Net ITC available, 4(C)', 'صافي ضريبة المدخلات المتاحة، 4(ج)'), 'total')
    .row('net', t('Payable before set-off', 'المستحق قبل المقاصة'), 'total');

  for (const fact of facts) {
    const net = fact.sign * fact.net;
    const put = (box: string, withTax = true) => {
      sheet.add(box, 'value', net, fact.documentId);
      if (!withTax) return;
      for (const part of fact.parts) {
        const head = headOf(part);
        if (head) sheet.add(box, head, fact.sign * part.amount, fact.documentId);
        else sheet.unplaced++;
      }
    };
    const domestic = !fact.country || fact.country === 'IN';
    if (fact.side === 'sales') {
      if (fact.kind === 'standard') {
        put('3.1(a)');
        if (sheet.has(`3.2:${fact.place}`) && !fact.registered && fact.place !== settings.place) {
          sheet.add(`3.2:${fact.place}`, 'value', net, fact.documentId);
          sheet.add(
            `3.2:${fact.place}`,
            'igst',
            fact.sign *
              fact.parts.filter((part) => headOf(part) === 'igst').reduce((sum, part) => sum + part.amount, 0),
          );
        }
      } else if (fact.kind === 'zero') put(domestic ? '3.1(c)' : '3.1(b)', !domestic);
      else if (fact.kind === 'exempt') put('3.1(c)', false);
      else if (fact.kind === 'out_of_scope') put('3.1(e)', false);
      else sheet.unplaced++;
      continue;
    }
    if (fact.kind === 'reverse_charge') {
      // Owed in 3.1(d), and taken as credit in 4(A)(2) or (3).
      put('3.1(d)');
      const box = domestic ? '4(A)(3)' : '4(A)(2)';
      for (const part of fact.parts) {
        const head = headOf(part);
        if (head) sheet.add(box, head, fact.sign * part.amount, fact.documentId);
      }
    } else if (fact.kind === 'standard') {
      for (const part of fact.parts) {
        const head = headOf(part);
        if (head) sheet.add('4(A)(5)', head, fact.sign * part.amount, fact.documentId);
        else sheet.unplaced++;
      }
    } else if (fact.kind === 'zero' || fact.kind === 'exempt' || fact.kind === 'out_of_scope') {
      const within = domestic && fact.place === settings.place;
      sheet.add(fact.kind === 'out_of_scope' ? '5(2)' : '5(1)', within ? 'intra' : 'inter', net, fact.documentId);
    } else sheet.unplaced++;
  }
  sheet.adjust(adjustments);
  let net = 0;
  for (const head of HEADS) {
    const available = sheet.sum(['4(A)(1)', '4(A)(2)', '4(A)(3)', '4(A)(4)', '4(A)(5)'], head);
    const reversed = sheet.sum(['4(B)(1)', '4(B)(2)'], head);
    sheet.set('4(C)', head, available - reversed);
    // 3.1.1(ii) is paid by the electronic commerce operator, not the store.
    const owed = sheet.sum(['3.1(a)', '3.1(b)', '3.1(d)', '3.1.1(i)'], head);
    sheet.set('out', head, owed);
    sheet.set('itc', head, available - reversed);
    sheet.set('net', head, owed - (available - reversed));
    net += owed - (available - reversed);
  }
  return { sections: sheet.sections, net, sources: sheet.sources, unplaced: sheet.unplaced };
}
