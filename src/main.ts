import QRCode from "qrcode";
import { mountChaosDemo } from "./dev/chaos-demo";
import { mountEditor } from "./editor/binding";
import { PeerNetwork } from "./net/peer";
import { openOpStore } from "./persistence/store";
import "./styles.css";
import { SyncEngine } from "./sync/sync";

async function main(): Promise<void> {
  const store = await openOpStore();

  let userId = await store.getUserId();
  if (!userId) {
    userId = crypto.randomUUID();
    await store.setUserId(userId);
  }

  const env = import.meta.env as Record<string, string | undefined>;
  const loc = window.location;
  const isLocalhost = loc.hostname === "localhost" || loc.hostname === "127.0.0.1";
  const sameOriginPort = loc.protocol === "https:" ? 443 : Number(loc.port || 80);
  const signalingHost = env.VITE_SIGNAL_HOST ?? (isLocalhost ? "localhost" : loc.hostname);
  const signalingPort = Number(env.VITE_SIGNAL_PORT ?? (isLocalhost ? 9000 : sameOriginPort));
  const signalingPath = env.VITE_SIGNAL_PATH ?? "/signal";
  const net = new PeerNetwork({ signalingHost, signalingPort, signalingPath });
  const peerId = await net.ready();

  const peerIdEl = document.getElementById("peer-id")!;
  const statusEl = document.getElementById("status")!;
  const connectInput = document.getElementById("connect-to") as HTMLInputElement;
  const connectBtn = document.getElementById("connect-btn") as HTMLButtonElement;
  const editorEl = document.getElementById("editor")!;

  const shortId = peerId.slice(0, 8);
  let expanded = false;
  peerIdEl.textContent = shortId + "…";
  peerIdEl.title = "click to copy full peer id";
  peerIdEl.addEventListener("click", () => {
    if (!expanded) {
      peerIdEl.textContent = peerId;
      expanded = true;
      setTimeout(() => {
        peerIdEl.textContent = shortId + "…";
        expanded = false;
      }, 4000);
    }
    void navigator.clipboard?.writeText(peerId);
  });

  const engine = new SyncEngine(userId, net.transport);

  const persisted = await store.loadAllOps();
  engine.hydrate(persisted);
  engine.setPersistListener((newOps) => {
    void store.appendOps(newOps);
  });

  net.onPeerConnect((pid) => {
    engine.onPeerConnect(pid);
    renderStatus();
  });
  net.onPeerDisconnect((pid) => {
    engine.onPeerDisconnect(pid);
    renderStatus();
  });
  net.onMessage((pid, msg) => engine.onMessage(pid, msg));

  const view = mountEditor(editorEl, engine);
  // @ts-expect-error
  window.__app = { view, engine, net, store, userId, peerId };

  connectBtn.addEventListener("click", () => {
    const target = connectInput.value.trim();
    if (!target || target === peerId) return;
    net.connectTo(target);
    connectInput.value = "";
  });
  connectInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") connectBtn.click();
  });

  const urlParams = new URLSearchParams(window.location.search);
  const inviteId = urlParams.get("connect");
  if (inviteId && inviteId !== peerId) {
    setTimeout(() => net.connectTo(inviteId), 100);
  }

  const qrPanel = document.getElementById("qr-panel") as HTMLDetailsElement | null;
  const qrOutput = document.getElementById("qr-output");
  if (qrPanel && qrOutput) {
    const inviteUrl = new URL(window.location.href);
    inviteUrl.searchParams.set("connect", peerId);
    const inviteHref = inviteUrl.toString();
    let rendered = false;
    qrPanel.addEventListener("toggle", async () => {
      if (!qrPanel.open || rendered) return;
      rendered = true;
      const dataUrl = await QRCode.toDataURL(inviteHref, {
        margin: 1,
        width: 220,
        color: { dark: "#1c1d1f", light: "#fffefa" },
      });
      qrOutput.innerHTML = `
        <div style="text-align: center; font: 12px system-ui; color: #5a5e64; max-width: 240px;">
          <img src="${dataUrl}" alt="QR" width="200" height="200" style="display: block; margin: 0 auto 8px;" />
          <div style="word-break: break-all; color: #1c1d1f; font-family: ui-monospace, monospace; font-size: 11px;">
            ${inviteHref}
          </div>
          <div style="margin-top: 6px;">scan to open this tab + auto-connect</div>
        </div>
      `;
    });
  }

  function renderStatus(): void {
    const peers = [...engine.connectedPeers];
    const restored = persisted.length > 0 ? `restored ${persisted.length} ops · ` : "";
    if (peers.length === 0) {
      statusEl.textContent = `${restored}0 peers connected · type to start`;
      return;
    }
    const truncatedPeers = peers.map((p) => p.slice(0, 8) + "…").join(", ");
    statusEl.textContent = `${restored}${peers.length} peer${peers.length === 1 ? "" : "s"}: ${truncatedPeers}`;
  }
  renderStatus();

  const tabLive = document.getElementById("tab-live") as HTMLButtonElement;
  const tabChaos = document.getElementById("tab-chaos") as HTMLButtonElement;
  const panelLive = document.getElementById("panel-live")!;
  const panelChaos = document.getElementById("panel-chaos")!;
  const chaosOutput = document.getElementById("chaos-demo-output")!;
  let chaosMounted = false;

  function activate(which: "live" | "chaos"): void {
    const isLive = which === "live";
    tabLive.classList.toggle("active", isLive);
    tabLive.setAttribute("aria-selected", String(isLive));
    tabChaos.classList.toggle("active", !isLive);
    tabChaos.setAttribute("aria-selected", String(!isLive));
    panelLive.classList.toggle("active", isLive);
    panelChaos.classList.toggle("active", !isLive);
    panelLive.toggleAttribute("hidden", !isLive);
    panelChaos.toggleAttribute("hidden", isLive);

    if (!isLive && !chaosMounted) {
      chaosMounted = true;
      mountChaosDemo(chaosOutput);
    }
  }

  tabLive.addEventListener("click", () => activate("live"));
  tabChaos.addEventListener("click", () => activate("chaos"));
}

main().catch((err) => {
  console.error(err);
  const status = document.getElementById("status");
  if (status) status.textContent = `error: ${String(err)}`;
});
