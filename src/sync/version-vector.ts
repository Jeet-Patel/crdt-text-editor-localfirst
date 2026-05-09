import type { Id, ReplicaId } from "../crdt/types";

export type VersionVector = Record<ReplicaId, number>;

export function vvNew(): VersionVector {
  return {};
}

export function vvCopy(vv: VersionVector): VersionVector {
  return { ...vv };
}

export function vvHas(vv: VersionVector, id: Id): boolean {
  return (vv[id.replica] ?? 0) >= id.counter;
}

export function vvObserve(vv: VersionVector, id: Id): void {
  const cur = vv[id.replica] ?? 0;
  if (id.counter > cur) vv[id.replica] = id.counter;
}

export function vvMerge(a: VersionVector, b: VersionVector): VersionVector {
  const out: VersionVector = { ...a };
  for (const [r, n] of Object.entries(b)) {
    if ((out[r] ?? 0) < n) out[r] = n;
  }
  return out;
}

export function vvDominates(a: VersionVector, b: VersionVector): boolean {
  for (const [r, n] of Object.entries(b)) {
    if ((a[r] ?? 0) < n) return false;
  }
  return true;
}

export function vvEqual(a: VersionVector, b: VersionVector): boolean {
  return vvDominates(a, b) && vvDominates(b, a);
}
