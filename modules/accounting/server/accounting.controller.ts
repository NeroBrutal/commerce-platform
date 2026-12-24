import { CurrentStaff, Endpoint, Input, pageOf, type Staff } from '@commerce/core';
import { Controller, Delete, Get, Inject, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  accountChange,
  accountInput,
  AccountsService,
  accountView,
  journalChange,
  journalInput,
  journalView,
} from './accounts.service.js';
import {
  booksChange,
  booksView,
  closeInput,
  EntriesService,
  entryChange,
  entryInput,
  entryQuery,
  entryRow,
  entryView,
  lockInput,
  reversal,
} from './entries.service.js';

const VIEW = { permission: 'accounting.view' };
const POST = { permission: 'accounting.post' };
const ACCOUNTS = { permission: 'accounting.accounts' };
const CLOSE = { permission: 'accounting.close' };

@ApiTags('Accounting')
@Controller('stores/:storeId/accounting')
export class AccountsController {
  constructor(@Inject(AccountsService) private readonly service: AccountsService) {}

  @Get('accounts')
  @Endpoint({
    summary: 'The chart of accounts by code, each with its posted debits and credits so far',
    access: VIEW,
    risk: 'read',
    returns: z.array(accountView),
  })
  accounts(@CurrentStaff() staff: Staff) {
    return this.service.accounts(staff.storeId);
  }

  @Post('accounts')
  @Endpoint({
    summary: 'Add an account',
    access: ACCOUNTS,
    risk: 'change',
    body: accountInput,
    returns: accountView,
    status: 201,
  })
  addAccount(@CurrentStaff() staff: Staff, @Input('body') input: z.output<typeof accountInput>) {
    return this.service.addAccount(staff, input);
  }

  @Patch('accounts/:id')
  @Endpoint({
    summary: 'Rename an account, change its code, or archive it. An account with entries keeps its type',
    access: ACCOUNTS,
    risk: 'change',
    body: accountChange,
    returns: accountView,
  })
  changeAccount(
    @CurrentStaff() staff: Staff,
    @Param('id', ParseUUIDPipe) id: string,
    @Input('body') input: z.output<typeof accountChange>,
  ) {
    return this.service.changeAccount(staff, id, input);
  }

  @Delete('accounts/:id')
  @Endpoint({
    summary: 'Delete an account no entry has used. One with entries can only be archived',
    access: ACCOUNTS,
    risk: 'final',
  })
  removeAccount(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.removeAccount(staff, id);
  }

  @Get('journals')
  @Endpoint({
    summary: 'The journals entries are posted in',
    access: VIEW,
    risk: 'read',
    returns: z.array(journalView),
  })
  journals(@CurrentStaff() staff: Staff) {
    return this.service.journals(staff.storeId);
  }

  @Post('journals')
  @Endpoint({
    summary: 'Add a journal',
    access: ACCOUNTS,
    risk: 'change',
    body: journalInput,
    returns: journalView,
    status: 201,
  })
  addJournal(@CurrentStaff() staff: Staff, @Input('body') input: z.output<typeof journalInput>) {
    return this.service.addJournal(staff, input);
  }

  @Patch('journals/:id')
  @Endpoint({
    summary: 'Rename a journal or archive it. A journal with posted entries keeps its code',
    access: ACCOUNTS,
    risk: 'change',
    body: journalChange,
    returns: journalView,
  })
  changeJournal(
    @CurrentStaff() staff: Staff,
    @Param('id', ParseUUIDPipe) id: string,
    @Input('body') input: z.output<typeof journalChange>,
  ) {
    return this.service.changeJournal(staff, id, input);
  }
}

@ApiTags('Accounting')
@Controller('stores/:storeId/accounting/entries')
export class EntriesController {
  constructor(@Inject(EntriesService) private readonly service: EntriesService) {}

  @Get()
  @Endpoint({
    summary: 'Journal entries, latest date first. Search looks at the number and the memo',
    access: VIEW,
    risk: 'read',
    query: entryQuery,
    returns: pageOf(entryRow),
  })
  list(@CurrentStaff() staff: Staff, @Input('query') query: z.output<typeof entryQuery>) {
    return this.service.list(staff.storeId, query);
  }

  @Get(':id')
  @Endpoint({ summary: 'One journal entry with its lines', access: VIEW, risk: 'read', returns: entryView })
  read(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.read(staff.storeId, id);
  }

  @Post()
  @Endpoint({
    summary:
      'Write a draft entry. Amounts are in the smallest unit of the store currency. Nothing counts until it is posted',
    access: POST,
    risk: 'change',
    body: entryInput,
    returns: entryView,
    status: 201,
  })
  draft(@CurrentStaff() staff: Staff, @Input('body') input: z.output<typeof entryInput>) {
    return this.service.draft(staff, input);
  }

  @Patch(':id')
  @Endpoint({
    summary: 'Change a draft entry. Lines, when given, replace all of its lines',
    access: POST,
    risk: 'change',
    body: entryChange,
    returns: entryView,
  })
  change(
    @CurrentStaff() staff: Staff,
    @Param('id', ParseUUIDPipe) id: string,
    @Input('body') input: z.output<typeof entryChange>,
  ) {
    return this.service.change(staff, id, input);
  }

  @Delete(':id')
  @Endpoint({ summary: 'Delete a draft entry. A posted one is reversed instead', access: POST, risk: 'final' })
  remove(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(staff, id);
  }

  @Post(':id/post')
  @Endpoint({
    summary: 'Post a draft entry: its debits and credits must be equal. It gets its number and can never change again',
    access: POST,
    risk: 'money',
    returns: entryView,
    status: 200,
  })
  post(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.post(staff, id);
  }

  @Post(':id/reverse')
  @Endpoint({
    summary: 'Reverse a posted entry: posts a new entry with every line on the other side, and returns it',
    access: POST,
    risk: 'money',
    body: reversal,
    returns: entryView,
    status: 201,
  })
  reverse(
    @CurrentStaff() staff: Staff,
    @Param('id', ParseUUIDPipe) id: string,
    @Input('body') input: z.output<typeof reversal>,
  ) {
    return this.service.reverse(staff, id, input);
  }
}

@ApiTags('Accounting')
@Controller('stores/:storeId/accounting/books')
export class BooksController {
  constructor(@Inject(EntriesService) private readonly service: EntriesService) {}

  @Get()
  @Endpoint({
    summary: 'The financial year, the lock date, the years closed and the next one to close',
    access: VIEW,
    risk: 'read',
    returns: booksView,
  })
  books(@CurrentStaff() staff: Staff) {
    return this.service.books(staff.storeId);
  }

  @Patch()
  @Endpoint({
    summary: 'Set the month the financial year starts in, 1 for January. Fixed once a year is closed',
    access: CLOSE,
    risk: 'change',
    body: booksChange,
    returns: booksView,
  })
  change(@CurrentStaff() staff: Staff, @Input('body') input: z.output<typeof booksChange>) {
    return this.service.changeBooks(staff, input);
  }

  @Post('lock')
  @Endpoint({
    summary:
      'Lock the books through a day: nothing dated on or before it can be posted or reversed. It cannot move back',
    access: CLOSE,
    risk: 'final',
    body: lockInput,
    returns: booksView,
    status: 200,
  })
  lock(@CurrentStaff() staff: Staff, @Input('body') input: z.output<typeof lockInput>) {
    return this.service.lock(staff, input);
  }

  @Post('close')
  @Endpoint({
    summary:
      'Close the next financial year, given by its last day: income and expenses move into retained earnings, and the books lock through that day',
    access: CLOSE,
    risk: 'final',
    body: closeInput,
    returns: booksView,
    status: 200,
  })
  close(@CurrentStaff() staff: Staff, @Input('body') input: z.output<typeof closeInput>) {
    return this.service.close(staff, input);
  }
}
