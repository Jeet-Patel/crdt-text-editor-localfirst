import type { ReplicaId } from "../crdt/types";
import { SyncEngine, type SyncMessage, type Transport } from "./sync";

export class MockNetwork {
  private readonly engines = new Map<ReplicaId, SyncEngine>();
  private readonly links = new Set<string>();
  private queued: Array<{ from: string; to: string; msg: SyncMessage }> = [];
  private deferred = false;

  private linkKey(a: string, b: string): string {
    return a < b ? `${a}|${b}` : `${b}|${a}`;
  }

  register(replica: ReplicaId): SyncEngine {
    const transport: Transport = {
      send: (to, msg) => {
        if (!this.links.has(this.linkKey(replica, to))) return;
        if (this.deferred) {
          this.queued.push({ from: replica, to, msg });
        } else {
          this.engines.get(to)?.onMessage(replica, msg);
        }
      },
    };
    const engine = new SyncEngine(replica, transport);
    this.engines.set(replica, engine);
    return engine;
  }

  engine(replica: ReplicaId): SyncEngine {
    const e = this.engines.get(replica);
    if (!e) throw new Error(`no engine for ${replica}`);
    return e;
  }

  connect(a: string, b: string): void {
    this.links.add(this.linkKey(a, b));
    this.engines.get(a)?.onPeerConnect(b);
    this.engines.get(b)?.onPeerConnect(a);
  }

  disconnect(a: string, b: string): void {
    this.links.delete(this.linkKey(a, b));
    this.engines.get(a)?.onPeerDisconnect(b);
    this.engines.get(b)?.onPeerDisconnect(a);
  }

  connectAll(): void {
    const ids = [...this.engines.keys()];
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        this.connect(ids[i]!, ids[j]!);
      }
    }
  }

  defer<T>(fn: () => T): { result: T; pending: number } {
    this.deferred = true;
    try {
      const result = fn();
      return { result, pending: this.queued.length };
    } finally {
      this.deferred = false;
    }
  }

  flush(): void {
    const q = this.queued;
    this.queued = [];
    for (const { from, to, msg } of q) {
      if (!this.links.has(this.linkKey(from, to))) continue;
      this.engines.get(to)?.onMessage(from, msg);
    }
  }

  drain(transform: (pending: ReadonlyArray<{ from: string; to: string; msg: SyncMessage }>) => Array<{ from: string; to: string; msg: SyncMessage }>): void {
    const q = this.queued;
    this.queued = [];
    const delivered = transform(q);
    for (const { from, to, msg } of delivered) {
      if (!this.links.has(this.linkKey(from, to))) continue;
      this.engines.get(to)?.onMessage(from, msg);
    }
  }

  pendingCount(): number {
    return this.queued.length;
  }
}
