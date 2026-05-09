import { describe, expect, test } from "bun:test";
import { RGA } from "./rga";
import { causalShuffle, mulberry32 } from "./test-utils";
import type { Op } from "./types";

function replay(target: RGA, ops: Op[]): void {
  for (const op of ops) target.applyRemote(op);
}

describe("RGA local edits", () => {
  test("insert produces visible text", () => {
    const doc = new RGA("A");
    doc.localInsert(0, "hello");
    expect(doc.toString()).toBe("hello");
    expect(doc.length()).toBe(5);
  });

  test("insert at middle", () => {
    const doc = new RGA("A");
    doc.localInsert(0, "helo");
    doc.localInsert(3, "l");
    expect(doc.toString()).toBe("hello");
  });

  test("delete tombstones but preserves ids for remote refs", () => {
    const doc = new RGA("A");
    doc.localInsert(0, "abcde");
    doc.localDelete(1, 2);
    expect(doc.toString()).toBe("ade");
    expect(doc.length()).toBe(3);
    expect(doc.dump().length).toBe(5);
  });
});

describe("RGA convergence — two replicas", () => {
  test("disjoint inserts converge both ways", () => {
    const a = new RGA("A");
    const b = new RGA("B");
    const aOps = a.localInsert(0, "hello").ops;
    const bOps = b.localInsert(0, "world").ops;
    replay(b, aOps);
    replay(a, bOps);
    expect(a.toString()).toBe(b.toString());
  });

  test("concurrent inserts at same parent — deterministic tie-break", () => {
    const a = new RGA("A");
    const b = new RGA("B");
    const seed = a.localInsert(0, "X").ops;
    replay(b, seed);
    const aOps = a.localInsert(1, "a").ops;
    const bOps = b.localInsert(1, "b").ops;
    replay(b, aOps);
    replay(a, bOps);
    expect(a.toString()).toBe(b.toString());
    expect(a.toString()).toBe("Xba");
  });

  test("insert-then-delete across replicas", () => {
    const a = new RGA("A");
    const b = new RGA("B");
    replay(b, a.localInsert(0, "hello").ops);
    replay(a, b.localDelete(1, 2).ops);
    replay(b, a.localInsert(3, "L").ops);
    replay(b, []);
    expect(a.toString()).toBe(b.toString());
  });

  test("applying the same op twice is idempotent", () => {
    const a = new RGA("A");
    const b = new RGA("B");
    const ops = a.localInsert(0, "hi").ops;
    replay(b, ops);
    replay(b, ops);
    expect(b.toString()).toBe("hi");
  });
});

describe("RGA convergence — permutation invariance (small fuzz)", () => {
  test("random op permutations across 3 replicas converge", () => {
    const seeds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    for (const seed of seeds) {
      const rng = mulberry32(seed);
      const replicas = ["A", "B", "C"].map((r) => new RGA(r));
      const allOps: Op[] = [];

      for (let turn = 0; turn < 24; turn++) {
        const r = replicas[Math.floor(rng() * replicas.length)]!;
        const len = r.length();
        const doInsert = len === 0 || rng() < 0.75;
        if (doInsert) {
          const pos = Math.floor(rng() * (len + 1));
          const ch = String.fromCharCode(97 + Math.floor(rng() * 26));
          allOps.push(...r.localInsert(pos, ch).ops);
        } else {
          const pos = Math.floor(rng() * len);
          allOps.push(...r.localDelete(pos, 1).ops);
        }
      }

      for (const r of replicas) {
        const others = allOps.filter((op) => op.id.replica !== r.replicaId);
        replay(r, causalShuffle(others, rng));
      }

      const s0 = replicas[0]!.toString();
      for (const r of replicas) {
        expect(r.toString()).toBe(s0);
      }
    }
  });
});

