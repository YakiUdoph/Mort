import type { OAuthConfig } from './hevy/oauth.ts';

export interface Config {
  baseUrl: string;
  port: number;
  dbPath: string;
  sessionSecret: Buffer;
  storageKey: Buffer;
  evidenceDir: string | null;
  apiBaseUrl: string;
  oauth: OAuthConfig;
  /** Set only by the fixture launcher and tests. Shows a banner on every page. */
  fixture: boolean;
  /** True on Cloudflare. Changes what the page says about where data is kept. */
  hosted: boolean;
}

export const HEVY = {
  api: 'https://api.hevyapp.com',
  authorize: 'https://hevy.com/oauth/authorize',
  token: 'https://hevy.com/api/token',
};

export function loadConfig(env: Record<string, string | undefined>): Config {
  const missing: string[] = [];
  const need = (name: string) => {
    const v = env[name]?.trim();
    if (!v) missing.push(name);
    return v ?? '';
  };
  const values = {
    clientId: need('HEVY_CLIENT_ID'),
    clientSecret: need('HEVY_CLIENT_SECRET'),
    redirectUri: need('HEVY_REDIRECT_URI'),
    baseUrl: need('MORT_BASE_URL'),
    session: need('MORT_SESSION_SECRET'),
    storage: need('MORT_STORAGE_KEY'),
  };
  if (missing.length) throw new Error(`Missing settings: ${missing.join(', ')}. See "Run it" in README.md.`);

  const key = (name: string, v: string) => {
    const b = Buffer.from(v, 'base64');
    if (b.length !== 32) throw new Error(`${name} must be 32 bytes in base64. Run npm run setup:env.`);
    return b;
  };
  const base = new URL(values.baseUrl);
  const redirect = new URL(values.redirectUri);
  if (base.origin !== redirect.origin || redirect.pathname !== '/auth/hevy/callback') {
    throw new Error('HEVY_REDIRECT_URI must be MORT_BASE_URL followed by /auth/hevy/callback');
  }
  if (base.protocol !== 'https:' && base.hostname !== 'localhost') {
    throw new Error('MORT_BASE_URL must use https unless it is http://localhost');
  }
  return {
    baseUrl: base.origin,
    port: Number(env.PORT ?? 4310),
    dbPath: env.MORT_DB_PATH ?? './data/mort.sqlite',
    sessionSecret: key('MORT_SESSION_SECRET', values.session),
    storageKey: key('MORT_STORAGE_KEY', values.storage),
    evidenceDir: env.MORT_EVIDENCE_DIR ?? null,
    apiBaseUrl: HEVY.api,
    oauth: {
      clientId: values.clientId,
      clientSecret: values.clientSecret,
      redirectUri: values.redirectUri,
      authorizeUrl: HEVY.authorize,
      tokenUrl: HEVY.token,
    },
    fixture: false,
    hosted: false,
  };
}
