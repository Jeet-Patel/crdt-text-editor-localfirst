import * as Y from "yjs";
import { encode as mpEncode } from "@msgpack/msgpack";
import { RGA } from "../src/crdt/rga";
import type { Op } from "../src/crdt/types";
import { encode } from "../src/net/protocol";
// @ts-expect-error
import { edits, finalText } from "./vendor/automerge-perf-trace.js";

interface BenchResult {
  impl: "rga" | "yjs";
  edits: number;
  finalLength: number;
  runtimeMs: number;
  opsPerMs: number;
  broadcastBytes: number;
  broadcastBytesPerChar: number;
  catchupBytes: number;
  catchupBytesPerChar: number;
  docBytes: number;
  docBytesPerChar: number;
  heapUsedDeltaMB: number;
  matchesFinalText: boolean;
}

type Edit = [index: number, deleteCount: number, inserted?: string];

function forceGC(): void {
  const g = (globalThis as { Bun?: { gc: (force: boolean) => void } }).Bun;
  g?.gc(true);
}

function heapUsedMB(): number {
  return process.memoryUsage().heapUsed / (1024 * 1024);
}

function benchRGA(trace: Edit[], target: string): BenchResult {
  forceGC();
  const heapBefore = heapUsedMB();

  const rga = new RGA("bench-replica");
  const ops: Op[] = [];
  let broadcastBytes = 0;

  const start = performance.now();
  for (let i = 0; i < trace.length; i++) {
    const [pos, del, ch] = trace[i]!;
    if (del > 0) {
      const { ops: delOps } = rga.localDelete(pos, del);
      for (const op of delOps) {
        ops.push(op);
        broadcastBytes += encode({ type: "op", op }).byteLength;
      }
    }
    if (ch !== undefined && ch.length > 0) {
      const { ops: insOps } = rga.localInsert(pos, ch);
      for (const op of insOps) {
        ops.push(op);
        broadcastBytes += encode({ type: "op", op }).byteLength;
      }
    }
  }
  const runtimeMs = performance.now() - start;

  const finalLength = rga.length();
  const catchupBytes = encode({ type: "sync-delta", ops }).byteLength;
  const docBytes = mpEncode(rga.serializeRuns()).byteLength;
  const matchesFinalText = rga.toString() === target;

  forceGC();
  const heapAfter = heapUsedMB();

  return {
    impl: "rga",
    edits: trace.length,
    finalLength,
    runtimeMs,
    opsPerMs: trace.length / runtimeMs,
    broadcastBytes,
    broadcastBytesPerChar: finalLength === 0 ? 0 : broadcastBytes / finalLength,
    catchupBytes,
    catchupBytesPerChar: finalLength === 0 ? 0 : catchupBytes / finalLength,
    docBytes,
    docBytesPerChar: finalLength === 0 ? 0 : docBytes / finalLength,
    heapUsedDeltaMB: Math.max(0, heapAfter - heapBefore),
    matchesFinalText,
  };
}

function benchYjs(trace: Edit[], target: string): BenchResult {
  forceGC();
  const heapBefore = heapUsedMB();

  const doc = new Y.Doc();
  const ytext = doc.getText("t");

  let broadcastBytes = 0;
  doc.on("updateV2", (update: Uint8Array) => {
    broadcastBytes += update.byteLength;
  });

  const start = performance.now();
  for (let i = 0; i < trace.length; i++) {
    const [pos, del, ch] = trace[i]!;
    if (del > 0) ytext.delete(pos, del);
    if (ch !== undefined && ch.length > 0) ytext.insert(pos, ch);
  }
  const runtimeMs = performance.now() - start;

  const finalLength = ytext.length;
  const full = Y.encodeStateAsUpdateV2(doc);
  const catchupBytes = full.byteLength;
  const docBytes = full.byteLength;
  const matchesFinalText = ytext.toString() === target;

  forceGC();
  const heapAfter = heapUsedMB();

  return {
    impl: "yjs",
    edits: trace.length,
    finalLength,
    runtimeMs,
    opsPerMs: trace.length / runtimeMs,
    broadcastBytes,
    broadcastBytesPerChar: finalLength === 0 ? 0 : broadcastBytes / finalLength,
    catchupBytes,
    catchupBytesPerChar: finalLength === 0 ? 0 : catchupBytes / finalLength,
    docBytes,
    docBytesPerChar: finalLength === 0 ? 0 : docBytes / finalLength,
    heapUsedDeltaMB: Math.max(0, heapAfter - heapBefore),
    matchesFinalText,
  };
}

function printRow(r: BenchResult): void {
  const fields: Array<[string, string]> = [
    ["impl", r.impl],
    ["edits", r.edits.toLocaleString()],
    ["finalLen", r.finalLength.toLocaleString()],
    ["matches finalText", r.matchesFinalText ? "yes" : "NO"],
    ["runtime", `${r.runtimeMs.toFixed(0)} ms`],
    ["ops/ms", r.opsPerMs.toFixed(1)],
    ["broadcast", `${(r.broadcastBytes / 1024).toFixed(0)} KB (${r.broadcastBytesPerChar.toFixed(1)} B/char)`],
    ["catchup", `${(r.catchupBytes / 1024).toFixed(0)} KB (${r.catchupBytesPerChar.toFixed(1)} B/char)`],
    ["doc", `${(r.docBytes / 1024).toFixed(0)} KB (${r.docBytesPerChar.toFixed(1)} B/char)`],
    ["heap Δ", `${r.heapUsedDeltaMB.toFixed(1)} MB`],
  ];
  for (const [k, v] of fields) console.log(`  ${k.padEnd(20)} ${v}`);
}

export function runAutomergePerf(): void {
  const trace = edits as Edit[];
  const target = finalText as string;

  console.log("=".repeat(78));
  console.log(" automerge-perf benchmark (Kleppmann & Beresford 2017 editing trace)");
  console.log("=".repeat(78));
  console.log(` trace length: ${trace.length.toLocaleString()} edits`);
  console.log(` target final-doc length: ${target.length.toLocaleString()} chars`);
  console.log();

  console.log("--- our RGA ---");
  const rgaResult = benchRGA(trace, target);
  printRow(rgaResult);
  console.log();

  console.log("--- Yjs baseline ---");
  const yjsResult = benchYjs(trace, target);
  printRow(yjsResult);
  console.log();

  console.log("--- ratios (RGA / Yjs) ---");
  const ratio = (a: number, b: number) => (b === 0 ? "—" : `${(a / b).toFixed(1)}×`);
  console.log(`  runtime          ${ratio(rgaResult.runtimeMs, yjsResult.runtimeMs)}`);
  console.log(`  broadcast/char   ${ratio(rgaResult.broadcastBytesPerChar, yjsResult.broadcastBytesPerChar)}`);
  console.log(`  catchup/char     ${ratio(rgaResult.catchupBytesPerChar, yjsResult.catchupBytesPerChar)}`);
  console.log(`  doc/char         ${ratio(rgaResult.docBytesPerChar, yjsResult.docBytesPerChar)}`);
  console.log(`  heap Δ           ${ratio(rgaResult.heapUsedDeltaMB, yjsResult.heapUsedDeltaMB)}`);

  if (!rgaResult.matchesFinalText || !yjsResult.matchesFinalText) {
    console.error("\nFINAL TEXT MISMATCH — check correctness before interpreting numbers.");
    process.exit(1);
  }
}

if (import.meta.main) runAutomergePerf();
