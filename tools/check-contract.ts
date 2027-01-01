/** Compares Hevy's public OpenAPI file with the fields Mort relies on. Reads one public URL, no account. */
import { createHash } from 'node:crypto';

const URL_ = 'https://developers.hevy.com/openapi.json';
const REVIEWED_SHA = 'a1e560a1e2626b74eb0cd633289e79056596f874df957b5b7826148d96c886e3'; // 2026-12-30

type Schema = { properties?: Record<string, Schema>; items?: Schema; enum?: string[] };
const exercise = ['exercise_template_id', 'notes', 'pinned_notes', 'rest_seconds', 'sets', 'superset_id'];
const setKeys = ['custom_metric', 'distance_meters', 'duration_seconds', 'rep_range', 'reps', 'type', 'weight_kg'];

const res = await fetch(URL_, { signal: AbortSignal.timeout(20_000) });
if (!res.ok) throw new Error(`HTTP ${res.status} from ${URL_}`);
const text = await res.text();
const doc = JSON.parse(text) as { paths: Record<string, Record<string, unknown>>; components: { schemas: Record<string, Schema> } };
const s = doc.components.schemas;
const problems: string[] = [];

const expect = (what: string, node: Schema | undefined, want: string[]) => {
  const got = Object.keys(node?.properties ?? {}).sort();
  const extra = got.filter((k) => !want.includes(k));
  const gone = want.filter((k) => !got.includes(k));
  if (extra.length || gone.length) problems.push(`${what}: new [${extra}] missing [${gone}]`);
};
for (const [path, methods] of [['/v1/routines', ['get', 'post']], ['/v1/routines/{routineId}', ['get', 'put']], ['/v1/exercise_templates', ['get']]] as const) {
  for (const m of methods) if (!doc.paths[path]?.[m]) problems.push(`${m.toUpperCase()} ${path}: gone`);
}
const read = s.Routine;
expect('Routine (read)', read, ['created_at', 'exercises', 'folder_id', 'id', 'title', 'updated_at']);
expect('Exercise (read)', read?.properties?.exercises?.items, [...exercise, 'index', 'title']);
expect('Set (read)', read?.properties?.exercises?.items?.properties?.sets?.items, [...setKeys, 'index']);
expect('Exercise (list)', s.ExerciseTemplate, ['equipment', 'id', 'is_custom', 'primary_muscle_group', 'secondary_muscle_groups', 'thumbnail_url', 'title', 'type']);
// A new one would get the picture for unknown equipment, and nothing else would break.
const equipment = ['none', 'barbell', 'dumbbell', 'kettlebell', 'machine', 'plate', 'resistance_band', 'suspension', 'other'];
if (s.EquipmentCategory?.enum?.join() !== equipment.join()) problems.push(`Equipment: now ${s.EquipmentCategory?.enum?.join(', ')}`);
for (const v of ['Post', 'Put']) {
  expect(`Routine (${v})`, s[`${v}RoutinesRequestBody`]?.properties?.routine, ['exercises', 'folder_id', 'notes', 'title']);
  expect(`Exercise (${v})`, s[`${v}RoutinesRequestExercise`], exercise);
  expect(`Set (${v})`, s[`${v}RoutinesRequestSet`], setKeys);
}

const sha = createHash('sha256').update(text).digest('hex');
console.log(`Checked ${URL_} at ${new Date().toISOString()}`);
console.log(sha === REVIEWED_SHA ? 'File is identical to the one reviewed on 2026-12-30.' : `File changed since review: ${sha}`);
console.log(problems.length ? `CONTRACT DRIFT\n- ${problems.join('\n- ')}` : 'Every field Mort relies on is as reviewed.');
process.exitCode = problems.length ? 1 : 0;
