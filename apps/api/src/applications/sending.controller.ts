import { Body, Controller, Get, Put } from '@nestjs/common';
import { APPLY_PORTALS, APPLYING_PAUSED_KEY, MAX_SENDS_PER_HOUR } from '@apartment-hunter/shared';
import { z } from 'zod';
import { PrismaService } from '../prisma.service.js';

const pausedSchema = z.object({ paused: z.boolean() });

export interface SendingDto {
  /** The kill switch: true stops every send until switched back (queued ones wait). */
  paused: boolean;
  maxPerHour: number;
  /** Portals the app can send on so far. */
  portals: string[];
}

/** F4.2: the global kill switch for sending applications. */
@Controller('sending')
export class SendingController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async get(): Promise<SendingDto> {
    const row = await this.prisma.db.setting.findUnique({ where: { key: APPLYING_PAUSED_KEY } });
    return { paused: row?.value === true, maxPerHour: MAX_SENDS_PER_HOUR, portals: [...APPLY_PORTALS] };
  }

  @Put()
  async set(@Body({ schema: pausedSchema }) body: z.output<typeof pausedSchema>): Promise<SendingDto> {
    await this.prisma.db.setting.upsert({
      where: { key: APPLYING_PAUSED_KEY },
      update: { value: body.paused },
      create: { key: APPLYING_PAUSED_KEY, value: body.paused },
    });
    return this.get();
  }
}
