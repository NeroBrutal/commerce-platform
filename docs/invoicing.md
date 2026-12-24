# Invoicing

The Invoicing app (`modules/invoicing`, under Finance) keeps what customers owe the store and what the store owes its
suppliers: invoices and credit notes, supplier bills and supplier credits, the payments against them, and the tax
rates their lines carry. Each document posts its own entry in the books ([accounting.md](accounting.md)), so it needs
the Accounting app, and Customers for the people it invoices. Suppliers are kept here.

## Four kinds of document

| Kind              | Side      | Number           | Made out to | What it does                             |
| ----------------- | --------- | ---------------- | ----------- | ---------------------------------------- |
| `invoice`         | sales     | `INV/2026/0001`  | a customer  | the customer owes the store              |
| `credit_note`     | sales     | `CN/2026/0001`   | a customer  | takes something off what a customer owes |
| `bill`            | purchases | `BILL/2026/0001` | a supplier  | the store owes the supplier              |
| `supplier_credit` | purchases | `SCN/2026/0001`  | a supplier  | takes something off what the store owes  |

Each kind has its own numbers, one series a year (from the document's date), given only on posting, in the same
transaction, so there are no gaps. A bill also keeps the supplier's own number as its reference.

## Drafts, posting and cancelling

1. **Draft.** A customer or supplier, a date, a due date, a reference, notes and up to 200 lines. Changed freely and
   deleted freely. Nothing is owed yet.
2. **Posted.** It gets its number, and its entry is posted in the Sales journal (invoices and credit notes) or the
   Purchases journal (bills and supplier credits), linked both ways. From then on the document and its lines never
   change; the database holds to this too.
3. **Cancelled.** A posted document with nothing paid or credited against it can be cancelled: its entry is reversed
   on the day given (today when left out), and it keeps its number. One with payments or credits must have them
   cancelled or put back first.

A document's entry cannot be reversed from Journal entries: cancel the document instead. The entry shows where it came
from ("From INV/2026/0001"), linked to the document.

**The due date** follows from the payment terms: on receipt, 15, 30, 45 or 60 days, or a day chosen. It cannot be
before the document's date. Credits have none to keep to: they are never overdue.

## Lines and tax

Each line has a description, an account, a quantity (up to three decimals), a price before tax and, if any, a tax rate.
Its amount is the quantity times the price, rounded to the currency's smallest unit (halves up), and its tax is worked
out on that amount, line by line, rounded the same way. A line is at most 100,000,000,000 in the smallest unit.

- The account is an income account on invoices (Sales at first) and a cost or expense account on bills. A receivable,
  payable or bank and cash account cannot be used: the platform posts to those itself.
- Lines are free text. Picking a product, and prices with tax included, come later.

**Tax rates** are the store's own: nothing is filled in, since rates and the accounts they go to are the business's to
decide. People with `invoicing.taxes` add them under **Tax rates**: a name in each of the store's languages, sales,
purchases or both, and one to four parts, each with its rate and the accounts its tax goes to. VAT 5% in the Gulf is
one part; GST 18% in India is two, CGST 9% and SGST 9%, each to its own accounts. The tax dialog suggests the accounts
the store's chart made for this (Output and Input VAT, CGST, SGST, IGST, or sales tax).

Each rate also has a kind (taxed, zero-rated, exempt, out of scope, reverse charge), and in India a second set of
parts for supplies between states. The tax registration, the usual rates, HSN/SAC codes and the place of supply are
in [tax.md](tax.md).

A changed rate applies to what is posted after. Posting works the tax out again with the rates of the day; a posted
document keeps the tax it was posted with, part by part.

## What is posted

| Document        | Debit                                 | Credit                                |
| --------------- | ------------------------------------- | ------------------------------------- |
| Invoice         | Receivable, the total                 | each line's account; each tax account |
| Credit note     | each line's account; each tax account | Receivable, the total                 |
| Bill            | each line's account; each tax account | Payable, the total                    |
| Supplier credit | Payable, the total                    | each line's account; each tax account |

Lines on the same account are kept apart; tax on the same account is added up into one line.

## Payments, credits and refunds

- **A payment** is recorded against a posted invoice or bill: a day (not before the document's), an amount (at most
  what is still owed) and the bank or cash account it went through. It posts in the Bank journal, or the Cash journal
  for an account with the `cash` role. A payment recorded by mistake is cancelled: its entry is reversed.
- **A credit note** is usually made from an invoice: **Credit note** copies its lines into a draft, to be trimmed. When
  posted, it is taken off that invoice at once, as far as the invoice is still owed. What is left of it is the
  customer's to use: **Use a credit** takes it off another invoice of the same customer, or **Record refund** pays it
  back. A credit used by mistake is put back. Supplier credits work the same way on bills.
- **Payment state.** Unpaid, partly paid, paid, or overdue once the due date has passed. A credit reads Not used,
  Partly used or Used.

- **An advance** is money paid before there is an invoice or bill: a customer's deposit, or a payment to a supplier
  ahead of their bill. It is recorded under **Paid in advance** (Invoices or Bills), or by matching a bank line to it
  (6.3, [banking.md](banking.md)). It posts like a payment, onto Receivable or Payable, and is then the party's to use:
  **Use a credit** lists advances beside credit notes and takes one off an invoice or bill, posting nothing more. An
  advance not used yet can be cancelled (its entry is reversed); one that is used is put back first. **Owed to you**
  and **You owe** subtract what is left of advances.

One payment spread over many invoices comes from bank matching: one statement line pays several invoices or bills at
once ([banking.md](banking.md)).

## The PDF

**PDF in English** and **PDF in العربية** download a plain A4 document: the store's logo, name and country, the kind
and number, who it is to or from, the dates and reference, the lines with their tax, the totals (each tax by name),
what is paid and still to pay, the notes, and page numbers. Text people typed keeps its own direction on an Arabic page.
Each download is kept in Activity.

For a store registered for tax it is a tax invoice, with the seller's tax number, the words the law requires and, on a
Saudi simplified invoice, ZATCA's QR code ([tax.md](tax.md)). Emailing it comes with invoices and receipts (9.6).

## Home and reports

Figures for Home and dashboards ([figures.md](figures.md)):

- **Owed to you** (`invoicing.owed-to-you`): what customers still owe on posted invoices, less credits and advances
  not used.
- **You owe** (`invoicing.you-owe`): the same for suppliers.
- **Overdue** (`invoicing.overdue`): what customers owe on invoices past their due date.

Reports ([reports.md](reports.md)):

- **Invoiced** (`invoicing.invoiced`): posted invoices dated in the period, less credit notes, with their tax, what is
  still owed and how many, by customer, month, week or day.
- **Billed** (`invoicing.billed`): the same for bills and supplier credits, by supplier.

Drafts and cancelled documents count in neither.

## Who may do what

| Permission            | Lets a person                                                     | Built-in roles         |
| --------------------- | ----------------------------------------------------------------- | ---------------------- |
| `invoicing.view`      | see invoices, bills, suppliers and tax rates; download PDFs       | Owner, Manager, Viewer |
| `invoicing.sales`     | write, post and cancel invoices and credit notes; payments        | Owner, Manager         |
| `invoicing.purchases` | the same for bills and supplier credits; add and change suppliers | Owner, Manager         |
| `invoicing.taxes`     | add, change and archive tax rates                                 | Owner (owner only)     |

People who invoice choose from the store's customers without needing `customers.view`.

For agents, posting, recording or cancelling a payment or refund, recording an advance, and using or putting back a
credit or advance are `money` actions and wait for a person's approval; cancelling a document or an advance and
deleting a draft are `final`.

## Endpoints

All under `/v1/stores/:storeId/invoicing`. `invoices` serves invoices and credit notes (`kind`), `bills` serves bills
and supplier credits; both have the same endpoints.

| Endpoint                                              | Does                                                                              |
| ----------------------------------------------------- | --------------------------------------------------------------------------------- |
| `GET invoices`                                        | Newest first; `kind`, `state` (`draft`, `open`, `overdue`, …), `party`, `search`  |
| `GET invoices/:id`                                    | One, with its lines, tax, entry, payments and credits                             |
| `GET invoices/:id/pdf`                                | The PDF, `language` `en` or `ar`                                                  |
| `POST invoices`                                       | Writes a draft                                                                    |
| `PATCH invoices/:id`                                  | Changes a draft; `lines` replaces all its lines                                   |
| `DELETE invoices/:id`                                 | Deletes a draft                                                                   |
| `POST invoices/:id/post`                              | Posts a draft                                                                     |
| `POST invoices/:id/cancel`                            | Cancels a posted one with nothing paid or credited, on `date`                     |
| `POST invoices/:id/credit`                            | A draft credit note with the invoice's lines                                      |
| `POST invoices/:id/payments`                          | Records a payment (a refund, on a credit note)                                    |
| `POST invoices/:id/payments/:paymentId/cancel`        | Cancels a payment, on `date`                                                      |
| `POST invoices/:id/credits`                           | Uses a credit (`creditId`) or an advance (`advanceId`), `amount`, on this one     |
| `DELETE invoices/:id/credits/:useId`                  | Puts a credit or advance back                                                     |
| `GET`, `POST customer-advances`; `GET …/:id`          | Advances from customers; `party`, `state` (`open`, `used`, `cancelled`), `search` |
| `POST customer-advances/:id/cancel`                   | Cancels an advance not used, on `date`                                            |
| `supplier-advances`                                   | The same for advances paid to suppliers                                           |
| `GET`, `POST suppliers`; `GET`, `PATCH suppliers/:id` | Suppliers; archived with `archived`                                               |
| `GET customers`                                       | Customers an invoice can be made out to                                           |
| `GET`, `POST taxes`; `PATCH taxes/:id`                | Tax rates                                                                         |

## For other apps

Apps that post to the books (sales orders, stock, payroll later) use Accounting's posting API from its `public.ts`,
as Invoicing does: `postEntry` (a balanced entry with its source, posted at once), `reverseEntry`, `accountFor` (an
account by role), `bookDays` (today and the lock date) and `afterLock`. See [accounting.md](accounting.md#posting-from-other-apps).

Banking (6.3) records payments and advances inside its own transaction, as part of matching a statement line, through
the `…In(tx, by, …)` forms of the services Invoicing exports: `DocumentsService.payIn`, `cancelPaymentIn` and
`useCreditIn`, and `AdvancesService.recordIn` and `cancelIn`. They check and audit exactly as the endpoints do.

## Screens

Under Finance: **Invoices** and **Bills** (lists by state and kind, and **Paid in advance** with Record advance; a new
one with its lines grid and totals; each one with its PDF, payments, credits and advances used, and the actions above),
**Suppliers**, and **Tax rates**.

Migration `002_advances.sql` added `advances` and `advance_uses`; a trigger keeps a cancelled advance as it is and its
party, side, amount and entry fixed.
