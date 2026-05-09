import { decode as mpDecode, encode as mpEncode } from "@msgpack/msgpack";
import type { Id, Op } from "../crdt/types";
import type { SyncMessage } from "../sync/sync";

const MSG_OP = 0;
const MSG_SYNC_REQUEST = 1;
const MSG_SYNC_DELTA = 2;

const OP_INSERT = 0;
const OP_DELETE = 1;
const OP_RUN_INSERT = 2;

function makeInterner(): { dict: string[]; ref: (replica: string) => number } {
  const dict: string[] = [];
  const index = new Map<string, number>();
  const ref = (replica: string): number => {
    let i = index.get(replica);
    if (i === undefined) {
      i = dict.length;
      index.set(replica, i);
      dict.push(replica);
    }
    return i;
  };
  return { dict, ref };
}

type PositionalOp =
  | [typeof OP_INSERT, number, number, number | null, number | null, string]
  | [typeof OP_DELETE, number, number, number, number]
  | [typeof OP_RUN_INSERT, number, number, number | null, number | null, string];

function encodeOp(op: Op, ref: (r: string) => number): PositionalOp {
  if (op.type === "insert") {
    return [
      OP_INSERT,
      op.id.counter,
      ref(op.id.replica),
      op.parent ? op.parent.counter : null,
      op.parent ? ref(op.parent.replica) : null,
      op.value,
    ];
  }
  return [
    OP_DELETE,
    op.id.counter,
    ref(op.id.replica),
    op.target.counter,
    ref(op.target.replica),
  ];
}

function encodeOpsCoalesced(ops: readonly Op[], ref: (r: string) => number): PositionalOp[] {
  const out: PositionalOp[] = [];
  let i = 0;
  while (i < ops.length) {
    const op = ops[i]!;
    if (op.type !== "insert") {
      out.push(encodeOp(op, ref));
      i += 1;
      continue;
    }
    let j = i + 1;
    let lastCounter = op.id.counter;
    let values = op.value;
    while (j < ops.length) {
      const next = ops[j]!;
      if (next.type !== "insert") break;
      if (next.id.replica !== op.id.replica) break;
      if (next.id.counter !== lastCounter + 1) break;
      if (
        !next.parent ||
        next.parent.counter !== lastCounter ||
        next.parent.replica !== op.id.replica
      ) {
        break;
      }
      values += next.value;
      lastCounter = next.id.counter;
      j += 1;
    }
    if (j - i >= 2) {
      out.push([
        OP_RUN_INSERT,
        op.id.counter,
        ref(op.id.replica),
        op.parent ? op.parent.counter : null,
        op.parent ? ref(op.parent.replica) : null,
        values,
      ]);
    } else {
      out.push(encodeOp(op, ref));
    }
    i = j;
  }
  return out;
}

function encodeSeenEntry(s: string, ref: (r: string) => number): [number, number] {
  const at = s.indexOf("@");
  if (at < 0) throw new Error(`malformed seen-id key: ${s}`);
  const counter = Number(s.slice(0, at));
  if (!Number.isFinite(counter)) throw new Error(`bad counter in seen-id: ${s}`);
  return [counter, ref(s.slice(at + 1))];
}

export function encode(msg: SyncMessage): Uint8Array {
  const { dict, ref } = makeInterner();
  let payload: unknown;
  let tag: number;

  switch (msg.type) {
    case "op":
      tag = MSG_OP;
      payload = encodeOp(msg.op, ref);
      break;
    case "sync-request":
      tag = MSG_SYNC_REQUEST;
      payload = msg.seen.map((s) => encodeSeenEntry(s, ref));
      break;
    case "sync-delta":
      tag = MSG_SYNC_DELTA;
      payload = encodeOpsCoalesced(msg.ops, ref);
      break;
  }

  return mpEncode([tag, dict, payload]);
}

function makeLookup(dict: string[]): (i: number) => string {
  return (i) => {
    if (!Number.isInteger(i) || i < 0 || i >= dict.length) {
      throw new Error(`replica-ref out of range: ${i}`);
    }
    return dict[i]!;
  };
}

function decodeId(counter: number, repRef: number, lookup: (i: number) => string): Id {
  return { counter, replica: lookup(repRef) };
}

function decodeOp(arr: unknown, lookup: (i: number) => string): Op {
  if (!Array.isArray(arr)) throw new Error("op is not an array");
  const [opTag, counter, repRef, arg3, arg4, arg5] = arr as [
    number,
    number,
    number,
    number | null,
    number | null,
    string | undefined,
  ];
  if (opTag === OP_INSERT) {
    const id = decodeId(counter, repRef, lookup);
    const parent =
      arg3 === null || arg4 === null ? null : decodeId(arg3, arg4, lookup);
    if (typeof arg5 !== "string") throw new Error("insert missing value");
    return { type: "insert", id, parent, value: arg5 };
  }
  if (opTag === OP_DELETE) {
    const id = decodeId(counter, repRef, lookup);
    if (arg3 === null || arg4 === null) throw new Error("delete missing target");
    const target = decodeId(arg3, arg4, lookup);
    return { type: "delete", id, target };
  }
  throw new Error(`unknown op tag ${opTag}`);
}

function decodeOpOrRun(arr: unknown, lookup: (i: number) => string): Op[] {
  if (!Array.isArray(arr)) throw new Error("op is not an array");
  const opTag = (arr as unknown[])[0];
  if (opTag !== OP_RUN_INSERT) return [decodeOp(arr, lookup)];
  const [, startCounter, repRef, parentCounter, parentRepRef, values] = arr as [
    number,
    number,
    number,
    number | null,
    number | null,
    string,
  ];
  if (typeof values !== "string" || values.length === 0) {
    throw new Error("run-insert missing values");
  }
  const replica = lookup(repRef);
  const rootParent =
    parentCounter === null || parentRepRef === null
      ? null
      : decodeId(parentCounter, parentRepRef, lookup);
  const out: Op[] = [];
  for (let k = 0; k < values.length; k++) {
    const id: Id = { counter: startCounter + k, replica };
    const parent: Id | null =
      k === 0
        ? rootParent
        : { counter: startCounter + k - 1, replica };
    out.push({ type: "insert", id, parent, value: values[k]! });
  }
  return out;
}

function decodeSeenEntry(arr: unknown, lookup: (i: number) => string): string {
  if (!Array.isArray(arr) || arr.length !== 2) {
    throw new Error("malformed seen entry");
  }
  const [counter, repRef] = arr as [number, number];
  return `${counter}@${lookup(repRef)}`;
}

export function decode(raw: Uint8Array | ArrayBuffer): SyncMessage {
  const decoded = mpDecode(raw);
  if (!Array.isArray(decoded) || decoded.length !== 3) {
    throw new Error("unexpected wire shape");
  }
  const [tag, dict, payload] = decoded as [number, string[], unknown];
  if (!Array.isArray(dict)) throw new Error("replica dict missing");
  const lookup = makeLookup(dict);

  switch (tag) {
    case MSG_OP:
      return { type: "op", op: decodeOp(payload, lookup) };
    case MSG_SYNC_REQUEST: {
      if (!Array.isArray(payload)) throw new Error("seen payload not an array");
      return { type: "sync-request", seen: payload.map((e) => decodeSeenEntry(e, lookup)) };
    }
    case MSG_SYNC_DELTA: {
      if (!Array.isArray(payload)) throw new Error("delta payload not an array");
      const ops: Op[] = [];
      for (const entry of payload) {
        for (const op of decodeOpOrRun(entry, lookup)) ops.push(op);
      }
      return { type: "sync-delta", ops };
    }
    default:
      throw new Error(`unknown message tag ${tag}`);
  }
}
