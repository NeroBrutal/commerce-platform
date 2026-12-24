# Tax

Tax (6.4) makes a store's invoices tax invoices and its tax returns ready to file, for three tax systems:

| System   | Country      | Authority | Return                          | Tax number                   |
| -------- | ------------ | --------- | ------------------------------- | ---------------------------- |
| `ae_vat` | UAE          | FTA       | VAT 201                         | TRN, 15 digits               |
| `sa_vat` | Saudi Arabia | ZATCA     | VAT return                      | VAT number, 15 digits, 3 … 3 |
| `in_gst` | India        | GSTN/CBIC | GSTR-3B, with the GSTR-1 tables | GSTIN, 15 characters         |

The registration and the rates live in Invoicing (**Tax rates**); the returns are the Tax app (`modules/tax`, under
Finance, **Tax returns**), which needs Accounting, Customers and Invoicing.

Nothing is sent to an authority. A person files the return on the authority's portal from the figures here, then marks
it filed. Not part of it: ZATCA phase 2 (e-invoices cleared through ZATCA), India's e-invoices (IRN) and e-way bills,
other Gulf countries, foreign-currency documents (6.5), and imports from customs declarations (added as adjustments).

## The registration

**Tax rates → Tax registration** holds one registration per store, for the store's country:

- the tax number, checked for its country's form (above; a GSTIN must start with a state code that exists);
- the name and address on the registration, which tax invoices show as the seller;
- the place: the emirate where the store is established (UAE), or the state (India; it must be the GSTIN's first two
  digits);
- monthly or quarterly returns, and the month the first period starts. Documents dated before it are not on any return.

Once a return is filed, the start and the period length are locked: changing them would move filed periods.

**Add the usual rates** adds the rates the system needs, each with the chart's tax accounts, leaving any the store has
by name as they are:

- UAE: VAT 5%, Zero-rated, Exempt, Out of scope, Reverse charge 5%. Saudi Arabia: the same at 15%.
- India: the GST rates the person types (such as 5, 18). Each becomes GST n% (CGST and SGST halves within the state,
  IGST to another state) and Reverse charge GST n%, with GST 0%, Exempt and Non-GST. The rates are not filled in for
  the store: which goods take which rate is the business's to decide.

## Rates

Every rate has a **kind**: taxed (`standard`), zero-rated, exempt, out of scope, or reverse charge (purchases only).
The return uses the kind to choose the box; the rate's parts decide the tax and its accounts, as in 6.2.

- **Reverse charge** (a bill from a supplier who does not charge the tax): the store owes the tax and takes it back.
  The bill's total leaves it out; posting puts it both on the output tax account (owed) and on the input account
  (recoverable), so the two cancel unless the store cannot recover it.
- **India, between states**: a rate may have a second set of parts, used when the supply crosses states (IGST in place
  of CGST and SGST). The place of supply is the customer's state (the supplier's, for bills); a document whose state
  differs from the store's uses the second set. The editor shows the place of supply and the parts it will use.

A registered store must give every line a rate: a line with none is refused on posting, so that every sale and
purchase lands in a box. Each line may carry its HSN or SAC code (4 to 8 digits) for India.

Customers have a tax number and, for India, a state (**Tax details** on the invoice editor, or the customer); suppliers
the same. Their tax numbers are checked against their country's form.

## Tax invoices

A posted invoice of a registered store prints as a tax invoice:

| Country      | Title                                                                                               | Also                                                                                                |
| ------------ | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| UAE          | Tax Invoice; a credit note: Tax Credit Note                                                         | seller's TRN, buyer's TRN when it has one, rate and tax on each line                                |
| Saudi Arabia | Tax Invoice (buyer with a VAT number), Simplified Tax Invoice (without); a credit note: Credit Note | in Arabic and English on the English PDF; the time of issue; ZATCA's QR code on simplified invoices |
| India        | Tax Invoice                                                                                         | seller's state and GSTIN, buyer's state, place of supply, HSN/SAC on each line                      |

Reverse-charge tax is left out of the total and noted under it.

**The QR code** (ZATCA phase 1) holds the seller's name, the VAT number, the time the invoice was posted, the total
with VAT and the VAT, each as a tag, a length and its UTF-8 text, the whole in Base64. The code is drawn by our own
encoder (`packages/core/src/files/qr.ts`, byte mode, error correction M), with no new package; it was checked by
reading the printed codes back with a phone-grade reader (Apple Vision).

## Returns

**Tax returns** lists the periods from the registration's start to today, latest first: running, to file (with the
file-by date in the UAE), late, or filed.

A return is worked out each time it is opened, from posted documents (invoices, credit notes, bills, supplier
credits) dated in the period. A document cancelled later counts in its own period and comes off in the period of the
cancellation. Each box opens the documents in it, with what each puts there.

| UAE (VAT 201)                                                                                                      | Saudi Arabia                                                                                                                                                        | India (GSTR-3B)                                                                            |
| ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Taxed sales in the store's emirate box (1a–1g), zero-rated 4, exempt 5, reverse charge 3 and 10, taxed purchases 9 | Taxed sales 1, zero-rated 3, exports 4 (zero-rated to a buyer abroad), exempt 5, taxed purchases 7, reverse charge 9 (due and deductible), zero-rated 10, exempt 11 | 3.1(a) to (e), 3.2 by the customer's state, 4 eligible ITC, 5 exempt and non-GST purchases |
| Boxes 2 (tourist refunds) and 6 (imports) are filled by the FTA: copy them in as adjustments                       | Field 2 (government bears the VAT) and 8 (imports paid at customs): adjustments                                                                                     | 3.1.1 (e-commerce operators), 4(B) reversals, imports: adjustments                         |

**Adjustments** cover what the documents do not show: bad debt relief, the authority's own figures, corrections. Each
has a box, a column, an amount (minus takes off) and a note saying why, and is kept in Activity. They can be added and
removed, by people with `tax.file`, until the return is filed.

**Mark filed** (`tax.file`, owner only; a final action) needs the period over, the earlier returns filed and every
line placed. With the authority's reference, it:

1. posts one entry in the General journal, dated the period's last day: each tax account's movement in the period is
   brought to nothing, the adjustments go against an account the person chooses (such as bad debts), and the rest to
   **VAT payable** or **GST payable** (`tax_due`, made on the first filing, code 2520 or the next free one);
2. locks tax through the period's last day (below);
3. keeps the boxes as they were filed.

**Undo filing** undoes the latest filed return only: the entry is reversed and the tax lock moves back.

**Excel** (in English or Arabic) has a sheet for each part of the return, the adjustments, the documents, and for India
the GSTR-1 tables: 4A B2B, 5 B2C large (an inter-state invoice to an unregistered buyer over ₹1 lakh), 6A exports,
7 B2C others, 8 nil-rated/exempt/non-GST, 9B credit notes (registered and unregistered), 12 HSN summary and 13
documents issued.

## The tax lock

Filing locks tax through the period's end (`accounting_books.tax_locked_through`). A document whose tax would change
a filed period cannot be posted, cancelled or credited on or before that day: choose a later day. Entries with no tax
lines are not held by it; the books' own lock date (6.1) is separate.

## Home and reports

- **Tax due this period** (`tax.due-this-period`): the net of the period that holds today, or what was filed.
- **Tax by rate** (`tax.by-rate`): sales, tax on sales, purchases, tax on purchases and the net, by rate, month, week
  or day, with the documents behind each figure.

## Permissions

| Permission | Lets a person                                             | Given to               |
| ---------- | --------------------------------------------------------- | ---------------------- |
| `tax.view` | see returns and the documents in each box, download Excel | Owner, Manager, Viewer |
| `tax.file` | add and remove adjustments, mark a return filed, undo it  | Owner (owner only)     |

The registration and the rates need `invoicing.taxes`.

## API

Under `/api/stores/:storeId/`:

| Route                                                    | Does                                     |
| -------------------------------------------------------- | ---------------------------------------- |
| `GET`, `PUT invoicing/tax-registration`                  | The registration                         |
| `POST invoicing/tax-registration/usual-rates`            | Adds the usual rates                     |
| `PATCH invoicing/customers/:id/tax`                      | A customer's tax number and state        |
| `GET tax/returns`                                        | The periods                              |
| `GET tax/returns/:startsOn`                              | One return: boxes, adjustments, blockers |
| `GET tax/returns/:startsOn/documents?box=`               | The documents in a box                   |
| `POST`, `DELETE tax/returns/:startsOn/adjustments[/:id]` | Adjustments                              |
| `POST tax/returns/:startsOn/file`, `…/undo`              | Mark filed, undo (final)                 |
| `GET tax/returns/:startsOn/xlsx?language=`               | The Excel file (people only)             |

## Sources

Every box and rule was taken from the authority's own documents, not from memory:

- **UAE**: FTA, _VAT Returns User Guide_ (VAT 201 boxes 1a–14, the emirate is where the business is established,
  boxes 2 and 6 filled by the FTA); Executive Regulation of the VAT law (MOF, consolidated October 2026), Article 59
  (tax invoice particulars) and Article 60 (tax credit note).
- **Saudi Arabia**: ZATCA, _eServices Manual: VAT return_ (fields 1–12, adjustments column, corrections); _Guideline on
  Imports and Exports_ (field 9 due and deductible); _Guideline for Tax Invoicing_ §6.2 (tax and simplified invoices,
  Arabic); _Security Features Implementation Standards_ v1.2 §4.1 (the QR code's five tags).
- **India**: CBIC, CGST Rules, Form GSTR-3B (Part B forms, 24.09.2021) and Notification 14/2022-CT (3.1.1, 4(D));
  rule 46 (tax invoice), rule 10 (GSTIN layout), Notification 78/2020-CT (HSN digits), Notification 12/2024-CT (the
  ₹1 lakh B2C large limit); GSTR-1 tables 4A, 5, 6A, 7, 8, 9B, 12, 13.

**Not from an authority, to check:**

- The UAE TRN's 15 digits and India's state code list come from widely used copies, not from an FTA or GSTN page we
  could reach.
- GSTN advised that its portal keeps the ₹2.5 lakh B2C large limit until it is updated; the export uses the ₹1 lakh
  of the rule. Check the portal's limit before uploading.
- A UAE tax credit note should also show the original value, the correct value and the difference (Article 60, 1(e));
  ours shows the credit itself and the invoice it is against.
- ZATCA phase 1 asks for no QR code on credit notes, so none is printed.
- GSTR-3B table 6.1 (payment of tax) is left to the portal, which sets credit off itself.
