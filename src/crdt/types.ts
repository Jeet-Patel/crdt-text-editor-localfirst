export type ReplicaId = string;

export interface Id {
  counter: number;
  replica: ReplicaId;
}

export type Op =
  | { type: "insert"; id: Id; parent: Id | null; value: string }
  | { type: "delete"; id: Id; target: Id };

export interface Item {
  id: Id;
  parent: Id | null;
  value: string;
  deleted: boolean;
}

export function idEq(a: Id | null, b: Id | null): boolean {
  if (a === null || b === null) return a === b;
  return a.counter === b.counter && a.replica === b.replica;
}

export function idLess(a: Id, b: Id): boolean {
  if (a.counter !== b.counter) return a.counter < b.counter;
  return a.replica < b.replica;
}

export function idKey(id: Id): string {
  return `${id.counter}@${id.replica}`;
}
