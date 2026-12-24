import { CurrentStaff, Endpoint, Input, pageOf, readUpload, type CommerceRequest, type Staff } from '@commerce/core';
import { Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  bankAccountChange,
  bankAccountInput,
  BankAccountsService,
  bankAccountView,
  importInput,
  previewInput,
  previewView,
  statementView,
  uploadQuery,
  uploadText,
} from './accounts.service.js';
import { MOST_BYTES } from './csv.js';
import {
  ledgerQuery,
  lineQuery,
  lineView,
  matchInput,
  matchManyInput,
  matchManyView,
  MatchingService,
  ruleChange,
  ruleInput,
  ruleView,
} from './matching.service.js';

const VIEW = { permission: 'banking.view' };
const IMPORT = { permission: 'banking.import' };
const MATCH = { permission: 'banking.match' };
const ACCOUNTS = { permission: 'banking.accounts' };

const ledgerLineView = z.object({
  id: z.string(),
  entryId: z.string(),
  number: z.string().nullable(),
  date: z.string(),
  memo: z.string(),
  amount: z.number(),
});

@ApiTags('Banking')
@Controller('stores/:storeId/banking')
export class BankAccountsController {
  constructor(@Inject(BankAccountsService) private readonly service: BankAccountsService) {}

  @Get('accounts')
  @Endpoint({
    summary: 'Bank accounts, with what the books and the bank say each holds and how many lines are left to match',
    access: VIEW,
    risk: 'read',
    returns: z.array(bankAccountView),
  })
  list(@CurrentStaff() staff: Staff) {
    return this.service.list(staff.storeId);
  }

  @Get('accounts/:id')
  @Endpoint({ summary: 'One bank account', access: VIEW, risk: 'read', returns: bankAccountView })
  one(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.one(staff.storeId, id);
  }

  @Post('accounts')
  @Endpoint({
    summary:
      'Add a bank account: one bank or cash account of the chart (accountId), or a new one added to the chart for it',
    access: ACCOUNTS,
    risk: 'change',
    body: bankAccountInput,
    returns: bankAccountView,
    status: 201,
  })
  add(@CurrentStaff() staff: Staff, @Input('body') body: z.output<typeof bankAccountInput>) {
    return this.service.add(staff, body);
  }

  @Patch('accounts/:id')
  @Endpoint({
    summary: 'Rename a bank account, or archive one no longer used',
    access: ACCOUNTS,
    risk: 'change',
    body: bankAccountChange,
    returns: bankAccountView,
  })
  change(
    @CurrentStaff() staff: Staff,
    @Param('id', ParseUUIDPipe) id: string,
    @Input('body') body: z.output<typeof bankAccountChange>,
  ) {
    return this.service.change(staff, id, body);
  }

  @Post('accounts/:id/uploads')
  @Endpoint({
    summary:
      "Send a bank statement as a CSV file, the file itself (Content-Type text/csv, at most 2 MB). Gives a preview, read the way this account's last file was, or a first guess",
    access: IMPORT,
    risk: 'change',
    upload: { maxBytes: MOST_BYTES },
    query: uploadQuery,
    returns: previewView,
    status: 201,
  })
  async upload(
    @CurrentStaff() staff: Staff,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() request: CommerceRequest,
    @Input('query') query: z.output<typeof uploadQuery>,
  ) {
    const body = await readUpload(request, MOST_BYTES, 'A statement file');
    return this.service.upload(staff, id, query.name, body);
  }

  @Post('accounts/:id/uploads/text')
  @Endpoint({
    summary: "Send a bank statement's CSV text (up to 250,000 characters). Gives a preview, as for a file",
    access: IMPORT,
    risk: 'change',
    body: uploadText,
    returns: previewView,
    status: 201,
  })
  uploadText(
    @CurrentStaff() staff: Staff,
    @Param('id', ParseUUIDPipe) id: string,
    @Input('body') body: z.output<typeof uploadText>,
  ) {
    return this.service.upload(staff, id, body.fileName, new TextEncoder().encode(body.text));
  }

  @Post('uploads/:uploadId/preview')
  @Endpoint({
    summary: 'Read a sent file again, with mapping saying which column holds what',
    access: IMPORT,
    risk: 'read',
    body: previewInput,
    returns: previewView,
  })
  @HttpCode(200)
  preview(
    @CurrentStaff() staff: Staff,
    @Param('uploadId', ParseUUIDPipe) uploadId: string,
    @Input('body') body: z.output<typeof previewInput>,
  ) {
    return this.service.preview(staff.storeId, uploadId, body.mapping);
  }

  @Post('uploads/:uploadId/import')
  @Endpoint({
    summary:
      'Import the lines of a sent file new to the account. Lines imported before are skipped; rows that cannot be read stop it, unless skipProblems',
    access: IMPORT,
    risk: 'change',
    body: importInput,
    returns: statementView,
    status: 201,
  })
  import(
    @CurrentStaff() staff: Staff,
    @Param('uploadId', ParseUUIDPipe) uploadId: string,
    @Input('body') body: z.output<typeof importInput>,
  ) {
    return this.service.import(staff, uploadId, body);
  }

  @Get('accounts/:id/statements')
  @Endpoint({
    summary: 'The statements imported, newest first',
    access: VIEW,
    risk: 'read',
    returns: z.array(statementView),
  })
  statements(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.statements(staff.storeId, id);
  }

  @Delete('statements/:id')
  @Endpoint({
    summary: 'Take back an import whose lines are all unmatched, to import it again read another way',
    access: IMPORT,
    risk: 'final',
  })
  removeStatement(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.removeStatement(staff, id);
  }
}

@ApiTags('Banking')
@Controller('stores/:storeId/banking')
export class MatchingController {
  constructor(@Inject(MatchingService) private readonly service: MatchingService) {}

  @Get('accounts/:id/lines')
  @Endpoint({
    summary:
      'Statement lines: state open (oldest first, with what each could be matched to) or matched (newest first, with what each is matched to)',
    access: VIEW,
    risk: 'read',
    query: lineQuery,
    returns: pageOf(lineView),
  })
  lines(
    @CurrentStaff() staff: Staff,
    @Param('id', ParseUUIDPipe) id: string,
    @Input('query') query: z.output<typeof lineQuery>,
  ) {
    return this.service.lines(staff.storeId, id, query);
  }

  @Get('accounts/:id/ledger-lines')
  @Endpoint({
    summary: 'Lines in the books on the bank account that no statement line is matched to, newest first',
    access: VIEW,
    risk: 'read',
    query: ledgerQuery,
    returns: z.array(ledgerLineView),
  })
  ledgerLines(
    @CurrentStaff() staff: Staff,
    @Param('id', ParseUUIDPipe) id: string,
    @Input('query') query: z.output<typeof ledgerQuery>,
  ) {
    return this.service.ledgerLines(staff.storeId, id, query);
  }

  @Get('lines/:id')
  @Endpoint({ summary: 'One statement line', access: VIEW, risk: 'read', returns: lineView })
  line(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.line(staff.storeId, id);
  }

  @Post('lines/:id/match')
  @Endpoint({
    summary:
      'Match a statement line to lines in the books (ledger), payments of invoices or bills (document), money paid in advance (advance) or other accounts (account). They must add up to the line',
    access: MATCH,
    risk: 'money',
    body: matchInput,
    returns: lineView,
  })
  @HttpCode(200)
  match(
    @CurrentStaff() staff: Staff,
    @Param('id', ParseUUIDPipe) id: string,
    @Input('body') body: z.output<typeof matchInput>,
  ) {
    return this.service.match(staff, id, body);
  }

  @Post('lines/match')
  @Endpoint({
    summary: 'Match many statement lines at once, such as the sure suggestions a person looked at. Each on its own',
    access: MATCH,
    risk: 'money',
    body: matchManyInput,
    returns: matchManyView,
  })
  @HttpCode(200)
  matchMany(@CurrentStaff() staff: Staff, @Input('body') body: z.output<typeof matchManyInput>) {
    return this.service.matchMany(staff, body);
  }

  @Post('lines/:id/unmatch')
  @Endpoint({
    summary: 'Unmatch a statement line: payments, advances and entries the match made are cancelled or reversed today',
    access: MATCH,
    risk: 'money',
    returns: lineView,
  })
  @HttpCode(200)
  unmatch(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.unmatch(staff, id);
  }

  @Get('rules')
  @Endpoint({
    summary: 'Rules: lines whose description has some words get a suggestion to post them to an account',
    access: VIEW,
    risk: 'read',
    returns: z.array(ruleView),
  })
  rules(@CurrentStaff() staff: Staff) {
    return this.service.rules(staff.storeId);
  }

  @Post('rules')
  @Endpoint({ summary: 'Add a rule', access: MATCH, risk: 'change', body: ruleInput, returns: ruleView, status: 201 })
  addRule(@CurrentStaff() staff: Staff, @Input('body') body: z.output<typeof ruleInput>) {
    return this.service.addRule(staff, body);
  }

  @Patch('rules/:id')
  @Endpoint({ summary: 'Change a rule', access: MATCH, risk: 'change', body: ruleChange, returns: ruleView })
  changeRule(
    @CurrentStaff() staff: Staff,
    @Param('id', ParseUUIDPipe) id: string,
    @Input('body') body: z.output<typeof ruleChange>,
  ) {
    return this.service.changeRule(staff, id, body);
  }

  @Delete('rules/:id')
  @Endpoint({ summary: 'Delete a rule', access: MATCH, risk: 'final' })
  removeRule(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.removeRule(staff, id);
  }
}
