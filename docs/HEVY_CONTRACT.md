# Hevy contract, as documented

Read on 30 December 2026 from the [OpenAPI file](https://developers.hevy.com/openapi.json), [authentication guide](https://developers.hevy.com/authentication), [rate limits](https://developers.hevy.com/rate-limits) and [terms](https://developers.hevy.com/terms). Nothing here has been observed with a real account yet. `npm run check:contract` reports any later change to the fields Mort uses.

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

- Write responses are wrapped as `{"routine": {...}}` ([hevy-mcp #1229](https://github.com/chrisdoc/hevy-mcp/pull/1229)). Mort accepts wrapped, bare or empty answers and always reads back.
- `@` in a note may cause a `400` ([skill notes](https://mulerun.com/skillshub/@jakubrohleder/agent-toolkit~hevy:20260126150418)).
- `POST /v1/routines` has returned `409` at least once ([hevy-mcp #1020](https://github.com/chrisdoc/hevy-mcp/issues/1020)). Mort treats that as unknown and checks.
