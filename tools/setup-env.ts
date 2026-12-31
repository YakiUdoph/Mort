/** Creates .env from .env.example with fresh local secrets. Never overwrites an existing file. */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

if (existsSync('.env')) {
  console.log('.env already exists. Left as it is.');
} else {
  const text = readFileSync('.env.example', 'utf8').replace(
    /^(MORT_SESSION_SECRET|MORT_STORAGE_KEY)=$/gm,
    (_, name: string) => `${name}=${randomBytes(32).toString('base64')}`,
  );
  writeFileSync('.env', text, { mode: 0o600 });
  console.log('Created .env. Open it in your editor and fill in HEVY_CLIENT_ID and HEVY_CLIENT_SECRET.');
}
