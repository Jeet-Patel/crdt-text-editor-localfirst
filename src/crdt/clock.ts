import type { Id, ReplicaId } from "./types";

export class LamportClock {
  private counter = 0;
  constructor(public readonly replica: ReplicaId) {}

  tick(): Id {
    this.counter += 1;
    return { counter: this.counter, replica: this.replica };
  }

  observe(id: Id): void {
    if (id.counter > this.counter) this.counter = id.counter;
  }

  peek(): number {
    return this.counter;
  }
}
