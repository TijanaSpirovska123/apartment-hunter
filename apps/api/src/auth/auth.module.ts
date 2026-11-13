import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { minutes, ThrottlerModule } from '@nestjs/throttler';
import { PrismaService } from '../prisma.service.js';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';

@Module({
  // The throttler guard is bound only on sign-in / sign-up (see AuthController).
  imports: [ThrottlerModule.forRoot({ throttlers: [{ ttl: minutes(15), limit: 10 }] })],
  controllers: [AuthController],
  providers: [PrismaService, AuthService, { provide: APP_GUARD, useClass: AuthGuard }],
  exports: [PrismaService, AuthService],
})
export class AuthModule {}
