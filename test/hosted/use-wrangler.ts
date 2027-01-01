/** Import first: every `startApp` after this runs Mort in Cloudflare's runtime. */
import { useWrangler } from '../support/browser.ts';

await useWrangler();
