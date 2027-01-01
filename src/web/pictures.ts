/** One picture for each of Hevy's equipment types. */
const PICTURES = new Map([
  ['barbell', 'barbell'], ['dumbbell', 'pair'], ['kettlebell', 'kettlebell'], ['machine', 'machine'], ['plate', 'plate'],
  ['resistance_band', 'band'], ['suspension', 'rings'], ['none', 'mat'],
]);

export const picture = (equipment: string | null | undefined) => `/img/${PICTURES.get(equipment ?? '') ?? 'wheel'}.webp`;
