// F1.7: place data and URL building. A separate entry point (`@apartment-hunter/shared/geo`) because it reads the
// bundled data files with node:fs; the main entry point stays free of Node APIs.
export * from './places.js';
export * from './sources.js';
