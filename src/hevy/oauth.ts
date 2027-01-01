import { HevyError, isRedirect } from './client.ts';
import { forPage } from './said.ts';

export interface OAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  authorizeUrl: string;
  tokenUrl: string;
}

export interface TokenSet {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export interface Grant extends TokenSet {
  userId: string;
  username: string;
}

/** Only the documented parameters. Scopes are fixed on the app in the portal, not requested here. */
export function authorizeUrl(cfg: OAuthConfig, state: string): string {
  const u = new URL(cfg.authorizeUrl);
  u.searchParams.set('client_id', cfg.clientId);
  u.searchParams.set('redirect_uri', cfg.redirectUri);
  u.searchParams.set('state', state);
  return u.toString();
}

async function tokenRequest(cfg: OAuthConfig, params: Record<string, string>): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetch(cfg.tokenUrl, {
      method: 'POST',
      body: new URLSearchParams({ ...params, client_id: cfg.clientId, client_secret: cfg.clientSecret }),
      headers: { accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    // The request may have been processed: codes and refresh tokens are single use.
    throw new HevyError('network', null, true);
  }
  const text = await res.text().catch(() => '');
  if (isRedirect(res)) throw new HevyError('network', res.status, true);
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Handled below, as an answer Mort can't use.
  }
  if (!res.ok) {
    const code = forPage(json ?? text, [cfg.clientSecret, cfg.clientId, params.code ?? '', params.refresh_token ?? '']);
    if (res.status >= 500) throw new HevyError('server', res.status, true, code);
    throw new HevyError(res.status === 429 ? 'rate_limited' : 'auth', res.status, false, code);
  }
  if (typeof json !== 'object' || json === null) throw new HevyError('bad_response', res.status, true);
  return json as Record<string, unknown>;
}

function readTokens(o: Record<string, unknown>, now: number): TokenSet {
  const { access_token: a, refresh_token: r, expires_in: e } = o;
  if (typeof a !== 'string' || !a || typeof r !== 'string' || !r || typeof e !== 'number' || !(e > 0)) {
    throw new HevyError('bad_response', 200, true);
  }
  return { accessToken: a, refreshToken: r, expiresAt: now + e * 1000 };
}

export async function exchangeCode(cfg: OAuthConfig, code: string): Promise<Grant> {
  const o = await tokenRequest(cfg, { grant_type: 'authorization_code', code });
  if (typeof o.user_id !== 'string' || !o.user_id) throw new HevyError('bad_response', 200, true);
  return {
    ...readTokens(o, Date.now()),
    userId: o.user_id,
    username: typeof o.username === 'string' ? o.username : '',
  };
}

export async function refreshTokens(cfg: OAuthConfig, refreshToken: string): Promise<TokenSet> {
  return readTokens(await tokenRequest(cfg, { grant_type: 'refresh_token', refresh_token: refreshToken }), Date.now());
}
