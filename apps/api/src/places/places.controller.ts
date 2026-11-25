import { Controller, Get, Module, Query } from '@nestjs/common';
import { searchPlaces, townsWithin, type NearbyTown, type Place } from '@apartment-hunter/shared/geo';
import { z } from 'zod';
import { AuthModule } from '../auth/auth.module.js';

const querySchema = z.object({ q: z.string().max(80).default('') });

const nearbySchema = z.object({
  lat: z.coerce.number().min(47).max(55.2),
  lng: z.coerce.number().min(5.5).max(15.5),
  radiusKm: z.coerce.number().int().min(1).max(200),
});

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

  /** The towns (with their postcodes) inside a search's radius, nearest first: the "only these towns" lists. */
  @Get('nearby')
  nearby(@Query({ schema: nearbySchema }) query: z.output<typeof nearbySchema>): NearbyTown[] {
    return townsWithin(query, query.radiusKm);
  }
}

@Module({ imports: [AuthModule], controllers: [PlacesController] })
export class PlacesModule {}
