import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { RGA } from "./rga";
import { causalShuffle, mulberry32 } from "./test-utils";
import { idKey, type Op } from "./types";

type Command =
  | { type: "insert"; rep: number; pos: number; ch: string }
  | { type: "delete"; rep: number; pos: number };

const REPLICAS = ["A", "B", "C"] as const;
const REPLICA_COUNT = REPLICAS.length;

const commandArb = fc.oneof(
  { arbitrary: insertArb(), weight: 3 },
  { arbitrary: deleteArb(), weight: 1 },
);

function insertArb() {
  return fc.record({
    type: fc.constant("insert" as const),
    rep: fc.integer({ min: 0, max: REPLICA_COUNT - 1 }),
    pos: fc.integer({ min: 0, max: 40 }),
    ch: fc
      .integer({ min: 97, max: 122 })
      .map((n) => String.fromCharCode(n)),
  });
}

function deleteArb() {
  return fc.record({
    type: fc.constant("delete" as const),
    rep: fc.integer({ min: 0, max: REPLICA_COUNT - 1 }),
    pos: fc.integer({ min: 0, max: 40 }),
  });
}

function execCommands(
  replicas: RGA[],
  commands: readonly Command[],
): { op: Op; rep: number }[] {
  const allOps: { op: Op; rep: number }[] = [];
  for (const c of commands) {
    const r = replicas[c.rep]!;
    const len = r.length();
    if (c.type === "insert") {
      const pos = Math.min(c.pos, len);
      for (const op of r.localInsert(pos, c.ch).ops) allOps.push({ op, rep: c.rep });
    } else {
      if (len === 0) continue;
      const pos = Math.min(c.pos, len - 1);
      for (const op of r.localDelete(pos, 1).ops) allOps.push({ op, rep: c.rep });
    }
  }
  return allOps;
}

function sameInternalState(a: RGA, b: RGA): boolean {
  const ai = a.dump();
  const bi = b.dump();
  if (ai.length !== bi.length) return false;
  for (let i = 0; i < ai.length; i++) {
    if (idKey(ai[i]!.id) !== idKey(bi[i]!.id)) return false;
    if (ai[i]!.deleted !== bi[i]!.deleted) return false;
    if (ai[i]!.value !== bi[i]!.value) return false;
  }
  return true;
}

describe("RGA property: strong eventual consistency", () => {
  test("all replicas converge on toString() AND internal layout (1000 runs)", () => {
    fc.assert(
      fc.property(
        fc.array(commandArb, { minLength: 1, maxLength: 50 }),
        fc.integer({ min: 1, max: 2 ** 31 - 1 }),
        (commands, seed) => {
          const replicas = REPLICAS.map((id) => new RGA(id));
          const allOps = execCommands(replicas, commands);

          const rng = mulberry32(seed);
          for (let ri = 0; ri < replicas.length; ri++) {
            const others = allOps
              .filter((x) => x.rep !== ri)
              .map((x) => x.op);
            const shuffled = causalShuffle(others, rng);
            for (const op of shuffled) replicas[ri]!.applyRemote(op);
          }

          const s0 = replicas[0]!.toString();
          for (const r of replicas) {
            if (r.toString() !== s0) return false;
            if (!sameInternalState(replicas[0]!, r)) return false;
          }
          return true;
        },
      ),
      { numRuns: 1000 },
    );
  });

  test("duplicate delivery is idempotent (500 runs)", () => {
    fc.assert(
      fc.property(
        fc.array(commandArb, { minLength: 1, maxLength: 30 }),
        fc.integer({ min: 1, max: 2 ** 31 - 1 }),
        (commands, seed) => {
          const replicas = REPLICAS.map((id) => new RGA(id));
          const allOps = execCommands(replicas, commands);

          const rng = mulberry32(seed);
          for (let ri = 0; ri < replicas.length; ri++) {
            const others = allOps
              .filter((x) => x.rep !== ri)
              .map((x) => x.op);
            const shuffled = causalShuffle(others, rng);
            for (const op of shuffled) replicas[ri]!.applyRemote(op);
            for (const op of shuffled) replicas[ri]!.applyRemote(op);
          }

          const s0 = replicas[0]!.toString();
          return replicas.every(
            (r) =>
              r.toString() === s0 && sameInternalState(replicas[0]!, r),
          );
        },
      ),
      { numRuns: 500 },
    );
  });
});

describe("RGA documented anomaly: forward-insertion interleaving", () => {
  test("concurrent forward chains stay contiguous (no anomaly)", () => {
    const a = new RGA("A");
    const b = new RGA("B");

    const seed = a.localInsert(0, "Z").ops;
    for (const op of seed) b.applyRemote(op);

    const aOps = a.localInsert(0, "ba").ops;
    const bOps = b.localInsert(0, "dc").ops;

    for (const op of bOps) a.applyRemote(op);
    for (const op of aOps) b.applyRemote(op);

    expect(a.toString()).toBe(b.toString());
    expect(a.toString()).toBe("dcbaZ");
  });

  test("two concurrent leftward-growing chains interleave", () => {
    const a = new RGA("A");
    const b = new RGA("B");

    const seed = a.localInsert(0, "Z").ops;
    for (const op of seed) b.applyRemote(op);

    const aOps: Op[] = [];
    aOps.push(...a.localInsert(0, "a").ops);
    aOps.push(...a.localInsert(0, "b").ops);

    const bOps: Op[] = [];
    bOps.push(...b.localInsert(0, "c").ops);
    bOps.push(...b.localInsert(0, "d").ops);

    for (const op of bOps) a.applyRemote(op);
    for (const op of aOps) b.applyRemote(op);

    expect(a.toString()).toBe(b.toString());

    expect(a.toString()).toBe("dbcaZ");
  });
});
