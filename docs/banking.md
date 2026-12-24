# Banking

The Banking app (`modules/banking`, under Finance) keeps the books in step with the bank. Each bank account's
statements are imported from the CSV files banks give, and each statement line is matched to what it was: a payment
already in the books, invoices or bills it paid, money paid in advance, or another account such as bank charges. It
needs Accounting (each bank account is an account of the chart), Invoicing (payments and advances) and Customers.

Live bank feeds, foreign-currency accounts (6.5) and PDF statements are not part of it.

## Bank accounts

A bank account has a name, the bank's name and the last four letters or digits of its number; the rest of the number
is never kept. Its money lives in one `bank_cash` account of the chart: either one the chart has already (each may be
tied to one bank account only), or a new one added for it, named after it, with the next free code after the Bank
account's (`1011`, `1012`, …). It is in the store's own currency. An account no longer used is archived: its lines and
matches stay, and no new statement can be imported into it.

The account page shows:

- **In the books**: its chart account's posted balance.
- **On the statement**: the balance the bank gave on the latest line that had one, and its day.
- **Difference** between the two, while some lines are not matched yet or some payments are not on a statement yet.
- **To match**: the lines not matched yet, with the money in and out on them.
- **In the books, not on a statement**: lines of its chart account, from the first statement day on, that no statement
  line is matched to. Reversed entries and their reversals are left out: they cancel each other.

## Importing a statement

1. **Import statement** takes a CSV file of up to 2 MB and 5,000 lines (a month or a few at a time). The file is kept
   for a day while it is checked, then let go.
2. The preview reads it the way this account's last file was read, when it has the same column names; otherwise it
   guesses: the text encoding (UTF-8, or Arabic or Western Windows), what separates the columns, which row has the
   column names, and which column holds the date, the description, the reference, the amount (one column with minus
   for money out, or a column for each) and the balance; how dates are written (31/12/2026, 12/31/2026 or 2026-12-31)
   and numbers (1,234.50 or 1.234,50). Column names are recognised in English and Arabic. The person checks each and changes what is wrong; the
   preview reads the file again at once.
3. It shows how many lines, from which day to which, the first lines, and the rows it cannot read ("abc" is not an
   amount, "Total" is not a date, a dated row with no amount). Rows with neither a date nor an amount (headings, blank
   rows) and lines of nothing (0.00) are passed over; nothing else is left out unseen.
4. **Import** stores the lines, oldest first, and keeps the way the file was read for the next one. While some rows
   cannot be read, nothing is imported, unless the person chooses to leave those rows out.

**Lines already imported are skipped.** Each line has a fingerprint: its date, amount, description and reference, and
how many such lines came before it on the same day. A file overlapping the last one imports only what is new; a file
with nothing new is refused. Two equal lines on one day (two coffees of AED 12.50) are both kept.

**Take back** removes a statement and its lines while none of them is matched, so a file imported by mistake, or read
wrongly, can be imported again. Nothing in the books changes.

## Matching

Each line not matched yet gets up to three suggestions:

| Suggestion                | When                                                                                | Sure when                                        |
| ------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------ |
| A payment in the books    | a line of this account's chart account, of the same amount, within 14 days          | within 3 days, and the only one                  |
| Invoices or bills it paid | what is owed on one is the amount, or the description names it (its number)         | the amount is exact and the description names it |
| Several of one party's    | the description names some of them, or the party, and together they make the amount | they are named                                   |
| A rule                    | the first of the store's rules whose words are in the description, in its direction | always (a person wrote it)                       |

Only the top suggestion can be sure, and only when no other is. Suggestions consider at most 2,000 open invoices and
bills, the oldest due first.

**A person matches each line.** **Confirm** matches it as the top suggestion says; **Match** opens it to choose:

- **A payment in the books**: one or more lines already posted on the bank's chart account and not matched to another
  statement line. Nothing new is posted.
- **An invoice or bill**: a payment is recorded on it, on the line's day, through the bank's chart account. One line
  can pay several, and only part of one.
- **An advance**: money from a customer before an invoice, or to a supplier before a bill, recorded as in
  [invoicing.md](invoicing.md#payments-credits-and-refunds) and used on their invoices later.
- **Another account**: bank charges, rent, a transfer between the store's accounts. One entry is posted in the Bank
  journal (the Cash journal for a cash account), on the line's day, for all of them.

What is chosen must add up to the line exactly, or nothing is matched. **Confirm all sure matches** matches every sure
line shown (up to 100 at a time), each as its suggestion says; a line that fails (an invoice paid meanwhile) stays to
match, and the others are matched.

**Unmatch** takes a match back: the payments, advances and entries it recorded are reversed today (or on the line's
day, if that is later); payments that were already in the books stay. A match whose entry was reversed since is shown
as such, to be unmatched and matched again. An advance already used on an invoice is put back from it first.

## Rules

**Bank rules** say "when the description has these words, money out, suggest this account" (Utilities for "DEWA",
Bank charges for "FEE"), for one bank account or all of them, with the memo to write on the entry. Capital letters do
not matter. A rule only suggests: a person still confirms each match. Receivable and payable cannot be a rule's
account; those are reached through invoices, bills and advances. A store has at most 200 rules.

## Home and reports

Figures ([figures.md](figures.md)):

- **Cash in bank** (`banking.cash-in-bank`): the posted balance of every bank and cash account of the chart.
- **Lines to match** (`banking.to-match`): statement lines not matched yet.

Report ([reports.md](reports.md)):

- **Cash movements** (`banking.cash-movements`): money in, out and net on the bank and cash accounts, and how many
  movements, by account, month, week or day; each movement opens its journal entry.

## Who may do what

| Permission         | Lets a person                                           | Built-in roles         |
| ------------------ | ------------------------------------------------------- | ---------------------- |
| `banking.view`     | see bank accounts, statements, lines, matches and rules | Owner, Manager, Viewer |
| `banking.import`   | import statements and take them back                    | Owner, Manager         |
| `banking.match`    | match and unmatch lines; add, change and remove rules   | Owner, Manager         |
| `banking.accounts` | add, change and archive bank accounts                   | Owner (owner only)     |

Matching a line to invoices, bills or advances also needs `invoicing.sales` or `invoicing.purchases`, as recording
the payment by hand would.

For agents, matching, confirming many and unmatching are `money` actions and wait for a person's approval; taking a
statement back and removing a rule are `final`. Agents send a statement as its text (`uploads/text`); the file upload
is for people.

## Endpoints

All under `/v1/stores/:storeId/banking`.

| Endpoint                                               | Does                                                                        |
| ------------------------------------------------------ | --------------------------------------------------------------------------- |
| `GET accounts`; `GET accounts/:id`                     | Bank accounts with their balances and lines to match                        |
| `POST accounts`; `PATCH accounts/:id`                  | Adds one (`accountId` to tie an existing chart account); changes, archives  |
| `POST accounts/:id/uploads`                            | Sends a CSV file as it is (`text/csv`, up to 2 MB; `name`); gives a preview |
| `POST accounts/:id/uploads/text`                       | Sends a CSV file's text (up to 250,000 characters); gives a preview         |
| `POST uploads/:uploadId/preview`                       | Reads the file again with another `mapping`                                 |
| `POST uploads/:uploadId/import`                        | Imports it with `mapping`; `skipProblems` leaves unreadable rows out        |
| `GET accounts/:id/statements`; `DELETE statements/:id` | Statements imported; takes one back                                         |
| `GET accounts/:id/lines`                               | `state` `open` (oldest first, with suggestions) or `matched` (newest first) |
| `GET accounts/:id/ledger-lines`                        | Lines in the books not matched yet; `amount`, `search`                      |
| `GET lines/:id`                                        | One line with its suggestions and matches                                   |
| `POST lines/:id/match`                                 | Matches it to `items` (`ledger`, `document`, `advance`, `account`)          |
| `POST lines/match`                                     | Matches many (`lines` of `lineId` and `items`), each on its own             |
| `POST lines/:id/unmatch`                               | Takes the match back                                                        |
| `GET`, `POST rules`; `PATCH`, `DELETE rules/:id`       | Rules                                                                       |

## How it is kept

Migration `001_banking.sql`: `bank_accounts`, `bank_uploads` (files being checked), `bank_statements`, `bank_lines`
(the fingerprint unique per bank account) and `bank_matches` (each ledger line matched to one statement line at most,
and what the match made, to undo it), and `bank_rules`. A statement's lines go with it when it is taken back, which is
refused while any is matched. The pure parts, reading CSV files and suggesting matches, are in `server/csv.ts` and
`server/suggest.ts`.

## Screens

Under Finance: **Bank accounts** (the list with balances and lines to match; each account with its figures and the
tabs To match, Matched and Statements; Import statement; the match dialog) and **Bank rules**.
