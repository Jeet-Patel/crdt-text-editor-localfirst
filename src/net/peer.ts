import Peer, { type DataConnection } from "peerjs";
import type { SyncMessage, Transport } from "../sync/sync";
import { decode, encode } from "./protocol";

export interface PeerNetworkOptions {
  signalingHost?: string;
  signalingPort?: number;
  signalingPath?: string;
  peerId?: string;
}

type Handler<T extends unknown[]> = (...args: T) => void;

export class PeerNetwork {
  readonly peer: Peer;
  readonly transport: Transport;
  private readonly connections = new Map<string, DataConnection>();
  private connectCb?: Handler<[string]>;
  private disconnectCb?: Handler<[string]>;
  private messageCb?: Handler<[string, SyncMessage]>;

  constructor(opts: PeerNetworkOptions = {}) {
    this.peer = new Peer(opts.peerId ?? "", {
      host: opts.signalingHost ?? "localhost",
      port: opts.signalingPort ?? 9000,
      path: opts.signalingPath ?? "/signal",
      config: {
        iceServers: [
          { urls: "stun:stun.l.google.com:19302" },
          { urls: "stun:global.stun.twilio.com:3478" },
          {
            urls: "turn:openrelay.metered.ca:80",
            username: "openrelayproject",
            credential: "openrelayproject",
          },
          {
            urls: "turn:openrelay.metered.ca:443",
            username: "openrelayproject",
            credential: "openrelayproject",
          },
          {
            urls: "turn:openrelay.metered.ca:443?transport=tcp",
            username: "openrelayproject",
            credential: "openrelayproject",
          },
        ],
      },
    });
    this.peer.on("connection", (conn) => this.attach(conn));
    this.peer.on("error", (err) => {
      console.warn("[peer] error:", err.type, err.message);
    });
    this.peer.on("disconnected", () => {
      console.warn("[peer] signaling disconnected; attempting reconnect");
      if (!this.peer.destroyed) this.peer.reconnect();
    });
    this.transport = {
      send: (to, msg) => {
        const conn = this.connections.get(to);
        if (conn && conn.open) conn.send(encode(msg));
      },
    };
  }

  onPeerConnect(cb: Handler<[string]>): void {
    this.connectCb = cb;
  }
  onPeerDisconnect(cb: Handler<[string]>): void {
    this.disconnectCb = cb;
  }
  onMessage(cb: Handler<[string, SyncMessage]>): void {
    this.messageCb = cb;
  }

  ready(): Promise<string> {
    return new Promise((resolve, reject) => {
      if (this.peer.id) return resolve(this.peer.id);
      this.peer.once("open", (id) => resolve(id));
      this.peer.once("error", (err) => reject(err));
    });
  }

  connectTo(peerId: string): void {
    if (this.connections.has(peerId)) return;
    const conn = this.peer.connect(peerId, { reliable: true });
    this.attach(conn);
  }

  destroy(): void {
    for (const conn of this.connections.values()) conn.close();
    this.connections.clear();
    if (!this.peer.destroyed) this.peer.destroy();
  }

  private attach(conn: DataConnection): void {
    const peerId = conn.peer;
    const finalize = () => {
      if (this.connections.has(peerId)) {
        if (this.connections.get(peerId) !== conn) conn.close();
        return;
      }
      this.connections.set(peerId, conn);
      this.connectCb?.(peerId);
    };

    if (conn.open) finalize();
    else conn.once("open", finalize);

    conn.on("data", (data) => {
      try {
        const bytes =
          data instanceof Uint8Array
            ? data
            : data instanceof ArrayBuffer
              ? new Uint8Array(data)
              : ArrayBuffer.isView(data)
                ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
                : null;
        if (!bytes) {
          console.warn("[peer] non-binary message from", peerId, typeof data);
          return;
        }
        const msg = decode(bytes);
        this.messageCb?.(peerId, msg);
      } catch (err) {
        console.warn("[peer] bad message from", peerId, err);
      }
    });

    const teardown = () => {
      if (this.connections.get(peerId) === conn) {
        this.connections.delete(peerId);
        this.disconnectCb?.(peerId);
      }
    };
    conn.on("close", teardown);
    conn.on("error", (err) => {
      console.warn("[peer] channel error", peerId, err);
      teardown();
    });
  }
}
