import { describe, expect, test } from "bun:test";
import { FugueMaxSimple } from "./fugue-max";

describe("FugueMax sandbox — basic correctness", () => {
  test("single replica typing builds the expected string", () => {
    const a = new FugueMaxSimple<string>("A");
    a.insert(0, ..."hello");
    expect(a.text()).toBe("hello");
    expect(a.length).toBe(5);
  });

  test("delete removes the right characters", () => {
    const a = new FugueMaxSimple<string>("A");
    a.insert(0, ..."abcde");
    a.delete(1, 2);
    expect(a.text()).toBe("ade");
    expect(a.length).toBe(3);
  });

  test("two replicas converge after merge", () => {
    const a = new FugueMaxSimple<string>("A");
    const b = new FugueMaxSimple<string>("B");
    a.insert(0, ..."hello");
    b.mergeFrom(a);
    expect(b.text()).toBe("hello");
  });
});

describe("FugueMax sandbox — interleaving fix vs RGA", () => {
  test("concurrent backward-chain typing does NOT interleave (the headline result)", () => {
    const a = new FugueMaxSimple<string>("A");
    const b = new FugueMaxSimple<string>("B");

    a.insert(0, "Z");
    b.mergeFrom(a);

    a.insert(0, "a");
    a.insert(0, "b");
    expect(a.text()).toBe("baZ");

    b.insert(0, "c");
    b.insert(0, "d");
    expect(b.text()).toBe("dcZ");

    a.mergeFrom(b);
    b.mergeFrom(a);

    expect(a.text()).toBe(b.text());
    expect(a.text()).not.toBe("dbcaZ");
    expect(["badcZ", "dcbaZ"].includes(a.text())).toBe(true);
  });
});
