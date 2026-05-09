import { beforeEach, describe, expect, test } from "bun:test";
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import type { Op } from "../crdt/types";
import { openOpStore } from "./store";

beforeEach(() => {
  (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
});

const insertOp = (counter: number, replica: string, value: string): Op => ({
  type: "insert",
  id: { counter, replica },
  parent: null,
  value,
});

describe("OpStore — append-only oplog", () => {
  test("appendOps + loadAllOps round-trips ops in insertion order", async () => {
    const store = await openOpStore("t1");
    await store.appendOps([insertOp(1, "A", "h"), insertOp(2, "A", "i")]);
    const loaded = await store.loadAllOps();
    expect(loaded).toEqual([insertOp(1, "A", "h"), insertOp(2, "A", "i")]);
    store.close();
  });

  test("multiple append batches accumulate", async () => {
    const store = await openOpStore("t2");
    await store.appendOps([insertOp(1, "A", "a")]);
    await store.appendOps([insertOp(2, "A", "b"), insertOp(3, "A", "c")]);
    const loaded = await store.loadAllOps();
    expect(loaded.map((o) => (o.type === "insert" ? o.value : null))).toEqual(["a", "b", "c"]);
    store.close();
  });

  test("clear empties the store", async () => {
    const store = await openOpStore("t3");
    await store.appendOps([insertOp(1, "A", "x")]);
    await store.clear();
    expect(await store.loadAllOps()).toEqual([]);
    store.close();
  });

  test("empty appendOps is a no-op", async () => {
    const store = await openOpStore("t4");
    await store.appendOps([]);
    expect(await store.loadAllOps()).toEqual([]);
    store.close();
  });

  test("concurrent appendOps calls preserve emission order", async () => {
    const store = await openOpStore("t5");
    const ops = Array.from({ length: 20 }, (_, i) => insertOp(i + 1, "A", String.fromCharCode(97 + i)));
    const writes = ops.map((op) => store.appendOps([op]));
    await Promise.all(writes);
    const loaded = await store.loadAllOps();
    expect(loaded.map((o) => (o.type === "insert" ? o.value : null)).join("")).toBe(
      "abcdefghijklmnopqrst",
    );
    store.close();
  });

  test("closing and reopening the same db returns the same ops", async () => {
    const a = await openOpStore("t6");
    await a.appendOps([insertOp(1, "A", "p")]);
    a.close();
    const b = await openOpStore("t6");
    expect(await b.loadAllOps()).toEqual([insertOp(1, "A", "p")]);
    b.close();
  });
});

describe("OpStore — user-id meta slot", () => {
  test("fresh store returns null until a user id is set", async () => {
    const store = await openOpStore("m1");
    expect(await store.getUserId()).toBeNull();
    await store.setUserId("user-abc");
    expect(await store.getUserId()).toBe("user-abc");
    store.close();
  });

  test("user id survives close + reopen", async () => {
    const a = await openOpStore("m2");
    await a.setUserId("user-stable");
    a.close();
    const b = await openOpStore("m2");
    expect(await b.getUserId()).toBe("user-stable");
    b.close();
  });

  test("setUserId overwrites the previous id", async () => {
    const store = await openOpStore("m3");
    await store.setUserId("first");
    await store.setUserId("second");
    expect(await store.getUserId()).toBe("second");
    store.close();
  });

  test("user-id slot is independent of the op log", async () => {
    const store = await openOpStore("m4");
    await store.setUserId("user-xyz");
    await store.appendOps([insertOp(1, "user-xyz", "h")]);
    await store.clear();
    expect(await store.loadAllOps()).toEqual([]);
    expect(await store.getUserId()).toBe("user-xyz");
    store.close();
  });
});
