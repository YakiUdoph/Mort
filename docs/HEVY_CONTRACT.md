# Hevy contract

Read on 30 December 2026 from the [OpenAPI file](https://developers.hevy.com/openapi.json), [authentication guide](https://developers.hevy.com/authentication), [rate limits](https://developers.hevy.com/rate-limits) and [terms](https://developers.hevy.com/terms). `npm run check:contract` reports any later change to the fields Mort uses.

Reading has been checked with a real account. Creating and updating haven't, so those rows are still only what Hevy documents or others report.

## Checked with a real account

On 31 December 2026 and 1 January 2027, 13 answers from the routine list, single routines and the exercise list were compared with the OpenAPI file by field name and type. There was one difference.

| Topic | Documented | Seen | What Mort does |
|---|---|---|---|
| `rep_range` on a set without a range | `null` | **The field is missing** | Reads a missing `rep_range` as no range. Any other missing set field still stops a rewrite |
| `rep_range` on a set with a range | `start` and `end` | Both there, as numbers | Keeps them |
| `reps` on a set with a range | Number or `null` | There, as `null` | Keeps it empty |
| Other empty set fields | `null` | There, as `null` | Nothing special |
| Notes on the routine | Not in the read schema | Not returned | See below |
| Staying connected | Access tokens last 1 hour | Reads still worked hours later without a new sign-in | Renews when needed |

Not seen yet: a set without a weight, an exercise without notes or in a superset, a routine outside a folder, an exercise without a rest time, and any value in `distance_meters`, `duration_seconds` or `custom_metric`.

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
| Empty set fields | `null` is allowed. Others report that `PUT` refuses `"rep_range": null` | Leaves every empty set field out of `PUT`. `POST` still sends `null` |
| Exercise identity | Only a position and an exercise template | Matches by template when it's unique. Repeated exercises must be untouched, otherwise it stops |
| Notes on an exercise | `pinned_notes` replaces all notes. Note IDs change on every update | Sends every note back, compares text and ignores IDs |
| Notes on the routine | Accepted on writes, **missing from the read schema** | Never invents it. Live check needed |
| Folder | Listed for `PUT`. Another client reports it's rejected | Leaves it out and checks the folder on readback |
| Weight | Kilograms only | Shows kg and lb. The lifter's unit would need a third permission |
| Unknown fields | Not covered | Refuses to rewrite the routine and names the field |
| Routine limit | `403` with `routine-limit-exceeded`. Free accounts hold 4 | Says so only on that exact code |
| Refused request | A message or code in `error`, sometimes with `message` | Shows it for every refusal, including a failed sign-in or renewal, cut to 200 characters. The local log gets it without tokens or routine contents |
| Deleting | No endpoint | Tells the lifter to do it in Hevy |

## Limits

`POST /v1/routines` allows 40 per 5 minutes and `PUT` allows 20, per Hevy account. Everything together allows 1,000 per 5 minutes per IP address. A `429` has an empty body and no `Retry-After`.

## Reported by others, not confirmed

- `PUT` answers `400` with `Expected object, received null` when `rep_range` is `null`. `POST` accepts it ([app-ghisa #94](https://github.com/alessiopalomba/app-ghisa/pull/94), [hevy-mcp #301](https://github.com/chrisdoc/hevy-mcp/pull/301), [run #480](https://github.com/jhonnold/run/pull/480)). The simulated Hevy is stricter and refuses any null set field on `PUT`.
- Rep ranges written through the API were saved but showed as blank reps in the Hevy app in February 2026 ([hevy-mcp #261](https://github.com/chrisdoc/hevy-mcp/issues/261)). Mort's readback can't see that, so it needs a look in the app.
- Write responses are wrapped as `{"routine": {...}}` ([hevy-mcp #1229](https://github.com/chrisdoc/hevy-mcp/pull/1229)). Mort accepts wrapped, bare or empty answers and always reads back.
- `@` in a note may cause a `400` ([skill notes](https://mulerun.com/skillshub/@jakubrohleder/agent-toolkit~hevy:20260126150418)).
- `POST /v1/routines` has returned `409` at least once ([hevy-mcp #1020](https://github.com/chrisdoc/hevy-mcp/issues/1020)). Mort treats that as unknown and checks.
