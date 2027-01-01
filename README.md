# Mort

Mort keeps your second-gym routine in [Hevy](https://www.hevyapp.com) up to date when your main routine changes.

You pick a main routine, swap the exercises you do differently at the other gym, and enter the weight you use there for each. Mort suggests up to six replacements for the same main muscle with other equipment, and you can search for anything else. Exercises you don't swap stay the same. Mort creates one linked copy. When you later go from 3 to 4 sets in the main routine, Mort shows you the matching change for the copy. It saves only after you approve, then reads the routine back from Hevy to check it. Your swaps and your weights stay.

**Status:** early. Connecting, creating the copy, updating it and reading it back have worked with one real Hevy account, the developer's own. So have two swaps in one routine, uneven sets and a main routine with a warm-up. Supersets and drop sets have only been tested against a simulated Hevy. No other lifter has tried Mort yet. There is a test link for a few lifters, kept out of search engines, and no public release.

Mort is an independent companion for Hevy, not run or endorsed by Hevy.

## Run it

You need Node 26 or newer and a Hevy account. Mort has no runtime packages.

1. In the [Hevy developer portal](https://developers.hevy.com/apps), create an app with the redirect URI `http://localhost:4310/auth/hevy/callback` and two scopes, `modify-routine` and `read-exercise`.
2. Install the development tools and create your settings file:

   ```
   npm install
   npm run setup:env
   ```

3. Put the app's client ID and secret into `.env`. Git ignores that file.
4. Run `npm run dev` and open http://localhost:4310.

To look around without a Hevy account, run `npm run dev:fixture`. Every page is marked as simulated.

Every step works without JavaScript. The script only adds dragging, plus and minus, and motion. Style, script, pictures and font are in `public/`, and nothing is loaded from other sites. The font is [Archivo](https://github.com/Omnibus-Type/Archivo), under the [SIL Open Font License](public/archivo-LICENSE.txt).

## Host it on Cloudflare

Mort also runs on [Cloudflare Workers](https://developers.cloudflare.com/workers/), inside one Durable Object with its own SQLite database. The free plan is enough and needs no card.

1. In `wrangler.jsonc` and `test/hosted/live.test.ts`, replace `mort.yakiudoph.workers.dev` with your own address.
2. In the Hevy developer portal, add `https://<your address>/auth/hevy/callback` as a second redirect URI.
3. Sign in and store the four secrets. Use new keys, not the ones from `.env`. The first command asks whether to create the Worker: answer yes. The last two make a random key and pass it on without showing it.

   ```
   npx wrangler login
   npx wrangler secret put HEVY_CLIENT_ID
   npx wrangler secret put HEVY_CLIENT_SECRET
   node -p "require('crypto').randomBytes(32).toString('base64')" | npx wrangler secret put MORT_SESSION_SECRET
   node -p "require('crypto').randomBytes(32).toString('base64')" | npx wrangler secret put MORT_STORAGE_KEY
   ```

4. Run `npx wrangler deploy`. It stops if a secret is missing.

Set the storage key once. If you replace it later, everyone's saved connection and link become unreadable.

Don't use real Hevy keys with `wrangler dev`. It keeps full request addresses in a local debug file, and the sign-in address holds a one-time code. Use `npm run dev` for that.

## Where data is kept

Mort stores your Hevy username, the connection and the two linked routines, encrypted. **Disconnect** deletes them.

On Cloudflare, two things last longer than that:

- **Recovery copies.** Cloudflare can restore a Durable Object's database to any moment in the past [30 days](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/), and Mort can't switch that off. The copies stay encrypted with Mort's key.
- **A technical log, for 7 days.** It holds the kind of request, Hevy's status, field names and types, and Hevy's error text with tokens and routine contents removed.

Cloudflare's own request log is off, because it would store the sign-in address. Addresses attached to other log lines are cut before the `?`. Live views such as `wrangler tail` can still show full addresses, so don't save or share their output.

## Test it

| Command | What it does |
|---|---|
| `npm test` | Runs the tests against a simulated Hevy |
| `npm run test:hosted` | Runs the same page, workflow and security tests in Cloudflare's runtime on your computer, plus restarts and crashes |
| `npm run typecheck` | Checks the types |
| `npm run check:contract` | Compares Hevy's public API file with the fields Mort uses |

What Mort relies on in Hevy's API is written down in [docs/HEVY_CONTRACT.md](docs/HEVY_CONTRACT.md).

## Known limits

- **An edit at the same instant can be lost.** If someone edits the Home routine at the instant Mort is saving it, that edit could be overwritten, because Hevy offers no way to lock a routine. Mort reads both routines again just before saving, which keeps that moment short.
- **An open Hevy page can undo Mort's change.** If the routine was open for editing before Mort saved, saving that page can put the old version back. This probably happened once in the live test. Refresh Hevy before you edit.
- **Mort can't see a note on the whole routine.** Hevy accepts one but doesn't return it, so Mort can't tell whether an update keeps it. Notes on exercises are read back and checked.
- **Only working sets added or removed at the end are carried over.** New sets come over as they are, with main's reps and weight, when you didn't swap the exercise and your copy has the same sets as the main routine up to there. That includes reps or weights you changed by hand in both. In every other case a new set takes its reps from the main routine and your one weight from the copy. When either isn't clear, Mort stops and asks. It also stops for changed reps and for removed or repeated exercises.
- **Warm-ups aren't counted.** A swapped exercise starts without the main routine's warm-ups, and Mort never changes, moves or removes one in the copy.
- **Drop sets and failure sets are left to you.** An exercise that has one can't be swapped.
- **One weight for all sets** of a swapped exercise, and each replacement can be used once per routine.
- **One linked pair per account.**
- **Mort can't delete a routine.** Hevy's API doesn't offer it, so delete the copy in the Hevy app.
