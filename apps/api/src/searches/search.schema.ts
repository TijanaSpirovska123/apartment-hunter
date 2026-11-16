import { CHECK_INTERVALS, isPortalSearchUrl, PORTALS, type Portal } from '@apartment-hunter/shared';
import { z } from 'zod';

const bound = (schema: z.ZodNumber) => schema.nullable();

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
    portalSearchUrls: z.partialRecord(
      z.enum(PORTALS),
      z.array(z.string().trim().min(1).max(2000)).max(10),
    ),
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
    if (new Set(s.portals).size !== s.portals.length) {
      ctx.addIssue({ code: 'custom', path: ['portals'], message: 'each portal only once' });
    }
    for (const [portal, urls] of Object.entries(s.portalSearchUrls) as [Portal, string[]][]) {
      if (!s.portals.includes(portal)) {
        ctx.addIssue({ code: 'custom', path: ['portalSearchUrls', portal], message: `${portal} is not selected` });
      }
      urls.forEach((url, i) => {
        if (!isPortalSearchUrl(portal, url)) {
          ctx.addIssue({
            code: 'custom',
            path: ['portalSearchUrls', portal, i],
            message: `not a ${portal} search URL`,
          });
        }
      });
    }
  })
  .transform((s) => ({
    ...s,
    portals: [...s.portals],
    areaPlaces: [...new Set(s.areaPlaces)],
    areaZips: [...new Set(s.areaZips)].sort(),
    // Empty URL lists are dropped, so `{ wggesucht: [] }` and `{}` store the same thing.
    portalSearchUrls: Object.fromEntries(
      Object.entries(s.portalSearchUrls).filter(([, urls]) => urls && urls.length > 0),
    ) as Partial<Record<Portal, string[]>>,
  }));

export const activeSchema = z.object({ active: z.boolean() });
