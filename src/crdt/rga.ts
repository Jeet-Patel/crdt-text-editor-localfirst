import { LamportClock } from "./clock";
import { idKey, idLess, type Id, type Item, type Op, type ReplicaId } from "./types";

export interface DocEdit {
  from: number;
  to: number;
  insert: string;
}

interface Run {
  startId: Id;
  parent: Id | null;
  values: string;
  deleted: boolean[];
  visibleLength: number;
}

interface RunLoc {
  runIdx: number;
  offset: number;
}

export class RGA {
  private readonly clock: LamportClock;
  private readonly runs: Run[] = [];
  private readonly index: Map<string, RunLoc> = new Map();
  private totalVisible = 0;

  constructor(replica: ReplicaId) {
    this.clock = new LamportClock(replica);
  }

  get replicaId(): ReplicaId {
    return this.clock.replica;
  }

  toString(): string {
    let out = "";
    for (const r of this.runs) {
      if (r.visibleLength === r.values.length) {
        out += r.values;
      } else {
        for (let k = 0; k < r.values.length; k++) {
          if (!r.deleted[k]) out += r.values[k];
        }
      }
    }
    return out;
  }

  length(): number {
    return this.totalVisible;
  }

  dump(): readonly Item[] {
    const items: Item[] = [];
    for (const r of this.runs) {
      for (let k = 0; k < r.values.length; k++) {
        const id: Id = { counter: r.startId.counter + k, replica: r.startId.replica };
        const parent: Id | null =
          k === 0 ? r.parent : { counter: r.startId.counter + k - 1, replica: r.startId.replica };
        items.push({ id, parent, value: r.values[k]!, deleted: r.deleted[k]! });
      }
    }
    return items;
  }

  hasId(id: Id): boolean {
    return this.index.has(idKey(id));
  }

  runCount(): number {
    return this.runs.length;
  }

  serializeRuns(): unknown {
    return this.runs.map((r) => ({
      startId: r.startId,
      parent: r.parent,
      values: r.values,
      deleted: this.packDeleted(r.deleted),
    }));
  }

  private packDeleted(bits: readonly boolean[]): string {
    let s = "";
    for (const b of bits) s += b ? "1" : "0";
    return s;
  }

  localInsert(pos: number, value: string): { ops: Op[]; edit: DocEdit | null } {
    if (pos < 0 || pos > this.totalVisible) throw new Error(`insert pos ${pos} out of range`);
    if (value.length === 0) return { ops: [], edit: null };
    const ops: Op[] = [];
    let parent = this.idAtVisiblePos(pos - 1);
    for (const ch of value) {
      const id = this.clock.tick();
      const op: Op = { type: "insert", id, parent, value: ch };
      this.integrateInsert(op);
      ops.push(op);
      parent = id;
    }
    return { ops, edit: { from: pos, to: pos, insert: value } };
  }

  localDelete(pos: number, count = 1): { ops: Op[]; edit: DocEdit | null } {
    if (count <= 0) return { ops: [], edit: null };
    const ops: Op[] = [];
    for (let k = 0; k < count; k++) {
      const loc = this.visiblePosToLoc(pos);
      if (!loc) throw new Error(`delete pos ${pos} out of range`);
      const run = this.runs[loc.runIdx]!;
      const targetId: Id = {
        counter: run.startId.counter + loc.offset,
        replica: run.startId.replica,
      };
      run.deleted[loc.offset] = true;
      run.visibleLength -= 1;
      this.totalVisible -= 1;
      const id = this.clock.tick();
      ops.push({ type: "delete", id, target: targetId });
    }
    return { ops, edit: { from: pos, to: pos + count, insert: "" } };
  }

  applyRemote(op: Op): DocEdit | null {
    this.clock.observe(op.id);
    if (op.type === "insert") {
      if (this.index.has(idKey(op.id))) return null;
      return this.integrateInsert(op);
    }
    const loc = this.index.get(idKey(op.target));
    if (!loc) throw new Error(`delete references unknown target ${idKey(op.target)}`);
    const run = this.runs[loc.runIdx]!;
    if (run.deleted[loc.offset]) return null;
    const visiblePos = this.visibleCountBefore(loc.runIdx, loc.offset);
    run.deleted[loc.offset] = true;
    run.visibleLength -= 1;
    this.totalVisible -= 1;
    return { from: visiblePos, to: visiblePos + 1, insert: "" };
  }

  private integrateInsert(op: Op & { type: "insert" }): DocEdit {
    const parent = op.parent;

    let insertRunIdx: number;

    if (parent === null) {
      insertRunIdx = this.walkToInsertionPoint(0, op);
    } else {
      const pLoc = this.index.get(idKey(parent));
      if (!pLoc) throw new Error(`insert references unknown parent ${idKey(parent)}`);
      const pRun = this.runs[pLoc.runIdx]!;
      if (pLoc.offset + 1 < pRun.values.length) {
        const siblingId: Id = {
          counter: pRun.startId.counter + pLoc.offset + 1,
          replica: pRun.startId.replica,
        };
        if (idLess(siblingId, op.id)) {
          this.splitRunAt(pLoc.runIdx, pLoc.offset + 1);
          insertRunIdx = pLoc.runIdx + 1;
        } else {
          insertRunIdx = this.walkToInsertionPoint(pLoc.runIdx + 1, op);
        }
      } else {
        insertRunIdx = this.walkToInsertionPoint(pLoc.runIdx + 1, op);
      }
    }

    const prev = insertRunIdx > 0 ? this.runs[insertRunIdx - 1]! : null;
    if (prev && this.canExtend(prev, op)) {
      const offset = prev.values.length;
      prev.values += op.value;
      prev.deleted.push(false);
      prev.visibleLength += 1;
      this.totalVisible += 1;
      this.index.set(idKey(op.id), { runIdx: insertRunIdx - 1, offset });
      const visiblePos = this.visibleCountBefore(insertRunIdx - 1, offset);
      return { from: visiblePos, to: visiblePos, insert: op.value };
    }

    const newRun: Run = {
      startId: op.id,
      parent: op.parent,
      values: op.value,
      deleted: [false],
      visibleLength: 1,
    };
    this.runs.splice(insertRunIdx, 0, newRun);
    this.totalVisible += 1;
    this.reindexFrom(insertRunIdx);
    const visiblePos = this.visibleCountBefore(insertRunIdx, 0);
    return { from: visiblePos, to: visiblePos, insert: op.value };
  }

  private walkToInsertionPoint(startRunIdx: number, op: Op & { type: "insert" }): number {
    const opParentPos = this.parentPos(op.parent);
    let ri = startRunIdx;
    while (ri < this.runs.length) {
      const r = this.runs[ri]!;
      const rParentPos = this.parentPos(r.parent);
      const cmp = cmpPos(rParentPos, opParentPos);
      if (cmp < 0) break;
      if (cmp === 0 && idLess(r.startId, op.id)) break;
      ri += 1;
    }
    return ri;
  }

  private parentPos(p: Id | null): [number, number] {
    if (p === null) return [-1, -1];
    const loc = this.index.get(idKey(p));
    if (!loc) throw new Error(`unknown id referenced ${idKey(p)}`);
    return [loc.runIdx, loc.offset];
  }

  private canExtend(prev: Run, op: Op & { type: "insert" }): boolean {
    if (prev.values.length === 0) return false;
    if (op.parent === null) return false;
    const lastCounter = prev.startId.counter + prev.values.length - 1;
    const lastReplica = prev.startId.replica;
    return (
      op.parent.counter === lastCounter &&
      op.parent.replica === lastReplica &&
      op.id.counter === lastCounter + 1 &&
      op.id.replica === lastReplica
    );
  }

  private splitRunAt(runIdx: number, offset: number): void {
    const run = this.runs[runIdx]!;
    if (offset <= 0 || offset >= run.values.length) {
      throw new Error(`splitRunAt out of range: offset=${offset} len=${run.values.length}`);
    }
    const firstValues = run.values.slice(0, offset);
    const firstDeleted = run.deleted.slice(0, offset);
    const secondValues = run.values.slice(offset);
    const secondDeleted = run.deleted.slice(offset);
    const secondRun: Run = {
      startId: {
        counter: run.startId.counter + offset,
        replica: run.startId.replica,
      },
      parent: {
        counter: run.startId.counter + offset - 1,
        replica: run.startId.replica,
      },
      values: secondValues,
      deleted: secondDeleted,
      visibleLength: countFalse(secondDeleted),
    };
    run.values = firstValues;
    run.deleted = firstDeleted;
    run.visibleLength = countFalse(firstDeleted);
    this.runs.splice(runIdx + 1, 0, secondRun);
    this.reindexFrom(runIdx + 1);
  }

  private reindexFrom(startRunIdx: number): void {
    for (let ri = startRunIdx; ri < this.runs.length; ri++) {
      const r = this.runs[ri]!;
      for (let off = 0; off < r.values.length; off++) {
        const id: Id = { counter: r.startId.counter + off, replica: r.startId.replica };
        this.index.set(idKey(id), { runIdx: ri, offset: off });
      }
    }
  }

  private visibleCountBefore(runIdx: number, offset: number): number {
    let n = 0;
    for (let ri = 0; ri < runIdx; ri++) n += this.runs[ri]!.visibleLength;
    const r = this.runs[runIdx]!;
    if (r.visibleLength === r.values.length) {
      return n + offset;
    }
    for (let k = 0; k < offset; k++) if (!r.deleted[k]) n += 1;
    return n;
  }

  private idAtVisiblePos(visiblePos: number): Id | null {
    if (visiblePos < 0) return null;
    let remaining = visiblePos;
    for (let ri = 0; ri < this.runs.length; ri++) {
      const r = this.runs[ri]!;
      if (remaining >= r.visibleLength) {
        remaining -= r.visibleLength;
        continue;
      }
      const off = this.offsetInRunForVisible(r, remaining);
      return { counter: r.startId.counter + off, replica: r.startId.replica };
    }
    throw new Error(`visible pos ${visiblePos} not found`);
  }

  private visiblePosToLoc(visiblePos: number): RunLoc | null {
    if (visiblePos < 0) return null;
    let remaining = visiblePos;
    for (let ri = 0; ri < this.runs.length; ri++) {
      const r = this.runs[ri]!;
      if (remaining >= r.visibleLength) {
        remaining -= r.visibleLength;
        continue;
      }
      const off = this.offsetInRunForVisible(r, remaining);
      return { runIdx: ri, offset: off };
    }
    return null;
  }

  private offsetInRunForVisible(r: Run, visibleWithin: number): number {
    if (r.visibleLength === r.values.length) {
      return visibleWithin;
    }
    let count = -1;
    for (let k = 0; k < r.values.length; k++) {
      if (!r.deleted[k]) count += 1;
      if (count === visibleWithin) return k;
    }
    throw new Error(`visible offset ${visibleWithin} not found within run`);
  }
}

function cmpPos(a: [number, number], b: [number, number]): number {
  return a[0] - b[0] || a[1] - b[1];
}

function countFalse(bits: readonly boolean[]): number {
  let n = 0;
  for (const b of bits) if (!b) n += 1;
  return n;
}
