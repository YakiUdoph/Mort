export type Unit = 'kg' | 'lb';
const KG_PER_LB = 0.45359237;

export const toKg = (v: number, unit: Unit) => (unit === 'kg' ? v : Math.round(v * KG_PER_LB * 1000) / 1000);

/** The number someone typed, with a point or a comma. Null when empty, and NaN when it isn't a weight. */
export function typedWeight(raw: string): number | null {
  const text = raw.trim().replace(',', '.');
  return text === '' ? null : /^\d{1,4}(\.\d{1,3})?$/.test(text) ? Number(text) : NaN;
}

const trim = (n: number, digits: number) => String(Number(n.toFixed(digits)));

export const inKg = (kg: number) => trim(kg, 2);
export const inLb = (kg: number) => trim(kg / KG_PER_LB, 1);

/** Hevy's API works in kilograms. Without the profile permission Mort can't see the lifter's unit, so it shows both. */
export const load = (kg: number | null) =>
  kg === null ? 'no weight set' : `${inKg(kg)}\u00a0kg (${inLb(kg)}\u00a0lb)`;
