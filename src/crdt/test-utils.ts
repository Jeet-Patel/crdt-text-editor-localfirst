import type { Op } from "./types";

export function mulberry32(seed: number) {
  let a = (seed | 0) || 1;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(xs: T[], rng: () => number): T[] {
  const out = xs.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export function causalShuffle(ops: Op[], rng: () => number): Op[] {
  const byCounter = new Map<number, Op[]>();
  for (const op of ops) {
    const arr = byCounter.get(op.id.counter) ?? [];
    arr.push(op);
    byCounter.set(op.id.counter, arr);
  }
  const levels = [...byCounter.keys()].sort((a, b) => a - b);
  const out: Op[] = [];
  for (const level of levels) out.push(...shuffle(byCounter.get(level)!, rng));
  return out;
}
