import { describe, expect, test } from "bun:test";
import {
  vvCopy,
  vvDominates,
  vvEqual,
  vvHas,
  vvMerge,
  vvNew,
  vvObserve,
} from "./version-vector";

describe("VersionVector", () => {
  test("empty vv has nothing", () => {
    const vv = vvNew();
    expect(vvHas(vv, { counter: 1, replica: "A" })).toBe(false);
  });

  test("observe raises max counter for a replica", () => {
    const vv = vvNew();
    vvObserve(vv, { counter: 3, replica: "A" });
    vvObserve(vv, { counter: 1, replica: "A" });
    vvObserve(vv, { counter: 5, replica: "B" });
    expect(vvHas(vv, { counter: 3, replica: "A" })).toBe(true);
    expect(vvHas(vv, { counter: 4, replica: "A" })).toBe(false);
    expect(vvHas(vv, { counter: 5, replica: "B" })).toBe(true);
  });

  test("merge is pointwise max", () => {
    const a: Record<string, number> = { A: 3, B: 1 };
    const b: Record<string, number> = { A: 2, B: 5, C: 7 };
    const m = vvMerge(a, b);
    expect(m).toEqual({ A: 3, B: 5, C: 7 });
  });

  test("dominates is reflexive and transitive", () => {
    const a = { A: 3, B: 5 };
    const b = { A: 3, B: 5 };
    const c = { A: 2, B: 4 };
    expect(vvDominates(a, b)).toBe(true);
    expect(vvDominates(a, c)).toBe(true);
    expect(vvDominates(c, a)).toBe(false);
  });

  test("equality via mutual dominance", () => {
    expect(vvEqual({ A: 1 }, { A: 1 })).toBe(true);
    expect(vvEqual({ A: 1 }, { A: 2 })).toBe(false);
    expect(vvEqual({ A: 1, B: 0 }, { A: 1 })).toBe(true);
  });

  test("copy is independent", () => {
    const a = { A: 1 };
    const b = vvCopy(a);
    b.A = 5;
    expect(a.A).toBe(1);
  });
});
