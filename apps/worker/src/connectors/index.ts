import type { Portal, PortalConnector } from '@apartment-hunter/shared';
import { ImmonetConnector, ImmoweltConnector } from './aviv.js';
import type { BrowserSearchOptions } from './browser.js';
import { ImmoScout24Connector } from './immoscout24.js';
import { Immobilienmarkt1aConnector } from './immobilienmarkt1a.js';
import { ImmosuchmaschineConnector } from './immosuchmaschine.js';
import { KleinanzeigenConnector } from './kleinanzeigen.js';
import { OhneMaklerConnector } from './ohnemakler.js';
import { VonoviaConnector } from './vonovia.js';
import { WgGesuchtConnector } from './wggesucht.js';

export function createConnector(portal: Portal, options: BrowserSearchOptions = {}): PortalConnector {
  switch (portal) {
    case 'immoscout24':
      return new ImmoScout24Connector();
    case 'immowelt':
      return new ImmoweltConnector(options);
    case 'immonet':
      return new ImmonetConnector(options);
    case 'kleinanzeigen':
      return new KleinanzeigenConnector(options);
    case 'wggesucht':
      return new WgGesuchtConnector(options);
    case 'immosuchmaschine':
      return new ImmosuchmaschineConnector(options);
    case 'ohnemakler':
      return new OhneMaklerConnector(options);
    case 'vonovia':
      return new VonoviaConnector(options);
    case 'immobilienmarkt1a':
      return new Immobilienmarkt1aConnector(options);
  }
}
