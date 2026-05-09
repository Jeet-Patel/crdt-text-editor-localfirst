import { describe, expect, test } from "bun:test";
import { RGA } from "./rga";
import type { Op } from "./types";

function replay(target: RGA, ops: Op[]): void {
  for (const op of ops) target.applyRemote(op);
}

describe("Run-encoded RGA — local typing coalesces into one run", () => {
  test("typing N chars sequentially produces ONE run", () => {
    const doc = new RGA("A");
    doc.localInsert(0, "hello world");
    expect(doc.toString()).toBe("hello world");
    expect(doc.runCount()).toBe(1);
  });

  test("multi-call sequential typing extends the same run", () => {
    const doc = new RGA("A");
    doc.localInsert(0, "hello");
    doc.localInsert(5, " ");
    doc.localInsert(6, "world");
    expect(doc.toString()).toBe("hello world");
    expect(doc.runCount()).toBe(1);
  });

  test("inserting at pos 0 after existing content starts a new run", () => {
    const doc = new RGA("A");
    doc.localInsert(0, "world");
    expect(doc.runCount()).toBe(1);
    doc.localInsert(0, "hello ");
    expect(doc.toString()).toBe("hello world");
    expect(doc.runCount()).toBe(2);
  });

  test("inserting mid-run splits it", () => {
    const doc = new RGA("A");
    doc.localInsert(0, "hello");
    expect(doc.runCount()).toBe(1);
    doc.localInsert(3, "X");
    expect(doc.toString()).toBe("helXlo");
    expect(doc.runCount()).toBe(3);
  });

  test("typing after a split-point extends the new run", () => {
    const doc = new RGA("A");
    doc.localInsert(0, "hello");
    doc.localInsert(3, "X");
    doc.localInsert(4, "Y");
    doc.localInsert(5, "Z");
    expect(doc.toString()).toBe("helXYZlo");
    expect(doc.runCount()).toBe(3);
  });
});

describe("Run-encoded RGA — remote inserts that cause splits", () => {
  test("concurrent insert into the middle of a run splits it", () => {
    const a = new RGA("A");
    const b = new RGA("B");
    const seedOps = a.localInsert(0, "hello").ops;
    replay(b, seedOps);
    expect(a.runCount()).toBe(1);
    expect(b.runCount()).toBe(1);

    const bOps = b.localInsert(3, "X").ops;
    replay(a, bOps);

    expect(a.toString()).toBe("helXlo");
    expect(b.toString()).toBe("helXlo");
    expect(a.runCount()).toBe(3);
    expect(b.runCount()).toBe(3);
  });

  test("split preserves tombstone bitmap alignment", () => {
    const doc = new RGA("A");
    doc.localInsert(0, "abcdef");
    doc.localDelete(2, 1);
    expect(doc.toString()).toBe("abdef");

    const b = new RGA("B");
    replay(b, [
      { type: "insert", id: { counter: 1, replica: "A" }, parent: null, value: "a" },
      { type: "insert", id: { counter: 2, replica: "A" }, parent: { counter: 1, replica: "A" }, value: "b" },
      { type: "insert", id: { counter: 3, replica: "A" }, parent: { counter: 2, replica: "A" }, value: "c" },
      { type: "insert", id: { counter: 4, replica: "A" }, parent: { counter: 3, replica: "A" }, value: "d" },
      { type: "insert", id: { counter: 5, replica: "A" }, parent: { counter: 4, replica: "A" }, value: "e" },
      { type: "insert", id: { counter: 6, replica: "A" }, parent: { counter: 5, replica: "A" }, value: "f" },
    ]);
    const bOps = b.localInsert(3, "X").ops;
    for (const op of bOps) doc.applyRemote(op);

    expect(doc.toString()).toBe("abXdef");
  });

  test("late-arriving concurrent siblings produce deterministic ordering", () => {
    const a = new RGA("A");
    const b = new RGA("B");
    const seed = a.localInsert(0, "XY").ops;
    replay(b, seed);

    const aOps = a.localInsert(1, "a").ops;
    const bOps = b.localInsert(1, "b").ops;

    replay(b, aOps);
    replay(a, bOps);

    expect(a.toString()).toBe(b.toString());
    expect(a.toString()).toBe("XbaY");
  });
});

describe("Run-encoded RGA — invariants via public API", () => {
  test("dump() flattens runs into char-level Items preserving phase-1 contract", () => {
    const doc = new RGA("A");
    doc.localInsert(0, "ab");
    doc.localDelete(1, 1);
    const items = doc.dump();
    expect(items.length).toBe(2);
    expect(items[0]!.value).toBe("a");
    expect(items[0]!.deleted).toBe(false);
    expect(items[1]!.value).toBe("b");
    expect(items[1]!.deleted).toBe(true);
    expect(items[1]!.parent).toEqual(items[0]!.id);
  });

  test("hasId returns true for every char in every run", () => {
    const doc = new RGA("A");
    doc.localInsert(0, "hello");
    for (const it of doc.dump()) {
      expect(doc.hasId(it.id)).toBe(true);
    }
    expect(doc.hasId({ counter: 999, replica: "Z" })).toBe(false);
  });

  test("serializeRuns() returns one entry per run", () => {
    const doc = new RGA("A");
    doc.localInsert(0, "hello");
    const ser = doc.serializeRuns() as unknown[];
    expect(ser.length).toBe(1);
    doc.localInsert(3, "X");
    const ser2 = doc.serializeRuns() as unknown[];
    expect(ser2.length).toBe(3);
  });
});

describe("Run-encoded RGA — extend-edge cases", () => {
  test("cannot extend across a replica boundary", () => {
    const a = new RGA("A");
    const b = new RGA("B");
    replay(b, a.localInsert(0, "he").ops);
    const bOps = b.localInsert(2, "y").ops;
    replay(a, bOps);
    expect(a.toString()).toBe("hey");
    expect(a.runCount()).toBe(2);
    expect(b.runCount()).toBe(2);
  });

  test("cannot extend when counter is non-contiguous", () => {
    const doc = new RGA("A");
    doc.localInsert(0, "he");
    doc.applyRemote({
      type: "insert",
      id: { counter: 99, replica: "X" },
      parent: { counter: 2, replica: "A" },
      value: "Z",
    });
    doc.localInsert(3, "y");
    expect(doc.toString()).toBe("heZy");
    expect(doc.runCount()).toBe(3);
  });
});
