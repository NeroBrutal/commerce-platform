import { CurrentStaff, Endpoint, Input, invalid, type Staff } from '@commerce/core';
import { Controller, Delete, Get, Inject, Param, ParseUUIDPipe, Post, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import {
  adjustmentInput,
  boxDocument,
  fileInput,
  periodParam,
  periodView,
  ReturnsService,
  returnView,
} from './returns.service.js';

const VIEW = { permission: 'tax.view' };
const FILE = { permission: 'tax.file' };

const boxQuery = z.object({ box: z.string().trim().min(1).max(20) });
const fileQuery = z.object({ language: z.enum(['en', 'ar']).default('en') });

/** A period is named by its first day, as `2026-10-01`. */
function periodOf(value: string) {
  const parsed = periodParam.safeParse(value);
  if (!parsed.success) throw invalid({ startsOn: 'Name the period by its first day, as 2026-10-01' });
  return parsed.data;
}

@ApiTags('Tax')
@Controller('stores/:storeId/tax/returns')
export class TaxReturnsController {
  constructor(@Inject(ReturnsService) private readonly service: ReturnsService) {}

  @Get()
  @Endpoint({
    summary:
      "The store's tax periods from its registration, latest first: each filed, due (ended, not filed) or open, with what it comes to and, in the UAE, the last day to file",
    access: VIEW,
    risk: 'read',
    returns: z.array(periodView),
  })
  list(@CurrentStaff() staff: Staff) {
    return this.service.periods(staff.storeId);
  }

  @Get(':startsOn')
  @Endpoint({
    summary:
      "One period's return, box by box as the authority's form has them (VAT 201, ZATCA's VAT return or GSTR-3B), worked out from posted invoices and bills, with its adjustments and what stops it being filed",
    access: VIEW,
    risk: 'read',
    returns: returnView,
  })
  read(@CurrentStaff() staff: Staff, @Param('startsOn') startsOn: string) {
    return this.service.read(staff.storeId, periodOf(startsOn));
  }

  @Get(':startsOn/documents')
  @Endpoint({
    summary: 'The invoices and bills behind one box of a return, each with what it puts into the box',
    access: VIEW,
    risk: 'read',
    query: boxQuery,
    returns: z.array(boxDocument),
  })
  documents(
    @CurrentStaff() staff: Staff,
    @Param('startsOn') startsOn: string,
    @Input('query') query: z.output<typeof boxQuery>,
  ) {
    return this.service.documents(staff.storeId, periodOf(startsOn), query.box);
  }

  @Post(':startsOn/adjustments')
  @Endpoint({
    summary:
      'Add an adjustment to a box of an open return, in the smallest unit of the currency, with a note saying why. Only the boxes the form lets you adjust take one',
    access: FILE,
    risk: 'change',
    body: adjustmentInput,
    returns: returnView,
    status: 201,
  })
  adjust(
    @CurrentStaff() staff: Staff,
    @Param('startsOn') startsOn: string,
    @Input('body') body: z.output<typeof adjustmentInput>,
  ) {
    return this.service.adjust(staff, periodOf(startsOn), body);
  }

  @Delete(':startsOn/adjustments/:id')
  @Endpoint({
    summary: 'Take an adjustment off an open return',
    access: FILE,
    risk: 'change',
    returns: returnView,
  })
  removeAdjustment(
    @CurrentStaff() staff: Staff,
    @Param('startsOn') startsOn: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.removeAdjustment(staff, periodOf(startsOn), id);
  }

  @Post(':startsOn/file')
  @Endpoint({
    summary:
      "Mark the return filed, once it is filed with the authority: its boxes are kept as they are, the period's tax moves into what is due in one entry, and tax is locked through the period's last day. It does not file anything online",
    access: FILE,
    risk: 'final',
    body: fileInput,
    returns: returnView,
  })
  file(
    @CurrentStaff() staff: Staff,
    @Param('startsOn') startsOn: string,
    @Input('body') body: z.output<typeof fileInput>,
  ) {
    return this.service.file(staff, periodOf(startsOn), body);
  }

  @Post(':startsOn/undo')
  @Endpoint({
    summary:
      'Undo the latest filing, to correct it: its entry is reversed and tax is unlocked back to the return before it',
    access: FILE,
    risk: 'final',
    returns: returnView,
  })
  undo(@CurrentStaff() staff: Staff, @Param('startsOn') startsOn: string) {
    return this.service.undo(staff, periodOf(startsOn));
  }

  @Get(':startsOn/xlsx')
  @Endpoint({
    summary:
      'The return as an Excel workbook: its boxes, adjustments and documents, and in India the tables of GSTR-1. Kept in Activity',
    access: VIEW,
    risk: 'read',
    query: fileQuery,
    peopleOnly: true,
  })
  async workbook(
    @CurrentStaff() staff: Staff,
    @Param('startsOn') startsOn: string,
    @Input('query') query: z.output<typeof fileQuery>,
    @Res() response: Response,
  ) {
    const { name, body } = await this.service.workbook(staff, periodOf(startsOn), query.language);
    response
      .status(200)
      .setHeader('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .setHeader('content-disposition', `attachment; filename="${name.replace(/[^a-z0-9.-]+/gi, '-')}.xlsx"`)
      .setHeader('cache-control', 'no-store')
      .send(body);
  }
}
