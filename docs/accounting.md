# Accounting

The Accounting app (`modules/accounting`, under Finance) keeps a store's books: its chart of accounts, the journals,
the journal entries posted in them, the lock date and the years closed. Everything is double entry: every posted entry
has at least two lines, and its debits equal its credits.

Switch it on under Apps. Invoices, bills and their payments post to it ([invoicing.md](invoicing.md)); orders, stock
and payments will post to it on their own later (6.7).

## The chart of accounts

When the app is first switched on, the store gets a chart of accounts made for its country, and five journals. This
happens in the module's `setUp` ([modules.md](modules.md#working-with-other-modules)), once: switching the app off and
on again keeps everything staff changed.

Every country gets the same base chart: bank and cash, receivables, inventory, fixed assets, payables, the owner's
capital, retained earnings, sales, cost of goods sold and the usual expenses. They differ only in their tax accounts:

| Countries                                         | Chart    | Tax accounts                         |
| ------------------------------------------------- | -------- | ------------------------------------ |
| United Arab Emirates, Saudi Arabia, Bahrain, Oman | `vat`    | Output VAT, Input VAT                |
| Kuwait, Qatar                                     | `no-tax` | none                                 |
| India                                             | `india`  | Output and Input CGST, SGST and IGST |
| Anywhere else                                     | `base`   | Sales tax collected, Sales tax paid  |

These are a sensible start, not an official chart: none of these countries requires one. Account names carry no tax
rates; rates belong to tax (6.4). The charts are in `modules/accounting/server/charts.ts`.

Each account has a code, a name in the store's languages, and a type:

| Type                | Normally on the | Kind of account                      |
| ------------------- | --------------- | ------------------------------------ |
| `bank_cash`         | debit side      | bank accounts and cash               |
| `receivable`        | debit side      | what customers owe                   |
| `current_asset`     | debit side      | inventory, prepaid expenses          |
| `fixed_asset`       | debit side      | equipment, furniture, depreciation   |
| `payable`           | credit side     | what the store owes suppliers        |
| `current_liability` | credit side     | accrued expenses, salaries, loans    |
| `tax`               | credit side     | VAT, GST, sales tax                  |
| `equity`            | credit side     | capital, drawings, retained earnings |
| `income`            | credit side     | sales, shipping charged, discounts   |
| `cost_of_sales`     | debit side      | cost of goods sold, delivery         |
| `expense`           | debit side      | rent, salaries, marketing            |

People with `accounting.accounts` add, rename and archive accounts:

- A code is used once in the store.
- An account that any entry uses (a draft included) keeps its type, and is never deleted; it can be archived once its
  balance is nothing. An unused account can be deleted.
- Some accounts have a `role`, such as `retained_earnings` or `bank`, so the platform finds them whatever they are
  called. They cannot be deleted, and the retained earnings account cannot be archived.
- An archived account takes no new lines.

## Journals

Sales (`SAL`), Purchases (`PUR`), Bank (`BNK`), Cash (`CSH`) and General (`GEN`) are made with the chart; more can be
added. A journal's code starts each entry number in it. Once it has posted entries, it keeps its code. The General
journal cannot be archived, as the year-end close posts in it.

## Journal entries

An entry has a journal, a date, a memo and its lines. Each line has an account, a debit or a credit (never both, never
neither) and a description. Amounts are whole numbers in the smallest unit of the store's currency, as everywhere.

1. **Draft.** Written and changed freely, balanced or not. Nothing counts until it is posted. A draft can be deleted.
2. **Posted.** It must have two lines or more, and its debits and credits must be equal. It gets the next number of its
   journal in the year of its date, such as `GEN/2026/0001`. Numbers are given only on posting, in the same transaction,
   so there are no gaps.
3. **Never changed again.** A mistake is put right by **reversing** the entry: a new entry, numbered in the same
   journal, with every line on the other side, linked both ways. An entry is reversed at most once; a reversal and a
   year-end close cannot be reversed.

The database holds to this as well, whatever the code does: a posted entry or its lines cannot be changed or deleted,
an unbalanced entry cannot be posted (checked when the transaction ends), and nothing but a year-end close is posted on
or before the lock date. The services check first, and say what is wrong. The one exception is deleting a whole store,
which takes its books with it.

**Entries from documents.** An entry another app posted for one of its documents (kind `document`, such as an
invoice's) shows where it came from: "From INV/2026/0001", linked to the document (`source`, with its label and
path). It cannot be reversed from Journal entries: the document is cancelled instead, which reverses it.

## Posting from other apps

Apps post through Accounting's `public.ts`, inside the store's transaction, never by writing the tables:

| Function                                            | Does                                                                                                                                                       |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `postEntry(tx, posting)`                            | Posts at once: journal kind, date, memo, `source` (label and path), lines. Zero lines are dropped; it must balance, keep to the lock and use open accounts |
| `reverseEntry(tx, entryId, { date, memo, source })` | Reverses a posted entry, on a day not before it and after the lock                                                                                         |
| `accountFor(tx, role)`                              | The account with a role, such as `receivable`; 409 if the store removed it                                                                                 |
| `accountsById(tx, ids)`                             | Type, role and archived for each account                                                                                                                   |
| `bookDays(tx)` and `afterLock(tx, date)`            | Today on the store's clock and the lock date; refuses a day not after the lock                                                                             |
| `lockTaxThrough(tx, date)` and `taxLockOf(tx)`      | Sets or reads the tax lock (Tax, when a return is filed or undone)                                                                                         |
| `numbersOf(tx, ids)`                                | Entry numbers, to show beside a document                                                                                                                   |

Migration `002_sources.sql` added the `document` kind and the `source` columns, and keeps them fixed once posted.

`AccountsService.addAccountIn(tx, by, input)` adds an account inside another app's transaction (Banking adds a bank
account's own chart account this way), with the same checks as the endpoint. `journalEntries` and `journalLines` are
exported for apps that read the ledger lines of their own accounts, such as Banking finding the payments a statement
line may be; they never write them. Migration `003_line_keys.sql` lets other tables refer to a ledger line within its
store (`UNIQUE (store_id, id)`).

## Periods and closing

People with `accounting.close` decide the store's periods.

- **The financial year** starts in a month the store chooses (January at first). It is fixed once a year has been
  closed.
- **The lock date.** Nothing dated on or before it can be posted, reversed or written as a draft. It moves only
  forward, and never past today. Lock a month once its figures are final.
- **The tax lock.** Filing a tax return locks tax through the period's end: nothing that would change tax on or
  before it can be posted ([tax.md](tax.md)). It is separate from the lock date, and moves back only when the latest
  filed return is undone.
- **The year-end close.** Years close in order, starting with the year of the oldest posted entry, once the year is
  over and no drafts are dated in it. Closing posts one entry in the General journal, dated the year's last day, that
  brings every income, cost of sales and expense account to nothing and puts the difference, the year's profit or loss,
  in retained earnings. The books then lock through that day. The closing entry is the one entry posted on a locked day,
  since the lock date may have moved past the year end before the year was closed.

## Reports

Both are reports ([reports.md](reports.md)), so they come with charts, Excel and PDF files, schedules and dashboards.

- **Trial balance** (`accounting.trial-balance`): each account, by code, or each account type, with its balance before
  the period, its debits and credits in it, and its balance at the end. A balance is debits less credits, so a credit
  balance is below zero. The totals' debits and credits are equal.
- **General ledger** (`accounting.general-ledger`): debits, credits and net by account, journal, month, week or day.
  Narrowed to one account with the Account filter, it is that account's ledger.

Both count posted entries only, year-end closes included, and list the entry lines behind each row, each linked to its
entry.

## Who may do what

| Permission            | Lets a person                                 | Built-in roles         |
| --------------------- | --------------------------------------------- | ---------------------- |
| `accounting.view`     | see the books and the reports                 | Owner, Manager, Viewer |
| `accounting.post`     | write, post, reverse and delete draft entries | Owner, Manager         |
| `accounting.accounts` | change the chart of accounts and the journals | Owner (owner only)     |
| `accounting.close`    | set the financial year, lock, close a year    | Owner (owner only)     |

For agents, posting and reversing are `money` actions and wait for a person's approval; deleting a draft, deleting an
account, locking and closing are `final`.

## Endpoints

All under `/v1/stores/:storeId/accounting`.

| Endpoint                   | Does                                                             |
| -------------------------- | ---------------------------------------------------------------- |
| `GET accounts`             | The chart by code, with each account's posted debits and credits |
| `POST accounts`            | Adds an account                                                  |
| `PATCH accounts/:id`       | Renames, recodes, retypes (unused) or archives an account        |
| `DELETE accounts/:id`      | Deletes an unused account                                        |
| `GET journals`             | The journals, with how many entries each has posted and in draft |
| `POST journals`            | Adds a journal                                                   |
| `PATCH journals/:id`       | Renames or archives a journal                                    |
| `GET entries`              | Entries, latest date first; `status`, `journal`, `search`        |
| `GET entries/:id`          | One entry with its lines                                         |
| `POST entries`             | Writes a draft                                                   |
| `PATCH entries/:id`        | Changes a draft; `lines` replaces all its lines                  |
| `DELETE entries/:id`       | Deletes a draft                                                  |
| `POST entries/:id/post`    | Posts a draft                                                    |
| `POST entries/:id/reverse` | Reverses a posted entry, on `date` (today when left out)         |
| `GET books`                | The financial year, lock date, closed years and next to close    |
| `PATCH books`              | Sets `yearStarts`, the month the year starts in                  |
| `POST books/lock`          | Locks the books `through` a day                                  |
| `POST books/close`         | Closes the next year, given by its last day (`yearEnds`)         |

## Screens

Under Finance: **Journal entries** (the list, a new entry with its lines grid, each entry with Reverse), **Chart of
accounts** (by type, with balances; each account with a link to its ledger), **Journals**, and **Periods and closing**.
