import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator.js';
import { MatchesService, type MatchDto } from './matches.service.js';

const querySchema = z.object({
  searchId: z.uuid().optional(),
  /** `true` also lists flats no search notified. */
  all: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

/** F3.5: the Matches page. Skip / Open go through the flat's bell entry (/api/notifications/:id/action). */
@Controller('matches')
export class MatchesController {
  constructor(private readonly matches: MatchesService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query({ schema: querySchema }) query: z.output<typeof querySchema>): Promise<MatchDto[]> {
    return this.matches.list(user.id, { searchId: query.searchId, includeFiltered: query.all });
  }
}
