import { RGA, type DocEdit } from "../crdt/rga";
import { idKey, type Op, type ReplicaId } from "../crdt/types";
import { vvNew, vvObserve, type VersionVector } from "./version-vector";

export type { DocEdit } from "../crdt/rga";

export type SyncMessage =
  | { type: "op"; op: Op }
  | { type: "sync-request"; seen: string[] }
  | { type: "sync-delta"; ops: Op[] };

export interface Transport {
  send(peerId: string, msg: SyncMessage): void;
}

export class SyncEngine {
  readonly rga: RGA;
  private readonly oplog = new Map<ReplicaId, Op[]>();
  private readonly vv: VersionVector = vvNew();
  private readonly seenIds = new Set<string>();
  private readonly peers = new Set<string>();
  private orphans: Op[] = [];
  private readonly transport: Transport;
  private changeListener?: (edits: DocEdit[]) => void;
  private persistListener?: (newOps: Op[]) => void;

  constructor(replica: ReplicaId, transport: Transport) {
    this.rga = new RGA(replica);
    this.transport = transport;
  }

  setChangeListener(cb: (edits: DocEdit[]) => void): void {
    this.changeListener = cb;
  }

  setPersistListener(cb: (newOps: Op[]) => void): void {
    this.persistListener = cb;
  }

  hydrate(ops: Op[]): void {
    const sorted = [...ops].sort((a, b) => a.id.counter - b.id.counter);
    for (const op of sorted) {
      const key = idKey(op.id);
      if (this.seenIds.has(key)) continue;
      this.seenIds.add(key);
      if (!this.canApply(op)) {
        this.orphans.push(op);
        continue;
      }
      this.rga.applyRemote(op);
      this.remember(op);
      this.drainOrphansNoEdits();
    }
  }

  private drainOrphansNoEdits(): void {
    let progress = true;
    while (progress) {
      progress = false;
      const remaining: Op[] = [];
      for (const op of this.orphans) {
        if (this.canApply(op)) {
          this.rga.applyRemote(op);
          this.remember(op);
          progress = true;
        } else {
          remaining.push(op);
        }
      }
      this.orphans = remaining;
    }
  }

  get replicaId(): ReplicaId {
    return this.rga.replicaId;
  }

  get versionVector(): Readonly<VersionVector> {
    return this.vv;
  }

  get connectedPeers(): ReadonlySet<string> {
    return this.peers;
  }

  localInsert(pos: number, value: string): void {
    const { ops } = this.rga.localInsert(pos, value);
    this.recordLocal(ops);
    this.broadcast(ops);
    if (ops.length > 0) this.persistListener?.(ops);
  }

  localDelete(pos: number, count = 1): void {
    const { ops } = this.rga.localDelete(pos, count);
    this.recordLocal(ops);
    this.broadcast(ops);
    if (ops.length > 0) this.persistListener?.(ops);
  }

  onPeerConnect(peerId: string): void {
    this.peers.add(peerId);
    this.transport.send(peerId, {
      type: "sync-request",
      seen: [...this.seenIds],
    });
  }

  onPeerDisconnect(peerId: string): void {
    this.peers.delete(peerId);
  }

  onMessage(peerId: string, msg: SyncMessage): void {
    const edits: DocEdit[] = [];
    const newlyApplied: Op[] = [];
    switch (msg.type) {
      case "op":
        this.receive(msg.op, edits, newlyApplied);
        break;
      case "sync-request":
        this.transport.send(peerId, {
          type: "sync-delta",
          ops: this.computeDelta(new Set(msg.seen)),
        });
        break;
      case "sync-delta":
        for (const op of msg.ops) this.receive(op, edits, newlyApplied);
        break;
    }
    if (edits.length > 0) this.changeListener?.(edits);
    if (newlyApplied.length > 0) this.persistListener?.(newlyApplied);
  }

  private recordLocal(ops: Op[]): void {
    for (const op of ops) this.remember(op);
  }

  private remember(op: Op): void {
    const rep = op.id.replica;
    let log = this.oplog.get(rep);
    if (!log) {
      log = [];
      this.oplog.set(rep, log);
    }
    log.push(op);
    vvObserve(this.vv, op.id);
    this.seenIds.add(idKey(op.id));
  }

  private broadcast(ops: Op[]): void {
    if (ops.length === 0) return;
    const msg: SyncMessage =
      ops.length === 1
        ? { type: "op", op: ops[0]! }
        : { type: "sync-delta", ops };
    for (const peer of this.peers) {
      this.transport.send(peer, msg);
    }
  }

  private receive(op: Op, edits: DocEdit[], applied: Op[]): void {
    const key = idKey(op.id);
    if (this.seenIds.has(key)) return;
    this.seenIds.add(key);
    if (!this.canApply(op)) {
      this.orphans.push(op);
      return;
    }
    const edit = this.rga.applyRemote(op);
    if (edit) edits.push(edit);
    this.remember(op);
    applied.push(op);
    this.drainOrphans(edits, applied);
  }

  private canApply(op: Op): boolean {
    if (op.type === "insert") {
      return op.parent === null || this.rga.hasId(op.parent);
    }
    return this.rga.hasId(op.target);
  }

  private drainOrphans(edits: DocEdit[], applied: Op[]): void {
    let progress = true;
    while (progress) {
      progress = false;
      const remaining: Op[] = [];
      for (const op of this.orphans) {
        if (this.canApply(op)) {
          const edit = this.rga.applyRemote(op);
          if (edit) edits.push(edit);
          this.remember(op);
          applied.push(op);
          progress = true;
        } else {
          remaining.push(op);
        }
      }
      this.orphans = remaining;
    }
  }

  private computeDelta(theirSeen: Set<string>): Op[] {
    const out: Op[] = [];
    for (const [, ops] of this.oplog) {
      for (const op of ops) {
        if (!theirSeen.has(idKey(op.id))) out.push(op);
      }
    }
    out.sort((a, b) => a.id.counter - b.id.counter);
    return out;
  }
}
