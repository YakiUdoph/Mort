export const SET_TYPES = ['warmup', 'normal', 'failure', 'dropset'] as const;
export type SetType = (typeof SET_TYPES)[number];

export interface RepRange {
  start: number | null;
  end: number | null;
}

export interface RoutineSet {
  type: SetType;
  weightKg: number | null;
  reps: number | null;
  repRange: RepRange | null;
  distanceMeters: number | null;
  durationSeconds: number | null;
  customMetric: number | null;
}

export interface RoutineExercise {
  templateId: string;
  title: string;
  supersetId: number | null;
  restSeconds: number | null;
  /** Contents of pinned_notes. Their provider IDs change on every update, so they are not kept. */
  notes: string[];
  sets: RoutineSet[];
}

export interface Routine {
  id: string;
  title: string;
  folderId: number | null;
  updatedAt: string;
  /** Undocumented in responses. Undefined means Hevy did not return the field. */
  notes?: string | null;
  exercises: RoutineExercise[];
  /** Reasons this routine cannot be rewritten without possibly losing something. */
  fidelity: string[];
}

/** A routine in the lifter's list whose data Mort can't read. */
export interface UnreadableRoutine {
  id: string | null;
  title: string | null;
  reason: string;
}

export interface RoutineList {
  routines: Routine[];
  unreadable: UnreadableRoutine[];
}

export interface ExerciseTemplate {
  id: string;
  title: string;
  type: string;
  equipment: string | null;
  /** The main muscle. */
  muscle: string | null;
  isCustom: boolean;
}

export interface SetBody {
  type: SetType;
  weight_kg: number | null;
  reps: number | null;
  distance_meters: number | null;
  duration_seconds: number | null;
  custom_metric: number | null;
  rep_range: RepRange | null;
}

/** An update names a field only when it has a value. */
export type UpdateSetBody = Pick<SetBody, 'type'> & { [K in keyof Omit<SetBody, 'type'>]?: NonNullable<SetBody[K]> };

export interface ExerciseBody {
  exercise_template_id: string;
  superset_id: number | null;
  rest_seconds: number | null;
  pinned_notes: { content: string }[];
  sets: SetBody[];
}

export interface CreateRoutineBody {
  routine: { title: string; folder_id: number | null; exercises: ExerciseBody[] };
}

export interface UpdateRoutineBody {
  routine: { title: string; notes?: string | null; exercises: (Omit<ExerciseBody, 'sets'> & { sets: UpdateSetBody[] })[] };
}
