import { mountEditor } from "../editor/binding";
import type { Op, ReplicaId } from "../crdt/types";
import { SyncEngine, type SyncMessage, type Transport } from "../sync/sync";

interface ChaosOptions {
  latencyMs: number;
  dropRate: number;
  connected: boolean;
}

class ChaosNetwork {
  private readonly engines = new Map<ReplicaId, SyncEngine>();
  private readonly transports = new Map<ReplicaId, Transport>();
  private readonly options: ChaosOptions = {
    latencyMs: 0,
    dropRate: 0,
    connected: true,
  };
  inFlight = 0;
  totalDropped = 0;
  totalSent = 0;

  onCountersChange?: () => void;

  register(replicaId: ReplicaId, peer: ReplicaId): SyncEngine {
    const transport: Transport = {
      send: (to, msg) => this.dispatch(replicaId, to, msg),
    };
    const eng = new SyncEngine(replicaId, transport);
    this.engines.set(replicaId, eng);
    this.transports.set(replicaId, transport);
    eng.onPeerConnect(peer);
    return eng;
  }

  setLatency(ms: number): void {
    this.options.latencyMs = Math.max(0, ms | 0);
  }

  setDropRate(rate: number): void {
    this.options.dropRate = Math.min(1, Math.max(0, rate));
  }

  setConnected(connected: boolean, peers: [ReplicaId, ReplicaId]): void {
    if (this.options.connected === connected) return;
    this.options.connected = connected;
    const [a, b] = peers;
    const engA = this.engines.get(a);
    const engB = this.engines.get(b);
    if (!engA || !engB) return;
    if (connected) {
      engA.onPeerConnect(b);
      engB.onPeerConnect(a);
    } else {
      engA.onPeerDisconnect(b);
      engB.onPeerDisconnect(a);
    }
  }

  forceResync(peers: [ReplicaId, ReplicaId]): void {
    if (!this.options.connected) return;
    const [a, b] = peers;
    this.engines.get(a)?.onPeerConnect(b);
    this.engines.get(b)?.onPeerConnect(a);
  }

  private dispatch(from: ReplicaId, to: ReplicaId, msg: SyncMessage): void {
    this.totalSent += 1;
    if (!this.options.connected) {
      this.totalDropped += 1;
      this.onCountersChange?.();
      return;
    }
    if (Math.random() < this.options.dropRate) {
      this.totalDropped += 1;
      this.onCountersChange?.();
      return;
    }
    const target = this.engines.get(to);
    if (!target) return;
    if (this.options.latencyMs <= 0) {
      target.onMessage(from, msg);
      return;
    }
    this.inFlight += 1;
    this.onCountersChange?.();
    setTimeout(() => {
      this.inFlight -= 1;
      if (!this.options.connected) {
        this.totalDropped += 1;
        this.onCountersChange?.();
        return;
      }
      target.onMessage(from, msg);
      this.onCountersChange?.();
    }, this.options.latencyMs);
  }
}

export function mountChaosDemo(target: HTMLElement): void {
  target.innerHTML = `
    <style>
      .chaos-demo { font: 14px/1.5 system-ui, sans-serif; }
      .chaos-demo .controls { display: grid; grid-template-columns: 1fr 1fr auto auto auto; gap: 14px; align-items: center; padding: 10px 0 14px; border-bottom: 1px solid var(--rule-soft, #ede6d3); margin-bottom: 16px; }
      .chaos-demo .control { display: flex; flex-direction: column; gap: 4px; }
      .chaos-demo .control .lbl-row { display: flex; justify-content: space-between; font-size: 12px; color: var(--ink-muted, #5a5e64); }
      .chaos-demo .control .lbl-row .name { font-weight: 600; }
      .chaos-demo .control .lbl-row .val  { font-family: ui-monospace, Menlo, monospace; color: var(--ink, #1c1d1f); }
      .chaos-demo .control input[type="range"] { width: 100%; }
      .chaos-demo button { font: 13px system-ui; padding: 6px 12px; border: 1px solid var(--rule, #d8d2c4); border-radius: 3px; background: #fff; cursor: pointer; color: var(--ink, #1c1d1f); }
      .chaos-demo button.disconnect { background: #fff; border-color: #e3b9af; color: #b8412e; }
      .chaos-demo button.reconnect  { background: #fff; border-color: #b6d4c1; color: #2d6e4c; }
      .chaos-demo button.resync     { background: var(--ink, #1c1d1f); border-color: var(--ink, #1c1d1f); color: var(--bg, #faf7f0); font-weight: 500; }
      .chaos-demo button.resync:hover { background: var(--accent, #2a4d70); border-color: var(--accent, #2a4d70); }
      .chaos-demo .conn-status { font-size: 12px; font-family: ui-monospace, Menlo, monospace; }
      .chaos-demo .conn-on  { color: #2d6e4c; }
      .chaos-demo .conn-off { color: #b8412e; }
      .chaos-demo .panes { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 14px; }
      .chaos-demo .pane h4 { margin: 0 0 6px; font-size: 13px; font-weight: 600; display: flex; justify-content: space-between; align-items: baseline; color: var(--ink, #1c1d1f); }
      .chaos-demo .pane .label-mini { font-size: 11px; color: var(--ink-muted, #5a5e64); font-family: ui-monospace, Menlo, monospace; letter-spacing: 0.06em; text-transform: uppercase; }
      .chaos-demo .pane .editor { border: 1px solid var(--rule, #d8d2c4); border-radius: 3px; overflow: hidden; background: #fff; height: 320px; }
      .chaos-demo .stats { font-family: ui-monospace, Menlo, monospace; font-size: 12px; color: var(--ink-muted, #5a5e64); }
      .chaos-demo .stats .pill { display: inline-block; margin-right: 12px; padding: 2px 8px; border-radius: 3px; background: var(--bg, #faf7f0); border: 1px solid var(--rule, #d8d2c4); }
      .chaos-demo .stats .pill .num { font-weight: 700; color: var(--ink, #1c1d1f); }
    </style>
    <div class="chaos-demo">
      <div class="controls">
        <div class="control">
          <div class="lbl-row"><span class="name">peer-to-peer latency</span><span class="val" id="chaos-lat-val">0 ms</span></div>
          <input id="chaos-lat" type="range" min="0" max="2000" step="50" value="0">
        </div>
        <div class="control">
          <div class="lbl-row"><span class="name">packet drop rate</span><span class="val" id="chaos-drop-val">0 %</span></div>
          <input id="chaos-drop" type="range" min="0" max="50" step="1" value="0">
        </div>
        <button id="chaos-conn" class="disconnect">Disconnect</button>
        <button id="chaos-resync" class="resync" title="Fire anti-entropy: peers exchange seen-id sets and missing ops are sent. Use after drops to reconverge.">Resync</button>
        <span id="chaos-conn-status" class="conn-status conn-on">connected</span>
      </div>
      <div class="panes">
        <div class="pane">
          <h4>Peer A <span class="label-mini" id="chaos-a-label">replica A</span></h4>
          <div class="editor" id="chaos-a-editor"></div>
        </div>
        <div class="pane">
          <h4>Peer B <span class="label-mini" id="chaos-b-label">replica B</span></h4>
          <div class="editor" id="chaos-b-editor"></div>
        </div>
      </div>
      <div class="stats" id="chaos-stats">
        <span class="pill">sent <span class="num" id="chaos-stat-sent">0</span></span>
        <span class="pill">in flight <span class="num" id="chaos-stat-flight">0</span></span>
        <span class="pill">dropped <span class="num" id="chaos-stat-dropped">0</span></span>
      </div>
    </div>
  `;

  const net = new ChaosNetwork();
  const ID_A: ReplicaId = "demo-A";
  const ID_B: ReplicaId = "demo-B";
  const engA = net.register(ID_A, ID_B);
  const engB = net.register(ID_B, ID_A);

  engA.localInsert(0, "Type here. Try the sliders. Disconnect, edit, reconnect.");

  const editorAEl = target.querySelector("#chaos-a-editor") as HTMLElement;
  const editorBEl = target.querySelector("#chaos-b-editor") as HTMLElement;
  mountEditor(editorAEl, engA);
  mountEditor(editorBEl, engB);

  const latInput = target.querySelector("#chaos-lat") as HTMLInputElement;
  const latVal = target.querySelector("#chaos-lat-val") as HTMLElement;
  const dropInput = target.querySelector("#chaos-drop") as HTMLInputElement;
  const dropVal = target.querySelector("#chaos-drop-val") as HTMLElement;
  latInput.addEventListener("input", () => {
    const ms = Number(latInput.value);
    net.setLatency(ms);
    latVal.textContent = `${ms} ms`;
  });
  dropInput.addEventListener("input", () => {
    const pct = Number(dropInput.value);
    net.setDropRate(pct / 100);
    dropVal.textContent = `${pct} %`;
  });

  const connBtn = target.querySelector("#chaos-conn") as HTMLButtonElement;
  const resyncBtn = target.querySelector("#chaos-resync") as HTMLButtonElement;
  const connStatus = target.querySelector("#chaos-conn-status") as HTMLElement;
  let isConnected = true;
  connBtn.addEventListener("click", () => {
    isConnected = !isConnected;
    net.setConnected(isConnected, [ID_A, ID_B]);
    if (isConnected) {
      connBtn.textContent = "Disconnect";
      connBtn.className = "disconnect";
      connStatus.textContent = "connected";
      connStatus.className = "conn-status conn-on";
    } else {
      connBtn.textContent = "Reconnect";
      connBtn.className = "reconnect";
      connStatus.textContent = "disconnected — type freely, both views will diverge";
      connStatus.className = "conn-status conn-off";
    }
  });

  resyncBtn.addEventListener("click", () => {
    net.forceResync([ID_A, ID_B]);
  });

  const sentEl = target.querySelector("#chaos-stat-sent") as HTMLElement;
  const flightEl = target.querySelector("#chaos-stat-flight") as HTMLElement;
  const droppedEl = target.querySelector("#chaos-stat-dropped") as HTMLElement;
  net.onCountersChange = () => {
    sentEl.textContent = String(net.totalSent);
    flightEl.textContent = String(net.inFlight);
    droppedEl.textContent = String(net.totalDropped);
  };

}
