import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { SearchesController } from './searches.controller.js';
import { SearchesService } from './searches.service.js';

@Module({
  imports: [AuthModule],
  controllers: [SearchesController],
  providers: [SearchesService],
})
export class SearchesModule {}
