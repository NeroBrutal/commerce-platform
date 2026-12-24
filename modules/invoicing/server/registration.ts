import { audit, conflict, Database, invalid, stores, type Staff, type StoreTx, type Translated } from '@commerce/core';
import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { accounts, taxLockOf } from '../../accounting/public.js';
import {
  cleanTaxNumber,
  EMIRATES,
  INDIAN_STATES,
  isEmirate,
  isIndianState,
  placeName,
  schemeOf,
  SCHEMES,
  taxNumberProblem,
  type Scheme,
} from '../common/places.js';
import { taxOf } from './parties.service.js';
import { PERIODS, taxes, taxRegistrations, type TaxKind, type TaxPart, type TaxUse } from './tables.js';

export type Registration = typeof taxRegistrations.$inferSelect;

/** The store's tax registration, or null when it has none. */
export async function registrationOf(tx: StoreTx): Promise<Registration | null> {
  const [found] = await tx.select().from(taxRegistrations).where(eq(taxRegistrations.storeId, tx.storeId));
  return found ?? null;
}

/** Registered on `date`: a tax invoice is due, and every line needs a rate. */
export const registeredOn = (registration: Registration | null, date: string) =>
  !!registration && date >= registration.startsOn;

const day = z.iso.date({ error: 'Choose a date' });

export const registrationInput = z.object({
  taxNumber: z.string().trim().min(1, 'Enter the tax number').max(40),
  legalName: z.string().trim().min(1, 'Enter the name on the registration').max(200),
  address: z.string().trim().min(1, 'Enter the address').max(500),
  /** The emirate (UAE) or the state's GST code (India). */
  place: z.string().trim().max(40).nullable().default(null),
  period: z.enum(PERIODS),
  startsOn: day.refine((value) => value.endsWith('-01'), 'Choose the first day of a month'),
});

const text = z.object({ en: z.string(), ar: z.string() });
export const registrationView = z.object({
  /** The return the store's country files, or null when the platform does not build one for it yet. */
  scheme: z.enum(SCHEMES).nullable(),
  country: z.string(),
  registered: z
    .object({
      taxNumber: z.string(),
      legalName: z.string(),
      address: z.string(),
      place: z.string().nullable(),
      placeName: text,
      period: z.enum(PERIODS),
      startsOn: z.string(),
    })
    .nullable(),
  /** Returns have been filed through this day: the period and first day cannot change any more. */
  filedThrough: z.string().nullable(),
  /** The places the store can be established in: the emirates, or India's states. */
  places: z.array(z.object({ code: z.string(), name: text })),
});

export const usualInput = z.object({
  /** India: the GST rates the store charges, in percent, such as [5, 18]. */
  gst: z.array(z.number().positive().max(100)).max(8).default([]),
});

@Injectable()
export class TaxRegistrationService {
  constructor(@Inject(Database) private readonly db: Database) {}

  read(storeId: string) {
    return this.db.inStore(storeId, (tx) => this.view(tx));
  }

  /** Saves the registration. Once a return is filed, the scheme of periods stays as it is. */
  save(by: Staff, input: z.output<typeof registrationInput>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const store = await storeOf(tx);
      const scheme = schemeOf(store.country);
      if (!scheme) {
        throw conflict('TAX_COUNTRY', 'Tax returns are built for the UAE, Saudi Arabia and India so far.');
      }
      const wrong: Record<string, string> = {};
      const taxNumber = cleanTaxNumber(input.taxNumber);
      const problem = taxNumberProblem(store.country, taxNumber);
      if (problem) wrong['taxNumber'] = problem;
      let place = input.place;
      if (scheme === 'ae_vat' && !(place && isEmirate(place))) wrong['place'] = 'Choose the emirate';
      if (scheme === 'in_gst') {
        if (!(place && isIndianState(place))) wrong['place'] = 'Choose the state';
        else if (!problem && taxNumber.slice(0, 2) !== place) wrong['place'] = 'The GSTIN is from another state';
      }
      if (scheme === 'sa_vat') place = null;
      if (Object.keys(wrong).length > 0) throw invalid(wrong);
      const current = await registrationOf(tx);
      const filedThrough = await taxLockOf(tx);
      if (current && filedThrough && (current.period !== input.period || current.startsOn !== input.startsOn)) {
        throw invalid({
          period: `Returns are filed through ${filedThrough}, so the periods stay as they are. Undo the filings first`,
        });
      }
      const values = {
        scheme,
        taxNumber,
        legalName: input.legalName,
        address: input.address,
        place,
        period: input.period,
        startsOn: input.startsOn,
        updatedAt: new Date(),
      };
      await tx
        .insert(taxRegistrations)
        .values({ storeId: tx.storeId, ...values })
        .onConflictDoUpdate({ target: taxRegistrations.storeId, set: values });
      await audit(tx, by, {
        storeId: by.storeId,
        action: current ? 'tax.registration.changed' : 'tax.registration.added',
        subject: taxNumber,
      });
      return this.view(tx);
    });
  }

  /**
   * Adds the rates a store of its country usually needs, skipping any it has by name: VAT at the standard rate, zero-
   * rated, exempt, out of scope and reverse charge. India's GST rates are the ones the store names, each as CGST and
   * SGST halves within the state and IGST to another state.
   */
  usual(by: Staff, input: z.output<typeof usualInput>) {
    return this.db.inStore(by.storeId, async (tx) => {
      const registration = await registrationOf(tx);
      if (!registration) throw conflict('TAX_NOT_REGISTERED', 'Save the tax registration first.');
      const roles = new Map(
        (await tx.select({ id: accounts.id, role: accounts.role }).from(accounts)).map((row) => [row.role, row.id]),
      );
      const account = (role: string) => {
        const id = roles.get(role);
        if (!id) {
          throw conflict('ACCOUNT_MISSING', `The chart of accounts has no ${role.replace('_', ' ')} account.`);
        }
        return id;
      };
      const part = (name: string, rate: number, out: string, into: string): TaxPart => ({
        name,
        rate,
        salesAccountId: account(out),
        purchasesAccountId: account(into),
      });
      type Usual = { name: Translated; applies: TaxUse; kind: TaxKind; parts: TaxPart[]; interState: TaxPart[] | null };
      const plain = (name: Translated, kind: TaxKind): Usual => ({
        name,
        applies: 'both',
        kind,
        parts: [],
        interState: null,
      });
      const wanted: Usual[] = [];
      if (registration.scheme === 'in_gst') {
        if (input.gst.length === 0) throw invalid({ gst: 'Enter the GST rates the store charges' });
        for (const percent of input.gst) {
          const rate = Math.round(percent * 100);
          if (rate % 2 !== 0) throw invalid({ gst: `${percent}% does not split into two equal halves` });
          const label = `${percent}%`;
          const within = [part('CGST', rate / 2, 'cgst_out', 'cgst_in'), part('SGST', rate / 2, 'sgst_out', 'sgst_in')];
          const across = [part('IGST', rate, 'igst_out', 'igst_in')];
          wanted.push(
            {
              name: { en: `GST ${label}`, ar: `ضريبة السلع والخدمات ${label}` },
              applies: 'both',
              kind: 'standard',
              parts: within,
              interState: across,
            },
            {
              name: { en: `Reverse charge GST ${label}`, ar: `احتساب عكسي لضريبة السلع والخدمات ${label}` },
              applies: 'purchases',
              kind: 'reverse_charge',
              parts: within,
              interState: across,
            },
          );
        }
        wanted.push(
          plain({ en: 'GST 0%', ar: 'ضريبة السلع والخدمات 0%' }, 'zero'),
          plain({ en: 'Exempt', ar: 'معفى' }, 'exempt'),
          plain({ en: 'Non-GST', ar: 'خارج ضريبة السلع والخدمات' }, 'out_of_scope'),
        );
      } else {
        // The standard rates: 5% in the UAE (FTA), 15% in Saudi Arabia (ZATCA).
        const rate = registration.scheme === 'ae_vat' ? 500 : 1500;
        const label = `${rate / 100}%`;
        wanted.push(
          {
            name: { en: `VAT ${label}`, ar: `ضريبة القيمة المضافة ${label}` },
            applies: 'both',
            kind: 'standard',
            parts: [part('VAT', rate, 'vat_out', 'vat_in')],
            interState: null,
          },
          plain({ en: 'Zero-rated', ar: 'خاضع لنسبة الصفر' }, 'zero'),
          plain({ en: 'Exempt', ar: 'معفى' }, 'exempt'),
          plain({ en: 'Out of scope', ar: 'خارج نطاق الضريبة' }, 'out_of_scope'),
          {
            name: { en: `Reverse charge ${label}`, ar: `احتساب عكسي ${label}` },
            applies: 'purchases',
            kind: 'reverse_charge',
            parts: [part('VAT', rate, 'vat_out', 'vat_in')],
            interState: null,
          },
        );
      }
      const have = new Set((await tx.select({ name: taxes.name }).from(taxes)).map((row) => row.name['en']));
      const added = [];
      for (const each of wanted.filter((rate) => !have.has(rate.name['en']))) {
        const [made] = await tx
          .insert(taxes)
          .values({
            storeId: tx.storeId,
            name: each.name,
            applies: each.applies,
            kind: each.kind,
            parts: each.parts,
            interState: each.interState,
          })
          .returning();
        added.push(taxOf(made!));
      }
      if (added.length > 0) {
        await audit(tx, by, {
          storeId: by.storeId,
          action: 'tax.usual.added',
          subject: `${added.length} tax rates`,
          details: { rates: added.map((rate) => rate.name['en']) },
        });
      }
      return added;
    });
  }

  private async view(tx: StoreTx) {
    const store = await storeOf(tx);
    const scheme = schemeOf(store.country);
    const current = await registrationOf(tx);
    const registered = current && current.scheme === scheme ? current : null;
    return {
      scheme,
      country: store.country,
      registered: registered && {
        taxNumber: registered.taxNumber,
        legalName: registered.legalName,
        address: registered.address,
        place: registered.place,
        placeName: {
          en: placeName(scheme, registered.place, 'en'),
          ar: placeName(scheme, registered.place, 'ar'),
        },
        period: registered.period,
        startsOn: registered.startsOn,
      },
      filedThrough: await taxLockOf(tx),
      places: placesOf(scheme),
    };
  }
}

/** The places a store of a scheme can be in, with their names in both languages. */
export const placesOf = (scheme: Scheme | null) =>
  scheme === 'ae_vat'
    ? EMIRATES.map((each) => ({ code: each.code, name: each.name }))
    : scheme === 'in_gst'
      ? INDIAN_STATES.map((each) => ({ code: each.code, name: { en: each.name, ar: each.name } }))
      : [];

async function storeOf(tx: StoreTx) {
  const [store] = await tx
    .select({ name: stores.name, country: stores.country })
    .from(stores)
    .where(eq(stores.id, tx.storeId));
  return store!;
}
