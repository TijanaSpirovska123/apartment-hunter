import { CHECK_INTERVALS, PORTALS } from '@apartment-hunter/shared';
import { z } from 'zod';

const bound = (schema: z.ZodNumber) => schema.nullable();

/** F1.7: a postcode area's town, as picked from GET /api/places. Germany only. */
export const placeSchema = z.object({
  zip: z.string().regex(/^\d{5}$/, 'postcode must be 5 digits'),
  name: z.string().trim().min(1).max(120),
  lat: z.number().min(47).max(55.2),
  lng: z.number().min(5.5).max(15.5),
});

/** Body of POST /api/searches and PUT /api/searches/:id. */
export const searchSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    active: z.boolean(),
    minRooms: bound(z.number().min(1).max(20).multipleOf(0.5)),
    maxRooms: bound(z.number().min(1).max(20).multipleOf(0.5)),
    minM2: bound(z.int().min(1).max(1000)),
    maxM2: bound(z.int().min(1).max(1000)),
    minRentEur: bound(z.int().min(0).max(20_000)),
    maxRentEur: bound(z.int().min(0).max(20_000)),
    areaPlaces: z.array(z.string().trim().min(1).max(80)).max(50),
    areaZips: z.array(z.string().regex(/^\d{5}$/, 'postcode must be 5 digits')).max(200),
    description: z
      .string()
      .trim()
      .max(4000)
      .nullable()
      .transform((v) => (v === '' ? null : v)),
    portals: z.array(z.enum(PORTALS)).min(1).max(PORTALS.length),
    /** F1.7: the place the portal URLs are built around, and the area check's radius. */
    place: placeSchema.nullable().default(null),
    radiusKm: z.int().min(1).max(200).nullable().default(null),
    checkInterval: z.enum(CHECK_INTERVALS),
    autoApply: z.boolean(),
    minScore: z.int().min(0).max(100),
  })
  .superRefine((s, ctx) => {
    for (const [min, max] of [
      ['minRooms', 'maxRooms'],
      ['minM2', 'maxM2'],
      ['minRentEur', 'maxRentEur'],
    ] as const) {
      const lo = s[min];
      const hi = s[max];
      if (lo !== null && hi !== null && lo > hi) {
        ctx.addIssue({ code: 'custom', path: [max], message: `${max} must not be below ${min}` });
      }
    }
    if ((s.place === null) !== (s.radiusKm === null)) {
      ctx.addIssue({ code: 'custom', path: ['radiusKm'], message: 'a place needs a radius, and a radius a place' });
    }
    if (new Set(s.portals).size !== s.portals.length) {
      ctx.addIssue({ code: 'custom', path: ['portals'], message: 'each portal only once' });
    }
  })
  .transform((s) => ({
    ...s,
    portals: [...s.portals],
    areaPlaces: [...new Set(s.areaPlaces)],
    areaZips: [...new Set(s.areaZips)].sort(),
  }));

/** Body of POST /api/searches/preview-sources. */
export const previewSchema = z.object({
  portals: z.array(z.enum(PORTALS)).max(PORTALS.length),
  place: placeSchema,
  radiusKm: z.int().min(1).max(200),
});

export const activeSchema = z.object({ active: z.boolean() });
