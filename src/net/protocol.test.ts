import { describe, expect, test } from "bun:test";
import type { SyncMessage } from "../sync/sync";
import { decode, encode } from "./protocol";

describe("wire protocol round-trip (MessagePack)", () => {
  const cases: SyncMessage[] = [
    {
      type: "op",
      op: { type: "insert", id: { counter: 3, replica: "A" }, parent: null, value: "h" },
    },
    {
      type: "op",
      op: {
        type: "delete",
        id: { counter: 5, replica: "B" },
        target: { counter: 3, replica: "A" },
      },
    },
    { type: "sync-request", seen: ["1@A", "2@A", "3@B"] },
    {
      type: "sync-delta",
      ops: [
        { type: "insert", id: { counter: 1, replica: "A" }, parent: null, value: "h" },
        {
          type: "insert",
          id: { counter: 2, replica: "A" },
          parent: { counter: 1, replica: "A" },
          value: "i",
        },
      ],
    },
  ];

  for (const msg of cases) {
    test(`${msg.type} round-trips`, () => {
      const bytes = encode(msg);
      expect(bytes).toBeInstanceOf(Uint8Array);
      expect(decode(bytes)).toEqual(msg);
    });
  }

  test("binary is materially smaller than JSON for a typical insert op", () => {
    const msg: SyncMessage = {
      type: "op",
      op: {
        type: "insert",
        id: { counter: 123, replica: "A" },
        parent: { counter: 122, replica: "A" },
        value: "h",
      },
    };
    const binary = encode(msg);
    const json = new TextEncoder().encode(JSON.stringify(msg));
    expect(binary.byteLength).toBeLessThan(json.byteLength);
  });

  test("replica dictionary dedupes: N ops from one replica ship the UUID once", () => {
    const UUID = "eeda4601-0af1-4aee-88b2-719bf67d4ed5";
    const ops: SyncMessage = {
      type: "sync-delta",
      ops: Array.from({ length: 50 }, (_, i) => ({
        type: "insert" as const,
        id: { counter: i + 1, replica: UUID },
        parent: i === 0 ? null : { counter: i, replica: UUID },
        value: "x",
      })),
    };
    const bytes = encode(ops);
    const asText = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    const occurrences = asText.split(UUID).length - 1;
    expect(occurrences).toBe(1);

    expect(decode(bytes)).toEqual(ops);
  });

  test("a sync-delta with 50 ops fits in under ~500 bytes (positional + dict)", () => {
    const UUID = "eeda4601-0af1-4aee-88b2-719bf67d4ed5";
    const ops: SyncMessage = {
      type: "sync-delta",
      ops: Array.from({ length: 50 }, (_, i) => ({
        type: "insert" as const,
        id: { counter: i + 1, replica: UUID },
        parent: i === 0 ? null : { counter: i, replica: UUID },
        value: "x",
      })),
    };
    expect(encode(ops).byteLength).toBeLessThan(200);
  });

  test("a 500-char chained run coalesces to a single RUN INSERT token", () => {
    const UUID = "eeda4601-0af1-4aee-88b2-719bf67d4ed5";
    const msg: SyncMessage = {
      type: "sync-delta",
      ops: Array.from({ length: 500 }, (_, i) => ({
        type: "insert" as const,
        id: { counter: i + 1, replica: UUID },
        parent: i === 0 ? null : { counter: i, replica: UUID },
        value: "x",
      })),
    };
    const bytes = encode(msg);
    expect(bytes.byteLength).toBeLessThan(800);
    const round = decode(bytes);
    expect(round.type).toBe("sync-delta");
    if (round.type !== "sync-delta") throw new Error("unexpected");
    expect(round.ops).toHaveLength(500);
    expect(round.ops[0]).toEqual(msg.ops[0]!);
    expect(round.ops[499]).toEqual(msg.ops[499]!);
  });

  test("broken chain: ops that can't form a run fall back to per-op encoding", () => {
    const UUID = "eeda4601-0af1-4aee-88b2-719bf67d4ed5";
    const msg: SyncMessage = {
      type: "sync-delta",
      ops: [
        { type: "insert", id: { counter: 1, replica: UUID }, parent: null, value: "a" },
        { type: "insert", id: { counter: 2, replica: UUID }, parent: null, value: "b" },
      ],
    };
    expect(decode(encode(msg))).toEqual(msg);
  });
});
