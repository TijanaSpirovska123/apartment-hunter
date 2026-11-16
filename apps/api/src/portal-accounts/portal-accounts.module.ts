import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PortalAccountsController } from './portal-accounts.controller.js';
import { PortalAccountsService } from './portal-accounts.service.js';

@Module({
  imports: [AuthModule],
  controllers: [PortalAccountsController],
  providers: [PortalAccountsService],
})
export class PortalAccountsModule {}
