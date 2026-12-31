export type Unit = 'kg' | 'lb';
const KG_PER_LB = 0.45359237;

export const toKg = (v: number, unit: Unit) => (unit === 'kg' ? v : Math.round(v * KG_PER_LB * 1000) / 1000);

const trim = (n: number, digits: number) => String(Number(n.toFixed(digits)));

/** Hevy's API works in kilograms. Without the profile permission Mort can't see the lifter's unit, so it shows both. */
export const load = (kg: number | null) =>
  kg === null ? 'no weight set' : `${trim(kg, 2)} kg (${trim(kg / KG_PER_LB, 1)} lb)`;
