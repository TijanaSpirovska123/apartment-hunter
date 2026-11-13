import { Controller, Get } from '@nestjs/common';
import { AppService, type HealthResponse } from './app.service.js';
import { Public } from './auth/public.decorator.js';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  /** Public for uptime checks; returns nothing private. */
  @Public()
  @Get('health')
  getHealth(): HealthResponse {
    return this.appService.getHealth();
  }
}
