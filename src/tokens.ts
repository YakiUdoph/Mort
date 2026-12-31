import { HevyError } from './hevy/client.ts';
import type { TokenSource } from './hevy/client.ts';
import { refreshTokens } from './hevy/oauth.ts';
import type { OAuthConfig } from './hevy/oauth.ts';
import type { Store } from './store.ts';

export class ReconnectNeeded extends Error {
  override name = 'ReconnectNeeded';
}

const EARLY_MS = 60_000;

/**
 * Hevy refresh tokens work once. All refreshes for a lifter share one request, and the new pair is
 * saved before it is used. This lock is per process: running several server processes needs a
 * database lease first.
 */
export class Tokens {
  #store: Store;
  #oauth: OAuthConfig;
  #running = new Map<string, Promise<string>>();

  constructor(store: Store, oauth: OAuthConfig) {
    this.#store = store;
    this.#oauth = oauth;
  }

  for(ownerId: string): TokenSource {
    return {
      get: async () => {
        const c = this.#current(ownerId);
        return c.tokens.expiresAt - EARLY_MS > Date.now() ? c.tokens.accessToken : this.#refresh(ownerId);
      },
      renew: async (rejected) => {
        const c = this.#current(ownerId);
        return c.tokens.accessToken === rejected ? this.#refresh(ownerId) : c.tokens.accessToken;
      },
    };
  }

  #current(ownerId: string) {
    const c = this.#store.connection(ownerId);
    if (!c || c.needsReconnect) throw new ReconnectNeeded();
    return c;
  }

  #refresh(ownerId: string): Promise<string> {
    const running = this.#running.get(ownerId);
    if (running) return running;
    const next = (async () => {
      const { tokens } = this.#current(ownerId);
      try {
        const fresh = await refreshTokens(this.#oauth, tokens.refreshToken);
        this.#store.saveTokens(ownerId, fresh);
        return fresh.accessToken;
      } catch (e) {
        // `invalid_client` means our own credentials are wrong, but either way this token can't be renewed.
        if (e instanceof HevyError && e.kind === 'auth') {
          this.#store.markReconnect(ownerId);
          throw new ReconnectNeeded();
        }
        throw e;
      }
    })().finally(() => this.#running.delete(ownerId));
    this.#running.set(ownerId, next);
    return next;
  }
}
