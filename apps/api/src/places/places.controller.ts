import { Controller, Get, Module, Query } from '@nestjs/common';
import { searchPlaces, type Place } from '@apartment-hunter/shared/geo';
import { z } from 'zod';
import { AuthModule } from '../auth/auth.module.js';

const querySchema = z.object({ q: z.string().max(80).default('') });

/**
 * F1.7: German towns and postcodes for the search form's place field, from the bundled postcode data (GeoNames,
 * CC BY 4.0). Nothing is sent to an outside service. Signed-in users only (global auth guard).
 */
@Controller('places')
export class PlacesController {
  @Get()
  find(@Query({ schema: querySchema }) query: z.output<typeof querySchema>): Place[] {
    return searchPlaces(query.q, 10);
  }
}

@Module({ imports: [AuthModule], controllers: [PlacesController] })
export class PlacesModule {}
