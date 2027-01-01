/**
 * LIVE, writes to Hevy. Answers one question the documentation leaves open: does updating a routine
 * without `notes` erase a routine note? Hevy accepts `notes` on writes but doesn't return it, so only
 * looking in Hevy can answer this.
 *
 * Only touches the linked copy Mort created, and only when its exact name is given.
 * Stop `npm run dev` first: both would share one single-use refresh token.
 *   npm run probe:notes -- set  "Push (Home)"
 *   npm run probe:notes -- omit "Push (Home)"
 */
import { loadConfig } from '../src/config.ts';
import { diffRoutine } from '../src/core/content.ts';
import { updateBody } from '../src/core/payload.ts';
import { recordExchange } from '../src/evidence.ts';
import { HevyClient } from '../src/hevy/client.ts';
import { fileRecorder, openStore } from '../src/node.ts';
import { Tokens } from '../src/tokens.ts';

const [mode, title] = process.argv.slice(2);
if ((mode !== 'set' && mode !== 'omit') || !title) {
  console.error('Usage: npm run probe:notes -- set|omit "Exact name of the linked copy"');
  process.exit(1);
}
const cfg = loadConfig(process.env);
const store = openStore(cfg.dbPath, cfg.storageKey, cfg.sessionSecret);
try {
  const owner = store.onlyOwner();
  const link = owner && store.link(owner);
  if (!owner || !link) throw new Error('Connect one account and create the linked copy first.');
  const record = fileRecorder(cfg.evidenceDir, false);
  const client = new HevyClient(new Tokens(store, cfg.oauth, record).for(owner), { baseUrl: cfg.apiBaseUrl, onExchange: recordExchange(record) });
  const before = await client.getRoutine(link.targetId);
  if (before.title !== title) throw new Error('That name is not the linked copy. Nothing was sent.');
  if (before.fidelity.length) throw new Error(`Refusing to write: ${before.fidelity.join('; ')}`);

  const body = updateBody(before, before.exercises);
  if (mode === 'set') body.routine.notes = 'Mort probe note';
  else delete body.routine.notes;
  await client.updateRoutine(link.targetId, body);
  const after = await client.getRoutine(link.targetId);
  const { notes: _, ...expected } = before;
  const differences = diffRoutine(expected, after);
  const returned = after.notes === undefined ? 'field not returned' : after.notes === null ? 'null' : after.notes === 'Mort probe note' ? 'probe note' : 'other text';
  record('probe_notes', { mode, returned, otherDifferences: differences.length });
  console.log(`Sent ${mode === 'set' ? 'a routine note' : 'an update without the notes field'}.`);
  console.log(`Read back: notes = ${returned}. Other differences: ${differences.length ? differences.join(' ') : 'none'}`);
  console.log(`Now open "${title}" in Hevy and look for "Mort probe note". Don't type it in yourself.`);
  console.log(mode === 'set' ? 'Write down whether Hevy shows the note Mort just sent.' : 'Write down whether the note Mort sent earlier is still there.');
} catch (e) {
  console.error(e instanceof Error ? e.message : 'Failed');
  process.exitCode = 1;
} finally {
  store.close();
}
