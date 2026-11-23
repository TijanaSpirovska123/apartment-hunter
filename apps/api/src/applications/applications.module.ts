import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ProfileModule } from '../profile/profile.module.js';
import { ApplicationsController } from './applications.controller.js';
import { ApplicationsService } from './applications.service.js';
import { SendingController } from './sending.controller.js';

@Module({
  imports: [AuthModule, ProfileModule],
  controllers: [ApplicationsController, SendingController],
  providers: [ApplicationsService],
})
export class ApplicationsModule {}
