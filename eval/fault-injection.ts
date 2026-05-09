import { MockNetwork } from "../src/sync/mock-network";
import type { Command, Trace } from "./traces";

export interface FaultResult {
  scenario: string;
  trace: string;
  messagesBroadcast: number;
  messagesDelivered: number;
  convergedAfterCatchup: boolean;
  finalLengths: number[];
}

export function runFaultScenario(
  trace: Trace,
  opts: {
    name: string;
    dropRate?: number;
    reorder?: boolean;
    partitionDuringTrace?: [number, number];
    seed?: number;
  },
): FaultResult {
  const rng = mulberry32(opts.seed ?? 42);
  const net = new MockNetwork();
  const ids = new Array(trace.numReplicas).fill(0).map((_, i) => `R${i}`);
  for (const id of ids) net.register(id);
  net.connectAll();
  if (opts.partitionDuringTrace) {
    const [a, b] = opts.partitionDuringTrace;
    net.disconnect(ids[a]!, ids[b]!);
  }

  let messagesBroadcast = 0;
  let messagesDelivered = 0;

  for (const c of trace.commands) {
    net.defer(() => applyCommand(net, ids, c));
    net.drain((q) => {
      messagesBroadcast += q.length;
      let out = q.slice();
      if (opts.dropRate && opts.dropRate > 0) {
        out = out.filter(() => rng() >= opts.dropRate!);
      }
      if (opts.reorder) out = shuffle(out, rng);
      messagesDelivered += out.length;
      return out;
    });
  }

  net.defer(() => {
    if (opts.partitionDuringTrace) {
      const [a, b] = opts.partitionDuringTrace;
      net.connect(ids[a]!, ids[b]!);
    }
    net.connectAll();
  });
  net.drain((q) => q.slice());
  net.defer(() => net.connectAll());
  net.drain((q) => q.slice());

  const strings = ids.map((id) => net.engine(id).rga.toString());
  const convergedAfterCatchup = strings.every((s) => s === strings[0]);

  return {
    scenario: opts.name,
    trace: trace.name,
    messagesBroadcast,
    messagesDelivered,
    convergedAfterCatchup,
    finalLengths: strings.map((s) => s.length),
  };
}

function applyCommand(net: MockNetwork, ids: string[], c: Command): void {
  const eng = net.engine(ids[c.rep]!);
  const len = eng.rga.length();
  if (c.kind === "insert") {
    eng.localInsert(Math.max(0, Math.min(c.pos, len)), c.text);
  } else {
    if (len === 0) return;
    eng.localDelete(Math.max(0, Math.min(c.pos, len - 1)), Math.min(c.count, len));
  }
}

function mulberry32(seed: number) {
  let a = (seed | 0) || 1;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(xs: T[], rng: () => number): T[] {
  const out = xs.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
