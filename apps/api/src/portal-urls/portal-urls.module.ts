import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PortalUrlsController } from './portal-urls.controller.js';
import { PortalUrlsService } from './portal-urls.service.js';

@Module({
  imports: [AuthModule],
  controllers: [PortalUrlsController],
  providers: [PortalUrlsService],
})
export class PortalUrlsModule {}
