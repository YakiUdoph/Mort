# Hevy contract

Read on 30 December 2026 from the [OpenAPI file](https://developers.hevy.com/openapi.json), [authentication guide](https://developers.hevy.com/authentication), [rate limits](https://developers.hevy.com/rate-limits) and [terms](https://developers.hevy.com/terms). `npm run check:contract` reports any later change to the fields Mort uses.

Reading, creating and updating have been checked with one real account. Anything not listed under "Checked with a real account" is still only what Hevy documents or others report.

## Checked with a real account

On 31 December 2026 and 1 January 2027, 73 successful answers were compared with the OpenAPI file by field name and type: routine lists, single routines, the exercise list, 1 create and 7 updates. There was one difference, `rep_range`.

| Topic | Documented | Seen | What Mort does |
|---|---|---|---|
| `rep_range` on a set without a range | `null` | **The field is missing** | Reads a missing `rep_range` as no range. Any other missing set field still stops a rewrite |
| `rep_range` on a set with a range | `start` and `end` | Both there, as numbers | Keeps them |
| `reps` on a set with a range | Number or `null` | There, as `null` | Keeps it empty |
| Other empty set fields | `null` | There, as `null` | Nothing special |
| An exercise without notes | `notes` can be `null` | `notes` is `null` and `pinned_notes` is an empty list | Reads it as no notes |
| Creating with `"rep_range": null` | Allowed | Accepted, `201` | Sends it |
| Updating without the empty set fields | No set field is required | Accepted, `200`, 7 of 7 | Leaves them out |
| Answer to a create or update | `{"routine": {...}}` | The same | Also accepts a bare or empty answer, and always reads back |
| Notes on the routine | Accepted on writes, not in the read schema | Accepted on an update, **never returned** | See below |
| Staying connected | Access tokens last 1 hour | Reads still worked hours later without a new sign-in | Renews when needed |
| A fifth routine on a free account | `403` with `routine-limit-exceeded`. Free accounts hold 4 | Refused with `routine-limit-exceeded`, 1 January 2027, seen by the owner. Mort said "Nothing was saved" | Says so, and mentions the limit on the setup page from 4 routines on |
| Access removed in Hevy's settings | No details | `401`, then `invalid_grant` when renewing | Asks the lifter to connect again and keeps the link |

On 1 January 2027 the owner also saw the following on the hosted version, in Mort and on Hevy's website. These answers were not compared field by field.

| Topic | Documented | Seen | What Mort does |
|---|---|---|---|
| A warm-up set in the main routine | `type` is `warmup` | Read without a problem. The copy was created and later updated. **Not recorded:** whether the copy held the warm-up, so sending one isn't confirmed | Doesn't count it. Copies it only with an exercise that isn't swapped |
| Sets with different weights and reps in one exercise | Each set has its own | Saved and shown set by set as sent | Copies them as they are when the exercise isn't swapped |
| Two exercises that each get a set in one update | The update replaces the routine's contents | Accepted. Sets, reps, rest times and notes were right | Sends one update for all approved changes |

Not seen yet: a drop or failure set, a set without a weight, an exercise in a superset, a routine outside a folder, an exercise without a rest time, any value in `distance_meters`, `duration_seconds` or `custom_metric`, and a declined sign-in.

### Notes on the routine

Mort sent one routine note, then an update without the `notes` field. Hevy accepted both and returned no `notes` field either time, and its website didn't show the note. So it isn't known whether leaving `notes` out keeps the note or clears it, and Mort doesn't claim either.

## Connecting

| Topic | Documented |
|---|---|
| Authorize | `https://hevy.com/oauth/authorize` with `client_id`, `redirect_uri`, `state` |
| Token | `POST https://hevy.com/api/token`, form encoded, client ID and secret in the body |
| Scopes | Set on the app when it's created. `modify-routine` includes `read-routine` |
| Decline | Returns `error=access_denied` |
| Code | Works once, for 10 minutes |
| Access token | 1 hour |
| Refresh token | Works once. Each refresh returns a new one |
| Revoking | No endpoint. Users disconnect in Hevy under "Apps and AI plugins" |
| PKCE | Not mentioned |

## Routines

| Topic | Documented | What Mort does |
|---|---|---|
| Update | `PUT` with the routine's contents. No conditional header | Reads both routines again just before writing, then reads back |
| Empty set fields | `null` is allowed. Others report that `PUT` refuses `"rep_range": null` | Leaves every empty set field out of `PUT`. `POST` sends `null` |
| Exercise identity | Only a position and an exercise template | Matches by template when it's unique. Repeated exercises must be untouched, otherwise it stops |
| Exercise list | Each exercise has one `primary_muscle_group`, one `equipment` out of nine, and a `type` | Suggests replacements with the same muscle, other equipment and a type counted in reps. Equipment also picks the picture, and an unknown one gets the wheel |
| Notes on an exercise | `pinned_notes` replaces all notes. Note IDs change on every update | Sends every note back, compares text and ignores IDs |
| Notes on the routine | Accepted on writes, **missing from the read schema** | Leaves `notes` out. Can't see or check such a note |
| Folder | Listed for `PUT`. Another client reports it's rejected | Leaves it out and checks the folder on readback |
| Weight | Kilograms only | Shows kg and lb. The lifter's unit would need a third permission |
| Unknown fields | Not covered | Refuses to rewrite the routine and names the field |
| Routine limit | `403` with `routine-limit-exceeded`. Free accounts hold 4 | Says so only on that exact code |
| Refused request | A message or code in `error`, sometimes with `message` | Shows it for every refusal except the routine limit, including a failed sign-in or renewal, cut to 200 characters. The local log gets it without tokens or routine contents |
| Deleting | No endpoint | Tells the lifter to do it in Hevy |

## Limits

`POST /v1/routines` allows 40 per 5 minutes and `PUT` allows 20, per Hevy account. Everything together allows 1,000 per 5 minutes per IP address. A `429` has an empty body and no `Retry-After`.

## Reported by others, not confirmed

- `PUT` answers `400` with `Expected object, received null` when `rep_range` is `null` ([app-ghisa #94](https://github.com/alessiopalomba/app-ghisa/pull/94), [hevy-mcp #301](https://github.com/chrisdoc/hevy-mcp/pull/301), [run #480](https://github.com/jhonnold/run/pull/480)). Mort never sends that, so it hasn't seen the refusal. The simulated Hevy is stricter and refuses any null set field on `PUT`.
- Rep ranges written through the API were saved but showed as blank reps in the Hevy app in February 2026 ([hevy-mcp #261](https://github.com/chrisdoc/hevy-mcp/issues/261)). In Mort's live run the range was read back correctly and the owner saw it kept in Hevy, but a check in the phone app wasn't recorded.
- `@` in a note may cause a `400` ([skill notes](https://mulerun.com/skillshub/@jakubrohleder/agent-toolkit~hevy:20260126150418)).
- `POST /v1/routines` has returned `409` at least once ([hevy-mcp #1020](https://github.com/chrisdoc/hevy-mcp/issues/1020)). Mort treats that as unknown and checks.
