# Mort

Mort keeps your second-gym routine in [Hevy](https://www.hevyapp.com) up to date when your main routine changes.

You pick a main routine, swap an exercise for the one you use at the other gym, and enter the weight you use there. Mort creates one linked copy. When you later go from 3 to 4 sets in the main routine, Mort shows you the matching change for the copy. It saves only after you approve, then reads the routine back from Hevy to check it. Your swap and your weight stay.

**Status:** early. Connecting, creating the copy, updating it and reading it back have worked with one real Hevy account, the developer's own. No other lifter has tried Mort yet, and it isn't hosted.

Mort is an independent companion for Hevy, not run or endorsed by Hevy.

## Run it

You need Node 26 or newer and a Hevy account. Mort has no runtime packages.

1. In the [Hevy developer portal](https://developers.hevy.com/apps), create an app with the redirect URI `http://localhost:4310/auth/hevy/callback` and two scopes, `modify-routine` and `read-exercise`.
2. Install the type checker and create your settings file:

   ```
   npm install
   npm run setup:env
   ```

3. Put the app's client ID and secret into `.env`. Git ignores that file.
4. Run `npm run dev` and open http://localhost:4310.

To look around without a Hevy account, run `npm run dev:fixture`. Every page is marked as simulated.

## Test it

| Command | What it does |
|---|---|
| `npm test` | Runs the tests against a simulated Hevy |
| `npm run typecheck` | Checks the types |
| `npm run check:contract` | Compares Hevy's public API file with the fields Mort uses |

What Mort relies on in Hevy's API is written down in [docs/HEVY_CONTRACT.md](docs/HEVY_CONTRACT.md).

## Known limits

- **An edit at the same instant can be lost.** If someone edits the Home routine at the instant Mort is saving it, that edit could be overwritten, because Hevy offers no way to lock a routine. Mort reads both routines again just before saving, which keeps that moment short.
- **An open Hevy page can undo Mort's change.** If the routine was open for editing before Mort saved, saving that page can put the old version back. This probably happened once in the live test. Refresh Hevy before you edit.
- **Mort can't see a note on the whole routine.** Hevy accepts one but doesn't return it, so Mort can't tell whether an update keeps it. Notes on exercises are read back and checked.
- **Only the number of sets is carried over**, and only when all working sets of the exercise are identical. For changed reps, mixed sets, and removed or repeated exercises, Mort stops and tells you.
- **Setup swaps one exercise.**
- **One linked pair per account.**
- **Mort can't delete a routine.** Hevy's API doesn't offer it, so delete the copy in the Hevy app.
