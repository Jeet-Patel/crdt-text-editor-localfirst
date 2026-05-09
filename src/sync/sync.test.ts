import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { mulberry32 } from "../crdt/test-utils";
import { MockNetwork } from "./mock-network";

describe("SyncEngine — direct op broadcast", () => {
  test("two connected peers see each other's edits in real time", () => {
    const net = new MockNetwork();
    const a = net.register("A");
    const b = net.register("B");
    net.connect("A", "B");

    a.localInsert(0, "hello ");
    b.localInsert(0, "world");
    expect(a.rga.toString()).toBe(b.rga.toString());
    expect(a.rga.toString().includes("hello ")).toBe(true);
    expect(a.rga.toString().includes("world")).toBe(true);
  });

  test("late joiner receives full document via anti-entropy", () => {
    const net = new MockNetwork();
    const a = net.register("A");
    const b = net.register("B");

    a.localInsert(0, "existing document");
    net.connect("A", "B");

    expect(b.rga.toString()).toBe("existing document");
  });

  test("peer only broadcasts to currently-connected peers", () => {
    const net = new MockNetwork();
    const a = net.register("A");
    const b = net.register("B");
    const c = net.register("C");
    net.connect("A", "B");

    a.localInsert(0, "hi");
    expect(b.rga.toString()).toBe("hi");
    expect(c.rga.toString()).toBe("");
  });
});

describe("SyncEngine — partitions and reconnect", () => {
  test("diverged peers converge on reconnect", () => {
    const net = new MockNetwork();
    const a = net.register("A");
    const b = net.register("B");
    net.connect("A", "B");

    a.localInsert(0, "shared ");
    net.disconnect("A", "B");
    a.localInsert(a.rga.length(), "A-side");
    b.localInsert(b.rga.length(), "B-side");

    expect(a.rga.toString()).toBe("shared A-side");
    expect(b.rga.toString()).toBe("shared B-side");

    net.connect("A", "B");
    expect(a.rga.toString()).toBe(b.rga.toString());
  });

  test("3-peer mesh with transient A-B partition still converges", () => {
    const net = new MockNetwork();
    net.register("A");
    net.register("B");
    net.register("C");
    net.connectAll();

    net.engine("A").localInsert(0, "start");
    net.disconnect("A", "B");
    net.engine("A").localInsert(net.engine("A").rga.length(), "X");
    net.engine("B").localInsert(net.engine("B").rga.length(), "Y");
    net.connect("A", "B");

    const sA = net.engine("A").rga.toString();
    const sB = net.engine("B").rga.toString();
    const sC = net.engine("C").rga.toString();
    expect(sA).toBe(sB);
    expect(sA).toBe(sC);
  });

  test("duplicate delivery via healed partition is idempotent", () => {
    const net = new MockNetwork();
    const a = net.register("A");
    const b = net.register("B");
    net.connect("A", "B");

    a.localInsert(0, "abc");
    net.disconnect("A", "B");
    net.connect("A", "B");
    net.connect("A", "B");

    expect(b.rga.toString()).toBe("abc");
    expect(a.rga.toString()).toBe("abc");
  });
});

describe("SyncEngine property: convergence under random partitions", () => {
  test("N peers with random partitions/heals always converge (300 runs)", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.oneof(
            fc.record({
              kind: fc.constant("insert" as const),
              rep: fc.integer({ min: 0, max: 2 }),
              pos: fc.integer({ min: 0, max: 30 }),
              ch: fc
                .integer({ min: 97, max: 122 })
                .map((n) => String.fromCharCode(n)),
            }),
            fc.record({
              kind: fc.constant("delete" as const),
              rep: fc.integer({ min: 0, max: 2 }),
              pos: fc.integer({ min: 0, max: 30 }),
            }),
            fc.record({
              kind: fc.constant("partition" as const),
              a: fc.integer({ min: 0, max: 2 }),
              b: fc.integer({ min: 0, max: 2 }),
            }),
            fc.record({
              kind: fc.constant("heal" as const),
              a: fc.integer({ min: 0, max: 2 }),
              b: fc.integer({ min: 0, max: 2 }),
            }),
          ),
          { minLength: 1, maxLength: 60 },
        ),
        fc.integer({ min: 1, max: 2 ** 31 - 1 }),
        (commands, _seed) => {
          const ids = ["A", "B", "C"] as const;
          const net = new MockNetwork();
          for (const id of ids) net.register(id);
          net.connectAll();

          for (const c of commands) {
            switch (c.kind) {
              case "insert": {
                const eng = net.engine(ids[c.rep]!);
                eng.localInsert(Math.min(c.pos, eng.rga.length()), c.ch);
                break;
              }
              case "delete": {
                const eng = net.engine(ids[c.rep]!);
                const len = eng.rga.length();
                if (len > 0) eng.localDelete(Math.min(c.pos, len - 1), 1);
                break;
              }
              case "partition": {
                if (c.a !== c.b) net.disconnect(ids[c.a]!, ids[c.b]!);
                break;
              }
              case "heal": {
                if (c.a !== c.b) net.connect(ids[c.a]!, ids[c.b]!);
                break;
              }
            }
          }

          net.connectAll();

          const s0 = net.engine("A").rga.toString();
          return ids.every((id) => net.engine(id).rga.toString() === s0);
        },
      ),
      { numRuns: 300 },
    );
  });
});
