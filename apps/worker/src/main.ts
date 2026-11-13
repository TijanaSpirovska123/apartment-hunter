import { startupMessage } from './startup.js';

console.log(`[worker] ${startupMessage()}`);

// Keep the process alive until stopped; pg-boss will own the event loop from F2.1 on.
const keepAlive = setInterval(() => {}, 60_000);

function shutdown(signal: string): void {
  console.log(`[worker] ${signal} received, shutting down`);
  clearInterval(keepAlive);
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
