export type Command =
  | { rep: number; kind: "insert"; pos: number; text: string }
  | { rep: number; kind: "delete"; pos: number; count: number };

export interface Trace {
  name: string;
  description: string;
  numReplicas: number;
  commands: Command[];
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

export function sequentialTyping(chars: number): Trace {
  const corpus =
    "The quick brown fox jumps over the lazy dog. " +
    "Sphinx of black quartz, judge my vow. " +
    "Pack my box with five dozen liquor jugs. ";
  const commands: Command[] = [];
  for (let i = 0; i < chars; i++) {
    commands.push({ rep: 0, kind: "insert", pos: i, text: corpus[i % corpus.length]! });
  }
  return {
    name: "sequential-typing",
    description: `one replica types ${chars} chars char-by-char`,
    numReplicas: 1,
    commands,
  };
}

export function concurrentTyping(chars: number): Trace {
  const commands: Command[] = [];
  for (let i = 0; i < chars; i++) {
    commands.push({ rep: 0, kind: "insert", pos: i, text: "a" });
    commands.push({ rep: 1, kind: "insert", pos: i, text: "b" });
  }
  return {
    name: "concurrent-end-typing",
    description: `two replicas each insert ${chars} chars at their own current end`,
    numReplicas: 2,
    commands,
  };
}

export function backwardInsertion(chars: number): Trace {
  const commands: Command[] = [];
  for (let i = 0; i < chars; i++) {
    commands.push({ rep: 0, kind: "insert", pos: 0, text: "x" });
    commands.push({ rep: 1, kind: "insert", pos: 0, text: "y" });
  }
  return {
    name: "backward-insertion",
    description: `two replicas repeatedly insert at pos 0 (RGA interleaving pattern)`,
    numReplicas: 2,
    commands,
  };
}

export function randomEdits(opsPerReplica: number, numReplicas = 3, seed = 1): Trace {
  const rng = mulberry32(seed);
  const commands: Command[] = [];
  const lens = new Array(numReplicas).fill(0);
  for (let step = 0; step < opsPerReplica; step++) {
    for (let r = 0; r < numReplicas; r++) {
      const doInsert = lens[r] === 0 || rng() < 0.8;
      if (doInsert) {
        const pos = Math.floor(rng() * (lens[r] + 1));
        const ch = String.fromCharCode(97 + Math.floor(rng() * 26));
        commands.push({ rep: r, kind: "insert", pos, text: ch });
        lens[r] += 1;
      } else {
        const pos = Math.floor(rng() * lens[r]);
        commands.push({ rep: r, kind: "delete", pos, count: 1 });
        lens[r] -= 1;
      }
    }
  }
  return {
    name: "random-edits",
    description: `${numReplicas} replicas × ${opsPerReplica} random ops (80% inserts)`,
    numReplicas,
    commands,
  };
}

export function longDocLateJoiner(chars: number): Trace {
  const pre = sequentialTyping(chars);
  return {
    name: "long-doc-late-joiner",
    description: `replica 0 pre-types ${chars} chars, replica 1 joins cold`,
    numReplicas: 2,
    commands: pre.commands,
  };
}
