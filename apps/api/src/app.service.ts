import { Injectable } from '@nestjs/common';
import { PORTALS, type Portal } from '@apartment-hunter/shared';

export interface HealthResponse {
  status: 'ok';
  portals: readonly Portal[];
}

@Injectable()
export class AppService {
  getHealth(): HealthResponse {
    return { status: 'ok', portals: PORTALS };
  }
}
