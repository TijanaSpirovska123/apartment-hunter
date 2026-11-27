import { Module, StandardSchemaValidationPipe } from '@nestjs/common';
import { APP_PIPE } from '@nestjs/core';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { ApplicationsModule } from './applications/applications.module.js';
import { AuthModule } from './auth/auth.module.js';
import { MessageAssistModule } from './message-assist/message-assist.module.js';
import { FavoritesModule } from './favorites/favorites.module.js';
import { MatchesModule } from './matches/matches.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { PortalAccountsModule } from './portal-accounts/portal-accounts.module.js';
import { PlacesModule } from './places/places.controller.js';
import { PortalUrlsModule } from './portal-urls/portal-urls.module.js';
import { ProfileModule } from './profile/profile.module.js';
import { SearchesModule } from './searches/searches.module.js';

@Module({
  imports: [AuthModule, ProfileModule, SearchesModule, PortalAccountsModule, PortalUrlsModule, PlacesModule, NotificationsModule, MatchesModule, FavoritesModule, ApplicationsModule, MessageAssistModule],
  controllers: [AppController],
  providers: [AppService, { provide: APP_PIPE, useClass: StandardSchemaValidationPipe }],
})
export class AppModule {}
