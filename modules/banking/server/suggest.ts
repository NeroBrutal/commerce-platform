import type { Kind, Side } from '../../invoicing/public.js';
import type { Direction } from './tables.js';

/**
 * What a statement line could be matched to, best first. Only suggestions: a person confirms each match. A suggestion
 * is `sure` when it is the only good one and the amount is exact, so it can be confirmed with the others that are.
 */

/** What a statement line is matched to. Amounts are in the currency's smallest unit. */
export type MatchItem =
  /** A line already in the books on the bank's account, such as a payment recorded by hand. */
  | { kind: 'ledger'; lineId: string }
  /** A payment of a posted invoice or bill (or a refund of a credit), recorded by the match. */
  | { kind: 'document'; documentId: string; amount: number }
  /** Money paid in advance by a customer (money in) or to a supplier (money out). */
  | { kind: 'advance'; side: Side; partyId: string; amount: number }
  /** Posted to another account: bank fees, rent, a transfer. Above zero is money in. */
  | { kind: 'account'; accountId: string; amount: number; memo: string };

export interface LineToMatch {
  date: string;
  description: string;
  reference: string;
  amount: number;
}

export interface LedgerCandidate {
  id: string;
  entryId: string;
  number: string | null;
  date: string;
  memo: string;
  /** Debit less credit on the bank's account: above zero is money in. */
  amount: number;
}

export interface DocumentCandidate {
  id: string;
  kind: Kind;
  number: string;
  /** The supplier's own number of a bill, or the customer's order number. */
  reference: string;
  party: { id: string; name: string };
  date: string;
  open: number;
}

export interface RuleCandidate {
  id: string;
  contains: string;
  direction: Direction;
  account: { id: string; code: string; name: Record<string, string> };
  memo: string;
}

export type Suggestion =
  | { kind: 'ledger'; sure: boolean; items: MatchItem[]; ledger: Omit<LedgerCandidate, 'id'> & { id: string } }
  | {
      kind: 'documents';
      sure: boolean;
      items: MatchItem[];
      documents: (Omit<DocumentCandidate, 'reference' | 'date'> & { paid: number })[];
    }
  | { kind: 'rule'; sure: boolean; items: MatchItem[]; rule: RuleCandidate };

/** Money in pays invoices and comes back on supplier credits; money out pays bills and refunds credit notes. */
export const MONEY_IN: readonly Kind[] = ['invoice', 'supplier_credit'];
export const moneyIn = (kind: Kind) => MONEY_IN.includes(kind);

const DAY = 86_400_000;
const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY;
/** Letters and digits only, in capitals: INV/2026/0001, INV-2026-0001 and inv 2026 0001 are the same. */
const bare = (text: string) => text.toUpperCase().replace(/[^0-9A-Z\u0600-\u06ff]/g, '');

/** Whether the line's words name this document: its number, or its own reference when that is long enough. */
function names(text: string, document: DocumentCandidate) {
  if (text.includes(bare(document.number))) return true;
  const reference = bare(document.reference);
  return reference.length >= 4 && text.includes(reference);
}

/** Whether the line's words name this customer or supplier: most of the words of their name. */
function namesParty(words: string, name: string) {
  const parts = name
    .toLowerCase()
    .split(/[^0-9a-z\u0600-\u06ff]+/)
    .filter((part) => part.length >= 3 && !['llc', 'ltd', 'the', 'and', 'trading', 'fze', 'est'].includes(part));
  if (parts.length === 0) return false;
  const found = parts.filter((part) => words.includes(part)).length;
  return found >= Math.ceil(parts.length / 2);
}

export function suggest(
  line: LineToMatch,
  ledger: LedgerCandidate[],
  documents: DocumentCandidate[],
  rules: RuleCandidate[],
): Suggestion[] {
  const scored: { score: number; suggestion: Suggestion }[] = [];
  const text = bare(`${line.description} ${line.reference}`);
  const words = `${line.description} ${line.reference}`.toLowerCase();
  const size = Math.abs(line.amount);

  // The same money already in the books, a few days apart at most.
  const sameMoney = ledger.filter((each) => each.amount === line.amount && daysApart(each.date, line.date) <= 14);
  for (const each of sameMoney) {
    const days = daysApart(each.date, line.date);
    scored.push({
      score: 90 - days * 3,
      suggestion: {
        kind: 'ledger',
        sure: days <= 3 && sameMoney.length === 1,
        items: [{ kind: 'ledger', lineId: each.id }],
        ledger: each,
      },
    });
  }

  // Invoices and bills the money could pay.
  const fitting = documents.filter((each) => moneyIn(each.kind) === line.amount > 0 && each.open > 0);
  for (const each of fitting) {
    const named = names(text, each);
    const exact = each.open === size;
    if (!exact && !(named && each.open > size)) continue;
    const party = namesParty(words, each.party.name);
    scored.push({
      score: (exact ? 60 : 45) + (named ? 30 : 0) + (party ? 10 : 0),
      suggestion: {
        kind: 'documents',
        sure: exact && named,
        items: [{ kind: 'document', documentId: each.id, amount: size }],
        documents: [
          { id: each.id, kind: each.kind, number: each.number, party: each.party, open: each.open, paid: size },
        ],
      },
    });
  }

  // One payment for several invoices of the same customer (or bills of a supplier): the ones it names, or all they
  // still owe when that adds up.
  const byParty = new Map<string, DocumentCandidate[]>();
  for (const each of fitting) byParty.set(each.party.id, [...(byParty.get(each.party.id) ?? []), each]);
  for (const owed of byParty.values()) {
    const named = owed.filter((each) => names(text, each));
    const groups = [
      { documents: named, sure: true },
      { documents: namesParty(words, owed[0]!.party.name) ? owed : [], sure: false },
    ];
    for (const group of groups) {
      if (group.documents.length < 2 || group.documents.length > 20) continue;
      if (group.documents.reduce((sum, each) => sum + each.open, 0) !== size) continue;
      scored.push({
        score: group.sure ? 95 : 70,
        suggestion: {
          kind: 'documents',
          sure: group.sure,
          items: group.documents.map((each) => ({ kind: 'document' as const, documentId: each.id, amount: each.open })),
          documents: group.documents.map((each) => ({
            id: each.id,
            kind: each.kind,
            number: each.number,
            party: each.party,
            open: each.open,
            paid: each.open,
          })),
        },
      });
      break;
    }
  }

  // The store's own rules: the first that fits.
  const rule = rules.find(
    (each) =>
      words.includes(each.contains.toLowerCase()) &&
      (each.direction === 'both' || (each.direction === 'in') === line.amount > 0),
  );
  if (rule) {
    scored.push({
      score: 50,
      suggestion: {
        kind: 'rule',
        sure: true,
        items: [{ kind: 'account', accountId: rule.account.id, amount: line.amount, memo: rule.memo }],
        rule,
      },
    });
  }

  scored.sort((a, b) => b.score - a.score);
  const best = scored.slice(0, 3).map((each) => each.suggestion);
  // Sure only when no other suggestion is as sure.
  const sure = best.filter((each) => each.sure).length;
  return best.map((each, i) => ({ ...each, sure: each.sure && i === 0 && sure === 1 }));
}
