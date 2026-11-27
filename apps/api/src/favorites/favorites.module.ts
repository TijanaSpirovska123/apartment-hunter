import { Body, Controller, Delete, Get, HttpCode, Module, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { z } from 'zod';
import { AuthModule } from '../auth/auth.module.js';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator.js';
import { FavoritesService, type FavoriteDto } from './favorites.service.js';

const addSchema = z.object({ listingId: z.uuid() });

/** F6.2: the Favorites page (replaces Matches) and ★ in the bell. */
@Controller('favorites')
export class FavoritesController {
  constructor(private readonly favorites: FavoritesService) {}

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<FavoriteDto[]> {
    return this.favorites.list(user.id);
  }

  /** Stars a flat and takes it out of the bell. */
  @Post()
  @HttpCode(200)
  add(@CurrentUser() user: AuthUser, @Body({ schema: addSchema }) body: z.output<typeof addSchema>): Promise<FavoriteDto> {
    return this.favorites.add(user.id, body.listingId);
  }

  @Delete(':listingId')
  @HttpCode(204)
  remove(@CurrentUser() user: AuthUser, @Param('listingId', ParseUUIDPipe) listingId: string): Promise<void> {
    return this.favorites.remove(user.id, listingId);
  }
}

@Module({
  imports: [AuthModule],
  controllers: [FavoritesController],
  providers: [FavoritesService],
})
export class FavoritesModule {}
