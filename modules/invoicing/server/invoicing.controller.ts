import { CurrentStaff, Endpoint, Input, listQuery, pageOf, type Staff } from '@commerce/core';
import {
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Res,
  type Type,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { advanceCancel, advanceInput, advanceQuery, AdvancesService, advanceView } from './advances.service.js';
import {
  billChange,
  billInput,
  creditUseInput,
  dateInput,
  DocumentsService,
  documentQuery,
  documentRow,
  documentView,
  invoiceChange,
  invoiceInput,
  paymentInput,
} from './documents.service.js';
import { registrationInput, registrationView, TaxRegistrationService, usualInput } from './registration.js';
import {
  customerChoice,
  customerTaxInput,
  PartiesService,
  supplierChange,
  supplierInput,
  supplierQuery,
  supplierView,
  taxChange,
  taxInput,
  taxView,
} from './parties.service.js';
import type { Side } from './tables.js';

const VIEW = { permission: 'invoicing.view' };
const SALES = { permission: 'invoicing.sales' };
const PURCHASES = { permission: 'invoicing.purchases' };
const TAXES = { permission: 'invoicing.taxes' };

const pdfQuery = z.object({ language: z.enum(['en', 'ar']).default('en') });

/**
 * The same endpoints for each side: `invoicing/invoices` (invoices and credit notes, to customers) and
 * `invoicing/bills` (bills and supplier credits, from suppliers). Each side has its own permission to change.
 */
function documentsController(side: Side): Type<unknown> {
  const sales = side === 'sales';
  const path = sales ? 'invoices' : 'bills';
  const what = sales ? 'invoice or credit note' : 'bill or supplier credit';
  const CHANGE = sales ? SALES : PURCHASES;
  const input = sales ? invoiceInput : billInput;
  const change = sales ? invoiceChange : billChange;
  type In = { customerId?: string; supplierId?: string };
  const partyOf = <T extends In>({ customerId, supplierId, ...rest }: T) => ({
    ...rest,
    ...((customerId ?? supplierId) ? { partyId: (customerId ?? supplierId)! } : {}),
  });

  @ApiTags(sales ? 'Invoices' : 'Bills')
  @Controller(`stores/:storeId/invoicing/${path}`)
  class DocumentsController {
    constructor(@Inject(DocumentsService) readonly service: DocumentsService) {}

    @Get()
    @Endpoint({
      summary: sales
        ? 'Invoices and credit notes, latest date first. Search looks at the number, reference and customer; state is draft, unpaid, partly_paid, paid, overdue, cancelled or open'
        : 'Bills and supplier credits, latest date first. Search looks at the number, reference and supplier; state is draft, unpaid, partly_paid, paid, overdue, cancelled or open',
      access: VIEW,
      risk: 'read',
      query: documentQuery,
      returns: pageOf(documentRow),
    })
    list(@CurrentStaff() staff: Staff, @Input('query') query: z.output<typeof documentQuery>) {
      return this.service.list(staff.storeId, side, query);
    }

    @Get(':id')
    @Endpoint({
      summary: `One ${what} with its lines, tax, payments and credits`,
      access: VIEW,
      risk: 'read',
      returns: documentView,
    })
    read(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
      return this.service.read(staff.storeId, side, id);
    }

    @Get(':id/pdf')
    @Endpoint({
      summary: `The ${what} as a PDF, in English or Arabic, kept in Activity`,
      access: VIEW,
      risk: 'read',
      query: pdfQuery,
      peopleOnly: true,
    })
    async pdf(
      @CurrentStaff() staff: Staff,
      @Param('id', ParseUUIDPipe) id: string,
      @Input('query') query: z.output<typeof pdfQuery>,
      @Res() response: Response,
    ) {
      const { name, body } = await this.service.pdf(staff, side, id, query.language);
      response
        .status(200)
        .setHeader('content-type', 'application/pdf')
        .setHeader('content-disposition', `attachment; filename="${name.replace(/[^a-z0-9.-]+/gi, '-')}.pdf"`)
        .setHeader('cache-control', 'no-store')
        .send(body);
    }

    @Post()
    @Endpoint({
      summary: sales
        ? 'Write a draft invoice or credit note to a customer. Nothing is owed until it is posted'
        : 'Write a draft bill or supplier credit from a supplier. Nothing is owed until it is posted',
      access: CHANGE,
      risk: 'change',
      body: input,
      returns: documentView,
      status: 201,
    })
    draft(
      @CurrentStaff() staff: Staff,
      @Input('body') body: z.output<typeof invoiceInput> | z.output<typeof billInput>,
    ) {
      return this.service.draft(staff, side, partyOf(body as In & typeof body) as never);
    }

    @Patch(':id')
    @Endpoint({
      summary: `Change a draft ${what}; lines replaces all its lines`,
      access: CHANGE,
      risk: 'change',
      body: change,
      returns: documentView,
    })
    change(
      @CurrentStaff() staff: Staff,
      @Param('id', ParseUUIDPipe) id: string,
      @Input('body') body: z.output<typeof invoiceChange> | z.output<typeof billChange>,
    ) {
      return this.service.change(staff, side, id, partyOf(body as In & typeof body) as never);
    }

    @Delete(':id')
    @Endpoint({ summary: `Delete a draft ${what}`, access: CHANGE, risk: 'final' })
    remove(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
      return this.service.remove(staff, side, id);
    }

    @Post(':id/post')
    @Endpoint({
      summary: `Post a draft ${what}: it gets its number and its ledger entry, and from then on it is owed`,
      access: CHANGE,
      risk: 'money',
      returns: documentView,
    })
    post(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
      return this.service.post(staff, side, id);
    }

    @Post(':id/cancel')
    @Endpoint({
      summary: `Cancel a posted ${what} with nothing paid or credited against it: its entry is reversed on date (today when left out)`,
      access: CHANGE,
      risk: 'final',
      body: dateInput,
      returns: documentView,
    })
    cancel(
      @CurrentStaff() staff: Staff,
      @Param('id', ParseUUIDPipe) id: string,
      @Input('body') body: z.output<typeof dateInput>,
    ) {
      return this.service.cancel(staff, side, id, body);
    }

    @Post(':id/credit')
    @Endpoint({
      summary: sales
        ? 'Start a draft credit note against a posted invoice, with its lines, to change before posting'
        : 'Start a draft supplier credit against a posted bill, with its lines, to change before posting',
      access: CHANGE,
      risk: 'change',
      returns: documentView,
      status: 201,
    })
    credit(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
      return this.service.creditFor(staff, side, id);
    }

    @Post(':id/payments')
    @Endpoint({
      summary: sales
        ? 'Record money received for a posted invoice, or paid back for a credit note, through a bank or cash account'
        : 'Record money paid for a posted bill, or received back for a supplier credit, through a bank or cash account',
      access: CHANGE,
      risk: 'money',
      body: paymentInput,
      returns: documentView,
      status: 201,
    })
    pay(
      @CurrentStaff() staff: Staff,
      @Param('id', ParseUUIDPipe) id: string,
      @Input('body') body: z.output<typeof paymentInput>,
    ) {
      return this.service.pay(staff, side, id, body);
    }

    @Post(':id/payments/:paymentId/cancel')
    @Endpoint({
      summary: 'Cancel a payment recorded by mistake: its entry is reversed on date (today when left out)',
      access: CHANGE,
      risk: 'money',
      body: dateInput,
      returns: documentView,
    })
    cancelPayment(
      @CurrentStaff() staff: Staff,
      @Param('id', ParseUUIDPipe) id: string,
      @Param('paymentId', ParseUUIDPipe) paymentId: string,
      @Input('body') body: z.output<typeof dateInput>,
    ) {
      return this.service.cancelPayment(staff, side, id, paymentId, body);
    }

    @Post(':id/credits')
    @Endpoint({
      summary: sales
        ? 'Take a posted credit note, or money paid in advance, of the same customer off this invoice'
        : 'Take a posted supplier credit, or money paid in advance, of the same supplier off this bill',
      access: CHANGE,
      risk: 'money',
      body: creditUseInput,
      returns: documentView,
      status: 201,
    })
    useCredit(
      @CurrentStaff() staff: Staff,
      @Param('id', ParseUUIDPipe) id: string,
      @Input('body') body: z.output<typeof creditUseInput>,
    ) {
      return this.service.useCredit(staff, side, id, body);
    }

    @Delete(':id/credits/:useId')
    @Endpoint({
      summary: 'Put a credit back: the document is owed again and the credit can be used elsewhere',
      access: CHANGE,
      risk: 'money',
      returns: documentView,
    })
    removeCreditUse(
      @CurrentStaff() staff: Staff,
      @Param('id', ParseUUIDPipe) id: string,
      @Param('useId', ParseUUIDPipe) useId: string,
    ) {
      return this.service.removeCreditUse(staff, side, id, useId);
    }
  }
  // Named for its side in errors and logs.
  Object.defineProperty(DocumentsController, 'name', { value: sales ? 'InvoicesController' : 'BillsController' });
  return DocumentsController;
}

export const InvoicesController = documentsController('sales');
export const BillsController = documentsController('purchases');

/**
 * Money paid before there is an invoice or bill: `invoicing/customer-advances` (received from customers) and
 * `invoicing/supplier-advances` (paid to suppliers).
 */
function advancesController(side: Side): Type<unknown> {
  const sales = side === 'sales';
  const CHANGE = sales ? SALES : PURCHASES;

  @ApiTags(sales ? 'Invoices' : 'Bills')
  @Controller(`stores/:storeId/invoicing/${sales ? 'customer' : 'supplier'}-advances`)
  class AdvancesController {
    constructor(@Inject(AdvancesService) readonly service: AdvancesService) {}

    @Get()
    @Endpoint({
      summary: sales
        ? 'Money customers paid in advance, newest first; state open for what is left to use'
        : 'Money paid to suppliers in advance, newest first; state open for what is left to use',
      access: VIEW,
      risk: 'read',
      query: advanceQuery,
      returns: pageOf(advanceView),
    })
    list(@CurrentStaff() staff: Staff, @Input('query') query: z.output<typeof advanceQuery>) {
      return this.service.list(staff.storeId, side, query);
    }

    @Get(':id')
    @Endpoint({
      summary: sales
        ? 'One advance a customer paid, with the invoices it was used on'
        : 'One advance paid to a supplier, with the bills it was used on',
      access: VIEW,
      risk: 'read',
      returns: advanceView,
    })
    one(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
      return this.service.one(staff.storeId, side, id);
    }

    @Post()
    @Endpoint({
      summary: sales
        ? 'Record money a customer paid before there is an invoice, through a bank or cash account. It is used on their invoices later'
        : 'Record money paid to a supplier before there is a bill, through a bank or cash account. It is used on their bills later',
      access: CHANGE,
      risk: 'money',
      body: advanceInput,
      returns: advanceView,
      status: 201,
    })
    record(@CurrentStaff() staff: Staff, @Input('body') body: z.output<typeof advanceInput>) {
      return this.service.record(staff, side, body);
    }

    @Post(':id/cancel')
    @Endpoint({
      summary:
        'Cancel an advance recorded by mistake and not used: its entry is reversed on date (today when left out)',
      access: CHANGE,
      risk: 'final',
      body: advanceCancel,
      returns: advanceView,
    })
    cancel(
      @CurrentStaff() staff: Staff,
      @Param('id', ParseUUIDPipe) id: string,
      @Input('body') body: z.output<typeof advanceCancel>,
    ) {
      return this.service.cancel(staff, side, id, body);
    }
  }
  Object.defineProperty(AdvancesController, 'name', {
    value: sales ? 'CustomerAdvancesController' : 'SupplierAdvancesController',
  });
  return AdvancesController;
}

export const CustomerAdvancesController = advancesController('sales');
export const SupplierAdvancesController = advancesController('purchases');

@ApiTags('Invoicing')
@Controller('stores/:storeId/invoicing')
export class PartiesController {
  constructor(@Inject(PartiesService) private readonly service: PartiesService) {}

  @Get('suppliers')
  @Endpoint({
    summary: 'Suppliers, newest first. Search looks at name, email and phone',
    access: VIEW,
    risk: 'read',
    query: supplierQuery,
    returns: pageOf(supplierView),
  })
  suppliers(@CurrentStaff() staff: Staff, @Input('query') query: z.output<typeof supplierQuery>) {
    return this.service.suppliers(staff.storeId, query);
  }

  @Get('suppliers/:id')
  @Endpoint({ summary: 'One supplier', access: VIEW, risk: 'read', returns: supplierView })
  supplier(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.supplier(staff.storeId, id);
  }

  @Post('suppliers')
  @Endpoint({
    summary: 'Add a supplier',
    access: PURCHASES,
    risk: 'change',
    body: supplierInput,
    returns: supplierView,
    status: 201,
  })
  addSupplier(@CurrentStaff() staff: Staff, @Input('body') body: z.output<typeof supplierInput>) {
    return this.service.addSupplier(staff, body);
  }

  @Patch('suppliers/:id')
  @Endpoint({
    summary: 'Change a supplier, or archive one no longer bought from',
    access: PURCHASES,
    risk: 'change',
    body: supplierChange,
    returns: supplierView,
  })
  changeSupplier(
    @CurrentStaff() staff: Staff,
    @Param('id', ParseUUIDPipe) id: string,
    @Input('body') body: z.output<typeof supplierChange>,
  ) {
    return this.service.changeSupplier(staff, id, body);
  }

  @Get('customers')
  @Endpoint({
    summary: 'Customers an invoice can be made out to, newest first. Search looks at name, email and phone',
    access: SALES,
    risk: 'read',
    query: listQuery,
    returns: pageOf(customerChoice),
  })
  customers(@CurrentStaff() staff: Staff, @Input('query') query: z.output<typeof listQuery>) {
    return this.service.customers(staff.storeId, query);
  }

  @Patch('customers/:id/tax')
  @Endpoint({
    summary:
      "Set a customer's tax number and, in India, their state, as a tax invoice shows them. The number is checked against the customer's country",
    access: SALES,
    risk: 'change',
    body: customerTaxInput,
    returns: customerChoice,
  })
  customerTax(
    @CurrentStaff() staff: Staff,
    @Param('id', ParseUUIDPipe) id: string,
    @Input('body') body: z.output<typeof customerTaxInput>,
  ) {
    return this.service.customerTax(staff, id, body);
  }

  @Get('taxes')
  @Endpoint({ summary: 'The tax rates lines can carry', access: VIEW, risk: 'read', returns: z.array(taxView) })
  taxes(@CurrentStaff() staff: Staff) {
    return this.service.taxes(staff.storeId);
  }

  @Post('taxes')
  @Endpoint({
    summary: 'Add a tax rate, in one part or more, each with the accounts its tax goes to',
    access: TAXES,
    risk: 'change',
    body: taxInput,
    returns: taxView,
    status: 201,
  })
  addTax(@CurrentStaff() staff: Staff, @Input('body') body: z.output<typeof taxInput>) {
    return this.service.addTax(staff, body);
  }

  @Patch('taxes/:id')
  @Endpoint({
    summary: 'Change or archive a tax rate. Posted documents keep the tax they were posted with',
    access: TAXES,
    risk: 'change',
    body: taxChange,
    returns: taxView,
  })
  changeTax(
    @CurrentStaff() staff: Staff,
    @Param('id', ParseUUIDPipe) id: string,
    @Input('body') body: z.output<typeof taxChange>,
  ) {
    return this.service.changeTax(staff, id, body);
  }
}

@ApiTags('Invoicing')
@Controller('stores/:storeId/invoicing/tax-registration')
export class TaxRegistrationController {
  constructor(@Inject(TaxRegistrationService) private readonly service: TaxRegistrationService) {}

  @Get()
  @Endpoint({
    summary:
      "The store's tax registration (TRN, VAT number or GSTIN, emirate or state, and its tax periods), and the return its country files",
    access: VIEW,
    risk: 'read',
    returns: registrationView,
  })
  read(@CurrentStaff() staff: Staff) {
    return this.service.read(staff.storeId);
  }

  @Put()
  @Endpoint({
    summary:
      'Save the tax registration. From its first day, invoices are tax invoices and every line needs a tax rate. Once a return is filed, the periods stay as they are',
    access: TAXES,
    risk: 'change',
    body: registrationInput,
    returns: registrationView,
  })
  save(@CurrentStaff() staff: Staff, @Input('body') body: z.output<typeof registrationInput>) {
    return this.service.save(staff, body);
  }

  @Post('usual-rates')
  @Endpoint({
    summary:
      'Add the tax rates a store of its country usually needs, skipping any it has by name. In India, name the GST rates charged, such as [5, 18]',
    access: TAXES,
    risk: 'change',
    body: usualInput,
    returns: z.array(taxView),
    status: 201,
  })
  usual(@CurrentStaff() staff: Staff, @Input('body') body: z.output<typeof usualInput>) {
    return this.service.usual(staff, body);
  }
}
