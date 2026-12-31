import { createApp } from './app.ts';
import { loadConfig } from './config.ts';

try {
  const cfg = loadConfig(process.env);
  const app = createApp(cfg);
  // A local proof is only reachable from this computer.
  const host = new URL(cfg.baseUrl).hostname === 'localhost' ? 'localhost' : '0.0.0.0';
  app.server.listen(cfg.port, host, () => {
    console.log(`Mort is at ${cfg.baseUrl}`);
    console.log(`Redirect URI to register in Hevy: ${cfg.oauth.redirectUri}`);
  });
} catch (e) {
  console.error(e instanceof Error ? e.message : 'Could not start');
  process.exitCode = 1;
}
