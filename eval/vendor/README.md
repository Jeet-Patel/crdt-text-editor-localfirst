# Vendored evaluation datasets

## `automerge-perf-trace.js`

**Source**: https://github.com/automerge/automerge-perf/blob/master/edit-by-index/editing-trace.js

**Retrieved**: 2026-04-20

**License**: MIT (per the automerge-perf repo)

**Content**: a linearized edit trace of Martin Kleppmann typing the source LaTeX of his paper *A Conflict-Free Replicated JSON Datatype* (Kleppmann & Beresford, IEEE TPDS 2017). Single user, character-by-character. Cursor movements were stripped in the "edit-by-index" variant, leaving only insert/delete ops at specific document positions.

- **259,778 edits** (insertions + deletions combined)
- **Final document length**: 104,852 characters
- **File size**: ~4.4 MB

**Format** (each `edits[i]` is a 3-tuple):
```
[index: number, deleteCount: number, inserted: string | undefined]
```
Matches `Array.prototype.splice(index, deleteCount, ...inserted)` semantics: delete `deleteCount` items starting at `index`, then insert `inserted` (if present).

**Local modification**: the upstream file exports via CommonJS only. We appended an ES-module `export { edits, finalText };` at the end of the file so bun's ESM loader can consume it. The original data is unchanged.

**Citation**:
- Martin Kleppmann and Alastair R. Beresford, "A Conflict-Free Replicated JSON Datatype," *IEEE Transactions on Parallel and Distributed Systems*, vol. 28, no. 10, pp. 2733–2746, 2017. DOI: [10.1109/TPDS.2017.2697382](https://doi.org/10.1109/TPDS.2017.2697382)

Used by multiple CRDT benchmark reports (Yjs, Automerge-core, Fugue/FugueMax) as the standard real-world editing trace.
