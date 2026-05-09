import { runAutomergePerf } from "./automerge-perf";
import { runFaultScenario } from "./fault-injection";
import { runRGA, runYjs, type TraceMetrics } from "./metrics";
import {
  backwardInsertion,
  concurrentTyping,
  longDocLateJoiner,
  randomEdits,
  sequentialTyping,
  type Trace,
} from "./traces";

const TRACES: Trace[] = [
  sequentialTyping(5000),
  concurrentTyping(2000),
  backwardInsertion(500),
  randomEdits(1500, 3),
  longDocLateJoiner(10000),
];

function printTable(rows: TraceMetrics[]): void {
  const header = [
    "trace",
    "impl",
    "len",
    "broadcast B",
    "B/char",
    "catch-up B",
    "B/char",
    "doc B",
    "B/char",
    "ms",
  ];
  const widths = header.map((h) => h.length);
  const fmt = (r: TraceMetrics) => [
    r.trace,
    r.impl,
    r.finalLength.toString(),
    r.broadcastBytes.toString(),
    r.broadcastBytesPerChar.toFixed(1),
    r.catchupBytes.toString(),
    r.catchupBytesPerChar.toFixed(1),
    r.docBytes.toString(),
    r.docBytesPerChar.toFixed(1),
    r.runtimeMs.toFixed(1),
  ];
  for (const r of rows) fmt(r).forEach((s, i) => (widths[i] = Math.max(widths[i]!, s.length)));
  const line = (cols: string[]) =>
    cols.map((c, i) => c.padEnd(widths[i]!)).join("  ");
  console.log(line(header));
  console.log(widths.map((w) => "-".repeat(w)).join("  "));
  for (const r of rows) console.log(line(fmt(r)));
}

function compareRatios(rows: TraceMetrics[]): void {
  const byTrace = new Map<string, { rga?: TraceMetrics; yjs?: TraceMetrics }>();
  for (const r of rows) {
    const e = byTrace.get(r.trace) ?? {};
    e[r.impl] = r;
    byTrace.set(r.trace, e);
  }
  console.log("\nRGA-vs-Yjs ratios (higher = RGA is costlier):");
  console.log("trace".padEnd(28), "broadcast/char  catchup/char  doc/char");
  for (const [name, { rga, yjs }] of byTrace) {
    if (!rga || !yjs) continue;
    const r = (a: number, b: number) => (b === 0 ? "—" : (a / b).toFixed(1) + "x");
    console.log(
      name.padEnd(28),
      r(rga.broadcastBytesPerChar, yjs.broadcastBytesPerChar).padStart(14),
      r(rga.catchupBytesPerChar, yjs.catchupBytesPerChar).padStart(13),
      r(rga.docBytesPerChar, yjs.docBytesPerChar).padStart(9),
    );
  }
}

function runFaults(): void {
  console.log("\nFault-injection scenarios (drop / reorder / partition):");
  const scenarios = [
    {
      trace: randomEdits(60, 3, 7),
      opts: { name: "drop-10%", dropRate: 0.1, seed: 1 },
    },
    {
      trace: randomEdits(60, 3, 7),
      opts: { name: "drop-30%", dropRate: 0.3, seed: 2 },
    },
    {
      trace: randomEdits(60, 3, 7),
      opts: { name: "reorder", reorder: true, seed: 3 },
    },
    {
      trace: randomEdits(60, 3, 7),
      opts: { name: "drop+reorder", dropRate: 0.2, reorder: true, seed: 4 },
    },
    {
      trace: randomEdits(60, 3, 7),
      opts: {
        name: "partition-R0-R1",
        partitionDuringTrace: [0, 1] as [number, number],
        seed: 5,
      },
    },
  ];
  console.log("scenario".padEnd(20), "trace".padEnd(15), "sent".padStart(6), "delivered".padStart(10), "converged".padStart(10));
  for (const { trace, opts } of scenarios) {
    const r = runFaultScenario(trace, opts);
    console.log(
      r.scenario.padEnd(20),
      r.trace.padEnd(15),
      r.messagesBroadcast.toString().padStart(6),
      r.messagesDelivered.toString().padStart(10),
      (r.convergedAfterCatchup ? "yes" : "NO").padStart(10),
    );
  }
}

function printLocalFirstScorecard(): void {
  console.log("\nLocal-first ideals scorecard (Kleppmann et al., 2019):");
  const ideals: Array<[string, "✓" | "partial" | "✗", string]> = [
    [
      "1. No spinners / fast local",
      "✓",
      "local edits apply synchronously; no network round-trip gates typing",
    ],
    [
      "2. Not trapped on one device",
      "partial",
      "WebRTC sync across tabs works; cross-device requires discovery (signaling server)",
    ],
    [
      "3. Network is optional",
      "✓",
      "full replica local; offline edits queued + reconciled on reconnect (verified)",
    ],
    [
      "4. Seamless collaboration",
      "✓",
      "multi-user concurrent edits converge via CRDT; cursor auto-maps through remote edits",
    ],
    [
      "5. The Long Now",
      "\u2713",
      "MessagePack wire (documented spec), no proprietary server, IndexedDB persistence across reloads (Phase 2)",
    ],
    [
      "6. Security & privacy by default",
      "partial",
      "signaling server never sees doc data (\"cloud peer\" model); WebRTC data channels are DTLS-encrypted; no E2E auth / access control layer",
    ],
    [
      "7. You own your data",
      "✓",
      "no central store, no account, no vendor lock-in; shut off the signaling server and existing channels keep working (verified)",
    ],
  ];
  for (const [ideal, mark, note] of ideals) {
    console.log(`  ${mark.padEnd(7)} ${ideal}`);
    console.log(`           ${note}`);
  }
}

function main(): void {
  console.log("=".repeat(78));
  console.log(" Local-First Editor: Metrics");
  console.log("=".repeat(78));

  const rows: TraceMetrics[] = [];
  for (const tr of TRACES) {
    rows.push(runRGA(tr));
    rows.push(runYjs(tr));
  }
  printTable(rows);
  compareRatios(rows);

  runFaults();
  printLocalFirstScorecard();

  console.log("");
  runAutomergePerf();
}

main();
