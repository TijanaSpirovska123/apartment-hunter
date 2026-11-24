import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import type { z } from 'zod';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator.js';
import { activeSchema, previewSchema, searchSchema } from './search.schema.js';
import { SearchesService, type SearchDto, type SourcesPreview } from './searches.service.js';

@Controller('searches')
export class SearchesController {
  constructor(private readonly searches: SearchesService) {}

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<SearchDto[]> {
    return this.searches.list(user.id);
  }

  /** F1.7: which URLs a place and radius would read, before saving. */
  @Post('preview-sources')
  @HttpCode(200)
  previewSources(
    @CurrentUser() user: AuthUser,
    @Body({ schema: previewSchema }) body: z.output<typeof previewSchema>,
  ): Promise<SourcesPreview> {
    return this.searches.previewSources(user.id, body.portals, body.place, body.radiusKm);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<SearchDto> {
    return this.searches.get(user.id, id);
  }

  @Post()
  create(
    @CurrentUser() user: AuthUser,
    @Body({ schema: searchSchema }) body: z.output<typeof searchSchema>,
  ): Promise<SearchDto> {
    return this.searches.create(user.id, body);
  }

  @Put(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body({ schema: searchSchema }) body: z.output<typeof searchSchema>,
  ): Promise<SearchDto> {
    return this.searches.update(user.id, id, body);
  }

  /** Pause or resume a search. */
  @Patch(':id/active')
  setActive(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body({ schema: activeSchema }) body: z.output<typeof activeSchema>,
  ): Promise<SearchDto> {
    return this.searches.setActive(user.id, id, body.active);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.searches.remove(user.id, id);
  }
}
