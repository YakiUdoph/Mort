// The same workflow tests, with Mort inside a Durable Object under `wrangler dev`.
// One limit: on Windows, Cloudflare's runtime doesn't notice a closed tab. The tab tests pass here even
// without `waitUntil`, so only the hosted version can show what a closed tab does on Cloudflare.
import './use-wrangler.ts';
import '../workflow.test.ts';
