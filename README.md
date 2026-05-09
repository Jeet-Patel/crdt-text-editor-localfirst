# Local-First Collaborative Editor

Local-first collaborative text editor in TypeScript. Custom RGA CRDT,
anti-entropy sync over WebRTC, IndexedDB persistence, CodeMirror 6 editor.

## Run

```
bun install
bun run signal     # signaling server (separate terminal)
bun run dev        # editor
```

## Tests and benchmarks

```
bun test           # unit + property tests
bun run eval       # synthetic workloads vs. Yjs
bun run bench      # automerge-perf trace vs. Yjs
```
