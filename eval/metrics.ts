import * as Y from "yjs";
import { encode as mpEncode } from "@msgpack/msgpack";
import { RGA } from "../src/crdt/rga";
import type { Op } from "../src/crdt/types";
import { encode } from "../src/net/protocol";
import type { Command, Trace } from "./traces";

export interface TraceMetrics {
  impl: "rga" | "yjs";
  trace: string;
  finalLength: number;
  broadcastBytes: number;
  broadcastBytesPerChar: number;
  catchupBytes: number;
  catchupBytesPerChar: number;
  docBytes: number;
  docBytesPerChar: number;
  runtimeMs: number;
}

export function runRGA(trace: Trace, replica = 0): TraceMetrics {
  const rga = new RGA(`R${replica}`);
  const commands = trace.commands.filter((c) => c.rep === replica);

  let broadcastBytes = 0;
  const emittedOps: Op[] = [];
  const start = performance.now();
  for (const c of commands) {
    const result =
      c.kind === "insert"
        ? rga.localInsert(clampPos(c.pos, rga.length()), c.text)
        : rga.localDelete(clampPos(c.pos, rga.length() - 1), c.count);
    for (const op of result.ops) {
      emittedOps.push(op);
      broadcastBytes += encode({ type: "op", op }).length;
    }
  }
  const runtimeMs = performance.now() - start;

  const finalLength = rga.length();
  const catchupBytes = encode({ type: "sync-delta", ops: emittedOps }).length;
  const docBytes = mpEncode(rga.serializeRuns()).byteLength;

  return {
    impl: "rga",
    trace: trace.name,
    finalLength,
    broadcastBytes,
    broadcastBytesPerChar: safeDiv(broadcastBytes, finalLength),
    catchupBytes,
    catchupBytesPerChar: safeDiv(catchupBytes, finalLength),
    docBytes,
    docBytesPerChar: safeDiv(docBytes, finalLength),
    runtimeMs,
  };
}

export function runYjs(trace: Trace, replica = 0): TraceMetrics {
  const doc = new Y.Doc();
  const ytext = doc.getText("t");
  const commands = trace.commands.filter((c) => c.rep === replica);

  let broadcastBytes = 0;
  doc.on("updateV2", (update: Uint8Array) => {
    broadcastBytes += update.length;
  });

  const start = performance.now();
  for (const c of commands) {
    const len = ytext.length;
    if (c.kind === "insert") {
      ytext.insert(clampPos(c.pos, len), c.text);
    } else {
      const pos = clampPos(c.pos, len - 1);
      ytext.delete(pos, Math.min(c.count, len - pos));
    }
  }
  const runtimeMs = performance.now() - start;

  const finalLength = ytext.length;
  const full = Y.encodeStateAsUpdateV2(doc);
  const catchupBytes = full.length;
  const docBytes = full.length;

  return {
    impl: "yjs",
    trace: trace.name,
    finalLength,
    broadcastBytes,
    broadcastBytesPerChar: safeDiv(broadcastBytes, finalLength),
    catchupBytes,
    catchupBytesPerChar: safeDiv(catchupBytes, finalLength),
    docBytes,
    docBytesPerChar: safeDiv(docBytes, finalLength),
    runtimeMs,
  };
}

function clampPos(pos: number, max: number): number {
  if (max < 0) return 0;
  return Math.max(0, Math.min(pos, max));
}

function safeDiv(a: number, b: number): number {
  return b === 0 ? 0 : a / b;
}
