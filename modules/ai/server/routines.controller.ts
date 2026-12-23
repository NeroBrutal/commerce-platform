import { CurrentStaff, Endpoint, Input, pageOf, type Staff } from '@commerce/core';
import { Controller, Delete, Get, Inject, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  routineInput,
  RoutinesService,
  routinesView,
  runsQuery,
  runSummary,
  runView,
  type RoutineInput,
} from './routines.service.js';

// Routines make agent keys and spend the store's AI account: for people only, never for an agent.
const ROUTINES = { permission: 'ai.routines' };

@ApiTags('AI')
@Controller('stores/:storeId/ai/routines')
export class RoutinesController {
  constructor(@Inject(RoutinesService) private readonly routines: RoutinesService) {}

  @Get()
  @Endpoint({
    summary: "The store's routines, the roles one can have, and what can start one",
    access: ROUTINES,
    risk: 'read',
    peopleOnly: true,
    returns: routinesView,
  })
  list(@CurrentStaff() staff: Staff) {
    return this.routines.list(staff);
  }

  @Post()
  @Endpoint({
    summary: 'Make a routine: instructions the AI carries out on its own, on a schedule or when something happens',
    access: ROUTINES,
    risk: 'change',
    peopleOnly: true,
    body: routineInput,
    returns: z.object({ id: z.string() }),
    status: 201,
  })
  make(@CurrentStaff() staff: Staff, @Input('body') input: RoutineInput) {
    return this.routines.make(staff, input);
  }

  @Put(':id')
  @Endpoint({
    summary: 'Change a routine, or pause it. A new role gives it a new key, and the old one stops',
    access: ROUTINES,
    risk: 'change',
    peopleOnly: true,
    body: routineInput,
  })
  change(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string, @Input('body') input: RoutineInput) {
    return this.routines.change(staff, id, input);
  }

  @Delete(':id')
  @Endpoint({
    summary: 'Remove a routine and its runs. Its key stops at once',
    access: ROUTINES,
    risk: 'final',
    peopleOnly: true,
  })
  remove(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.routines.remove(staff, id);
  }

  @Post(':id/run')
  @Endpoint({
    summary: 'Run a routine now, to try it',
    access: ROUTINES,
    risk: 'change',
    peopleOnly: true,
    returns: runSummary,
    status: 201,
  })
  runNow(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.routines.runNow(staff, id);
  }

  @Get(':id/runs')
  @Endpoint({
    summary: "A routine's runs, newest first",
    access: ROUTINES,
    risk: 'read',
    peopleOnly: true,
    query: runsQuery,
    returns: pageOf(runSummary),
  })
  runs(
    @CurrentStaff() staff: Staff,
    @Param('id', ParseUUIDPipe) id: string,
    @Input('query') query: z.output<typeof runsQuery>,
  ) {
    return this.routines.runs(staff, id, query);
  }

  @Get('runs/:runId')
  @Endpoint({
    summary: 'One run: why it ran, the tools it used, and its report',
    access: ROUTINES,
    risk: 'read',
    peopleOnly: true,
    returns: runView,
  })
  run(@CurrentStaff() staff: Staff, @Param('runId', ParseUUIDPipe) runId: string) {
    return this.routines.run(staff, runId);
  }
}
