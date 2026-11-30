import Peer, { DataConnection } from 'peerjs';
import {
  generateRoomCode,
  isValidRoomCode,
  NetMessage,
  normalizeRoomCode,
  roomCodeToPeerId,
} from './netcode';
import { MAX_CHAOS_PLAYERS, OnlineConnectionStatus, OnlineRole } from './types';
import { WssRelayClient } from './wssRelay';

export type TransportMode = 'webrtc' | 'relay';

export type RoomRelayControl =
  | { __sbRelay: 'hello'; nonce: string; clientId: string }
  | { __sbRelay: 'ack'; nonce: string; toClientId?: string; assignedSlot?: number }
  | { __sbRelay: 'full'; nonce: string; toClientId: string };

interface RelayEnvelope {
  __sbFrom: string;
  msg: NetMessage;
}

export interface HostGuestPeer {
  clientId: string;
  slot: number;
  conn: DataConnection | null;
  viaRelay: boolean;
  lastRxAt: number;
}

export interface P2PEvents {
  onStatusChange: (
    status: OnlineConnectionStatus,
    detail?: string,
    mode?: TransportMode | null
  ) => void;
  onRoomReady: (roomCode: string) => void;
  onMessage: (msg: NetMessage, senderClientId?: string, senderSlot?: number) => void;
  onPingUpdate: (pingMs: number | null) => void;
  onPeerJoined?: (clientId: string, slot: number) => void;
  onPeerLeft?: (clientId: string, slot: number) => void;
  onAssignedSlot?: (slot: number) => void;
}

const ICE_CONFIG: RTCConfiguration = {
  iceCandidatePoolSize: 4,
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
};

const RELAY_FALLBACK_DELAY_MS = 3500;
const RELAY_RETRY_INTERVAL_MS = 1500;
const JOIN_TIMEOUT_MS = 22000;
const HEARTBEAT_TIMEOUT_MS = 10000;

function relayTopics(roomCode: string): { h2c: string; c2h: string } {
  const norm = normalizeRoomCode(roomCode);
  return {
    h2c: `skyline-brawl/v1/${norm}/h2c`,
    c2h: `skyline-brawl/v1/${norm}/c2h`,
  };
}

function isRelayControl(raw: unknown): raw is RoomRelayControl {
  return (
    Boolean(raw) &&
    typeof raw === 'object' &&
    '__sbRelay' in (raw as Record<string, unknown>)
  );
}

function isRelayEnvelope(raw: unknown): raw is RelayEnvelope {
  return (
    Boolean(raw) &&
    typeof raw === 'object' &&
    '__sbFrom' in (raw as Record<string, unknown>) &&
    'msg' in (raw as Record<string, unknown>)
  );
}

export class P2PTransport {
  private readonly localClientId: string;
  private peer: Peer | null = null;
  private guestConn: DataConnection | null = null;
  private hostGuests = new Map<string, HostGuestPeer>();
  private connToClientId = new Map<DataConnection, string>();
  private relay: WssRelayClient | null = null;
  private activeMode: TransportMode | null = null;
  private events: P2PEvents;
  private role: OnlineRole | null = null;
  private roomCode = '';
  private maxPlayers = 2;
  private localSlot = 0;
  private pingTimer: number | null = null;
  private connectTimeout: number | null = null;
  private relayFallbackTimer: number | null = null;
  private relayRetryTimer: number | null = null;
  private destroyed = false;

  private hostReadyEmitted = false;
  private peerErrored = false;
  private relayErrored = false;
  private relayHandshakeActive = false;
  private relayNonce = '';
  private lastRxAt = 0;

  constructor(events: P2PEvents) {
    this.events = events;
    this.localClientId = `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  public getClientId(): string {
    return this.localClientId;
  }

  public getRole(): OnlineRole | null {
    return this.role;
  }

  public getRoomCode(): string {
    return this.roomCode;
  }

  public getMaxPlayers(): number {
    return this.maxPlayers;
  }

  public getLocalSlot(): number {
    return this.localSlot;
  }

  public getConnectedGuestCount(): number {
    if (this.role === 'host') {
      return this.hostGuests.size;
    }
    return this.isConnected() ? 1 : 0;
  }

  public getTransportMode(): TransportMode | null {
    return this.activeMode;
  }

  public isConnected(): boolean {
    if (this.role === 'host') {
      return this.hostGuests.size > 0;
    }
    if (this.activeMode === 'webrtc') {
      return Boolean(this.guestConn && this.guestConn.open);
    }
    if (this.activeMode === 'relay') {
      return Boolean(this.relay && this.relay.isReady());
    }
    return false;
  }

  public hostRoom(preferredCode?: string, options?: { maxPlayers?: number }): void {
    this.cleanupAll();
    this.destroyed = false;
    this.role = 'host';
    this.localSlot = 0;
    this.maxPlayers = Math.max(2, Math.min(MAX_CHAOS_PLAYERS, options?.maxPlayers ?? 2));
    this.roomCode = preferredCode ? normalizeRoomCode(preferredCode) : generateRoomCode(6);
    this.hostReadyEmitted = false;
    this.peerErrored = false;
    this.relayErrored = false;
    this.events.onStatusChange('creating', undefined, null);
    this.events.onPingUpdate(null);

    const codeForAttempt = this.roomCode;

    // 1. Open WSS Relay listener in parallel so cross-device NATs & firewalls always connect
    const topics = relayTopics(codeForAttempt);
    this.relay = new WssRelayClient(topics.c2h, topics.h2c, `host_${codeForAttempt}`, {
      onReady: () => {
        if (this.destroyed || this.roomCode !== codeForAttempt) return;
        this.markHostRoomReady();
      },
      onMessage: (rawJson) => {
        if (this.destroyed || this.roomCode !== codeForAttempt) return;
        this.handleRelayIncoming(rawJson);
      },
      onError: (detail) => {
        if (this.destroyed || this.roomCode !== codeForAttempt) return;
        this.relayErrored = true;
        if (this.peerErrored && !this.hostReadyEmitted) {
          this.events.onStatusChange('error', detail, null);
        }
      },
    });

    // 2. Open PeerJS WebRTC signaling for low-latency direct P2P when NAT allows it
    const peer = new Peer(roomCodeToPeerId(codeForAttempt), {
      config: ICE_CONFIG,
      debug: 0,
    });
    this.peer = peer;

    peer.on('open', () => {
      if (this.destroyed || this.peer !== peer) return;
      this.markHostRoomReady();
    });

    peer.on('disconnected', () => {
      if (this.destroyed || this.peer !== peer) return;
      try {
        peer.reconnect();
      } catch {
        // Relay channel stays active as backup
      }
    });

    peer.on('connection', (incoming) => {
      if (this.destroyed || this.peer !== peer) {
        incoming.close();
        return;
      }
      if (this.hostGuests.size >= this.maxPlayers - 1) {
        incoming.close();
        return;
      }
      this.attachHostWebRtcConnection(incoming);
    });

    peer.on('error', (err) => {
      if (this.destroyed || this.peer !== peer) return;
      const errType = (err as { type?: string })?.type;
      if (errType === 'unavailable-id' && !preferredCode && !this.hostReadyEmitted) {
        this.hostRoom(undefined, { maxPlayers: this.maxPlayers });
        return;
      }
      this.peerErrored = true;
      if (this.relayErrored && !this.hostReadyEmitted) {
        this.events.onStatusChange(
          'error',
          err?.message || 'Could not reach room signaling service.',
          null
        );
      }
    });
  }

  private allocateHostSlot(): number | null {
    const used = new Set<number>([0]);
    for (const g of this.hostGuests.values()) {
      used.add(g.slot);
    }
    for (let s = 1; s < this.maxPlayers; s++) {
      if (!used.has(s)) return s;
    }
    return null;
  }

  private registerHostGuest(
    clientId: string,
    conn: DataConnection | null,
    viaRelay: boolean,
    notifyPeerJoined = true
  ): HostGuestPeer | null {
    const existing = this.hostGuests.get(clientId);
    if (existing) {
      if (conn) {
        existing.conn = conn;
        this.connToClientId.set(conn, clientId);
      }
      if (viaRelay) {
        existing.viaRelay = true;
      }
      existing.lastRxAt = performance.now();
      return existing;
    }

    const slot = this.allocateHostSlot();
    if (slot === null) return null;

    const record: HostGuestPeer = {
      clientId,
      slot,
      conn,
      viaRelay,
      lastRxAt: performance.now(),
    };
    this.hostGuests.set(clientId, record);
    if (conn) {
      this.connToClientId.set(conn, clientId);
    }

    this.activeMode = this.computeHostAggregateMode();
    this.events.onStatusChange('connected', undefined, this.activeMode);
    this.startPingLoop();
    if (notifyPeerJoined) {
      this.events.onPeerJoined?.(clientId, slot);
    }
    return record;
  }

  private removeHostGuest(clientId: string, reasonDetail: string): void {
    const record = this.hostGuests.get(clientId);
    if (!record) return;

    this.hostGuests.delete(clientId);
    if (record.conn) {
      this.connToClientId.delete(record.conn);
      try {
        record.conn.close();
      } catch {
        // Ignore
      }
    }

    this.events.onPeerLeft?.(clientId, record.slot);

    if (this.hostGuests.size === 0) {
      this.stopPingLoop();
      this.activeMode = null;
      this.events.onPingUpdate(null);
      if (this.maxPlayers <= 2) {
        this.events.onStatusChange('disconnected', reasonDetail, null);
      } else {
        this.events.onStatusChange('waiting', reasonDetail, null);
      }
    } else {
      this.activeMode = this.computeHostAggregateMode();
    }
  }

  private computeHostAggregateMode(): TransportMode | null {
    let hasWebRtc = false;
    let hasRelay = false;
    for (const g of this.hostGuests.values()) {
      if (g.conn && g.conn.open) hasWebRtc = true;
      if (g.viaRelay) hasRelay = true;
    }
    if (hasRelay && !hasWebRtc) return 'relay';
    if (hasWebRtc) return 'webrtc';
    return hasRelay ? 'relay' : null;
  }

  private markHostRoomReady(): void {
    if (this.hostReadyEmitted || this.destroyed) return;
    this.hostReadyEmitted = true;
    this.events.onRoomReady(this.roomCode);
    this.events.onStatusChange('waiting', undefined, null);
  }

  public joinRoom(rawCode: string): void {
    const code = normalizeRoomCode(rawCode);
    if (!isValidRoomCode(code)) {
      this.events.onStatusChange('error', 'Enter a valid 4–8 character room code.', null);
      return;
    }

    this.cleanupAll();
    this.destroyed = false;
    this.role = 'guest';
    this.localSlot = 1;
    this.roomCode = code;
    this.peerErrored = false;
    this.relayErrored = false;
    this.relayHandshakeActive = false;
    this.relayNonce = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    this.events.onStatusChange('connecting', undefined, null);
    this.events.onPingUpdate(null);

    this.connectTimeout = window.setTimeout(() => {
      if (this.destroyed || this.roomCode !== code) return;
      if (!this.isConnected()) {
        this.events.onStatusChange(
          'error',
          `Room ${code} did not respond. Check the code and ensure the host is waiting.`,
          null
        );
        this.cleanupAll();
      }
    }, JOIN_TIMEOUT_MS);

    // 1. Open WSS Relay channel in parallel so fallback is instant if WebRTC cannot traverse NAT
    const topics = relayTopics(code);
    this.relay = new WssRelayClient(topics.h2c, topics.c2h, `guest_${code}`, {
      onReady: () => {
        if (this.destroyed || this.roomCode !== code) return;
        if (this.relayHandshakeActive && this.activeMode !== 'webrtc') {
          this.sendRelayHelloLoop();
        }
      },
      onMessage: (rawJson) => {
        if (this.destroyed || this.roomCode !== code) return;
        this.handleRelayIncoming(rawJson);
      },
      onError: (detail) => {
        if (this.destroyed || this.roomCode !== code) return;
        this.relayErrored = true;
        if (this.peerErrored && !this.isConnected()) {
          this.events.onStatusChange('error', detail, null);
          this.cleanupAll();
        }
      },
    });

    // Give direct WebRTC P2P a short head start, then automatically engage WSS Relay
    this.relayFallbackTimer = window.setTimeout(() => {
      if (this.destroyed || this.roomCode !== code) return;
      if (this.activeMode !== 'webrtc') {
        this.activateRelayFallback();
      }
    }, RELAY_FALLBACK_DELAY_MS);

    // 2. Attempt direct PeerJS WebRTC P2P
    const peer = new Peer({
      config: ICE_CONFIG,
      debug: 0,
    });
    this.peer = peer;

    peer.on('open', () => {
      if (this.destroyed || this.peer !== peer || this.activeMode === 'relay') return;
      const conn = peer.connect(roomCodeToPeerId(code), {
        reliable: true,
        serialization: 'json',
        metadata: { clientId: this.localClientId },
      });
      this.attachGuestWebRtcConnection(conn);
    });

    peer.on('error', () => {
      if (this.destroyed || this.peer !== peer) return;
      this.peerErrored = true;
      if (this.activeMode !== 'webrtc') {
        this.activateRelayFallback();
      }
      if (this.relayErrored && !this.isConnected()) {
        this.events.onStatusChange('error', `Room ${code} was not found.`, null);
        this.cleanupAll();
      }
    });
  }

  private activateRelayFallback(): void {
    if (this.destroyed || this.activeMode === 'webrtc' || this.relayHandshakeActive) return;
    this.relayHandshakeActive = true;
    if (this.relay?.isReady()) {
      this.sendRelayHelloLoop();
    }
  }

  private sendRelayHelloLoop(): void {
    if (this.destroyed || this.activeMode === 'webrtc' || this.activeMode === 'relay') return;
    const sendHello = () => {
      if (this.destroyed || this.activeMode !== null) {
        this.stopRelayRetry();
        return;
      }
      const ctrl: RoomRelayControl = {
        __sbRelay: 'hello',
        nonce: this.relayNonce,
        clientId: this.localClientId,
      };
      this.relay?.publishJson(ctrl);
    };
    sendHello();
    this.stopRelayRetry();
    this.relayRetryTimer = window.setInterval(sendHello, RELAY_RETRY_INTERVAL_MS);
  }

  private stopRelayRetry(): void {
    if (this.relayRetryTimer !== null) {
      window.clearInterval(this.relayRetryTimer);
      this.relayRetryTimer = null;
    }
  }

  private handleRelayIncoming(rawJson: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return;
    }

    if (isRelayControl(parsed)) {
      if (parsed.__sbRelay === 'hello' && this.role === 'host') {
        const guestClientId = parsed.clientId || `relay_${parsed.nonce}`;
        const existing = this.hostGuests.get(guestClientId);
        if (existing) {
          existing.viaRelay = true;
          existing.lastRxAt = performance.now();
          const ack: RoomRelayControl = {
            __sbRelay: 'ack',
            nonce: parsed.nonce,
            toClientId: guestClientId,
            assignedSlot: existing.slot,
          };
          this.relay?.publishJson(ack);
          return;
        }

        const record = this.registerHostGuest(guestClientId, null, true, false);
        if (!record) {
          const fullMsg: RoomRelayControl = {
            __sbRelay: 'full',
            nonce: parsed.nonce,
            toClientId: guestClientId,
          };
          this.relay?.publishJson(fullMsg);
          return;
        }

        const ack: RoomRelayControl = {
          __sbRelay: 'ack',
          nonce: parsed.nonce,
          toClientId: guestClientId,
          assignedSlot: record.slot,
        };
        this.relay?.publishJson(ack);
        this.events.onPeerJoined?.(guestClientId, record.slot);
      } else if (parsed.__sbRelay === 'ack' && this.role === 'guest') {
        if (
          parsed.nonce === this.relayNonce &&
          (!parsed.toClientId || parsed.toClientId === this.localClientId) &&
          this.activeMode !== 'webrtc'
        ) {
          if (typeof parsed.assignedSlot === 'number') {
            this.localSlot = parsed.assignedSlot;
            this.events.onAssignedSlot?.(this.localSlot);
          }
          this.promoteGuestRelayConnection();
        }
      } else if (parsed.__sbRelay === 'full' && this.role === 'guest') {
        if (parsed.toClientId === this.localClientId) {
          this.events.onStatusChange('error', 'Room is full.', null);
          this.cleanupAll();
        }
      }
      return;
    }

    if (this.role === 'host') {
      let senderClientId: string | undefined;
      let msg: unknown = parsed;
      if (isRelayEnvelope(parsed)) {
        senderClientId = parsed.__sbFrom;
        msg = parsed.msg;
      }
      if (!senderClientId && typeof msg === 'object' && msg !== null && 'clientId' in msg) {
        const cid = (msg as { clientId?: unknown }).clientId;
        if (typeof cid === 'string') senderClientId = cid;
      }
      if (!senderClientId) {
        // Fallback: match single relay guest if present
        for (const g of this.hostGuests.values()) {
          if (g.viaRelay) {
            senderClientId = g.clientId;
            break;
          }
        }
      }
      if (!senderClientId) return;

      let guest = this.hostGuests.get(senderClientId);
      if (!guest && msg && typeof msg === 'object' && (msg as NetMessage).type === 'join_hello') {
        guest = this.registerHostGuest(senderClientId, null, true) ?? undefined;
      }
      if (!guest) return;
      guest.lastRxAt = performance.now();
      this.handleNetMessage(msg, senderClientId, guest.slot);
      return;
    }

    if (this.activeMode !== 'relay') {
      if (
        this.relayHandshakeActive &&
        this.activeMode !== 'webrtc' &&
        parsed &&
        typeof parsed === 'object' &&
        (parsed as NetMessage).type === 'welcome'
      ) {
        this.handleNetMessage(parsed);
      }
      return;
    }
    this.handleNetMessage(parsed);
  }

  private promoteGuestRelayConnection(): void {
    if (this.destroyed) return;
    const alreadyRelay = this.activeMode === 'relay';
    this.activeMode = 'relay';
    this.lastRxAt = performance.now();
    this.clearConnectTimers();

    if (this.guestConn) {
      const oldConn = this.guestConn;
      this.guestConn = null;
      try {
        oldConn.close();
      } catch {
        // Ignore
      }
    }
    if (this.peer) {
      const oldPeer = this.peer;
      this.peer = null;
      try {
        oldPeer.destroy();
      } catch {
        // Ignore
      }
    }

    if (!alreadyRelay) {
      this.events.onStatusChange('connected', undefined, 'relay');
      this.startPingLoop();
    }
  }

  private attachHostWebRtcConnection(conn: DataConnection): void {
    let assignedClientId: string | null = null;

    conn.on('open', () => {
      if (this.destroyed || !this.peer) {
        conn.close();
        return;
      }
      const meta = (conn.metadata as { clientId?: unknown } | undefined);
      const metaClientId =
        meta && typeof meta.clientId === 'string' && meta.clientId.length > 0
          ? meta.clientId
          : null;
      const fallbackId =
        metaClientId || conn.peer || `rtc_${Math.random().toString(36).slice(2, 9)}`;
      assignedClientId = fallbackId;
      const guest = this.registerHostGuest(fallbackId, conn, false);
      if (!guest) {
        conn.close();
      }
    });

    conn.on('data', (raw) => {
      if (this.destroyed) return;
      const msg = raw as NetMessage;
      if (msg && typeof msg === 'object' && msg.type === 'join_hello' && msg.clientId) {
        const oldId = assignedClientId;
        if (oldId && oldId !== msg.clientId) {
          const prev = this.hostGuests.get(oldId);
          if (prev) {
            this.hostGuests.delete(oldId);
            prev.clientId = msg.clientId;
            this.hostGuests.set(msg.clientId, prev);
            this.connToClientId.set(conn, msg.clientId);
          }
        }
        assignedClientId = msg.clientId;
      }

      const cid = assignedClientId ?? this.connToClientId.get(conn);
      if (!cid) return;
      const guest = this.hostGuests.get(cid);
      if (!guest) return;
      guest.lastRxAt = performance.now();
      this.handleNetMessage(raw, cid, guest.slot);
    });

    conn.on('close', () => {
      if (this.destroyed) return;
      const cid = assignedClientId ?? this.connToClientId.get(conn);
      if (cid) {
        const guest = this.hostGuests.get(cid);
        if (guest && !guest.viaRelay) {
          this.removeHostGuest(cid, 'A player left the room.');
        }
      }
    });

    conn.on('error', () => {
      if (this.destroyed) return;
      const cid = assignedClientId ?? this.connToClientId.get(conn);
      if (cid) {
        const guest = this.hostGuests.get(cid);
        if (guest && !guest.viaRelay) {
          this.removeHostGuest(cid, 'Peer connection error.');
        }
      }
    });
  }

  private attachGuestWebRtcConnection(conn: DataConnection): void {
    this.guestConn = conn;

    const pc = (conn as unknown as { peerConnection?: RTCPeerConnection }).peerConnection;
    if (pc) {
      pc.addEventListener('iceconnectionstatechange', () => {
        if (this.destroyed || this.guestConn !== conn) return;
        if (pc.iceConnectionState === 'failed') {
          if (this.activeMode === null) {
            this.activateRelayFallback();
          }
        }
      });
    }

    conn.on('open', () => {
      if (this.destroyed || this.guestConn !== conn || this.activeMode === 'relay') return;
      this.activeMode = 'webrtc';
      this.lastRxAt = performance.now();
      this.clearConnectTimers();
      if (this.relay) {
        this.relay.close();
        this.relay = null;
      }
      this.events.onStatusChange('connected', undefined, 'webrtc');
      this.startPingLoop();
    });

    conn.on('data', (raw) => {
      if (this.destroyed || this.guestConn !== conn || this.activeMode !== 'webrtc') return;
      this.handleNetMessage(raw);
    });

    conn.on('close', () => {
      if (this.destroyed || this.guestConn !== conn) return;
      this.guestConn = null;
      if (this.activeMode !== 'webrtc') {
        this.activateRelayFallback();
        return;
      }
      this.stopPingLoop();
      this.activeMode = null;
      this.events.onPingUpdate(null);
      this.events.onStatusChange('disconnected', 'Disconnected from host.', null);
    });

    conn.on('error', () => {
      if (this.destroyed || this.guestConn !== conn) return;
      if (this.activeMode !== 'webrtc') {
        this.activateRelayFallback();
        return;
      }
      this.stopPingLoop();
      this.activeMode = null;
      this.events.onPingUpdate(null);
      this.events.onStatusChange('error', 'Peer connection error.', null);
    });
  }

  private handleNetMessage(
    raw: unknown,
    senderClientId?: string,
    senderSlot?: number
  ): void {
    const msg = raw as NetMessage;
    if (!msg || typeof msg !== 'object' || !('type' in msg)) return;
    this.lastRxAt = performance.now();

    if (msg.type === 'ping') {
      const pong: NetMessage = { type: 'pong', ts: msg.ts, clientId: this.localClientId };
      if (this.role === 'host' && senderClientId) {
        this.sendToGuest(senderClientId, pong);
      } else {
        this.send(pong);
      }
      return;
    }

    if (msg.type === 'pong') {
      const rtt = Math.max(1, Math.round(performance.now() - msg.ts));
      this.events.onPingUpdate(rtt);
      return;
    }

    if (msg.type === 'welcome' && this.role === 'guest') {
      if (msg.targetClientId !== this.localClientId) return;
      this.localSlot = msg.slot;
      this.events.onAssignedSlot?.(this.localSlot);
    }

    this.events.onMessage(msg, senderClientId, senderSlot);
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.lastRxAt = performance.now();
    this.send({ type: 'ping', ts: performance.now(), clientId: this.localClientId });
    this.pingTimer = window.setInterval(() => {
      if (!this.isConnected()) return;
      const now = performance.now();
      if (this.role === 'host') {
        const timedOut: string[] = [];
        for (const [cid, guest] of this.hostGuests.entries()) {
          if (now - guest.lastRxAt > HEARTBEAT_TIMEOUT_MS) {
            timedOut.push(cid);
          }
        }
        for (const cid of timedOut) {
          this.removeHostGuest(cid, 'Player timed out.');
        }
        if (this.hostGuests.size > 0) {
          this.send({ type: 'ping', ts: now });
        }
      } else {
        if (now - this.lastRxAt > HEARTBEAT_TIMEOUT_MS) {
          this.stopPingLoop();
          this.activeMode = null;
          this.events.onPingUpdate(null);
          this.events.onStatusChange('disconnected', 'Lost connection to host.', null);
          return;
        }
        this.send({ type: 'ping', ts: now, clientId: this.localClientId });
      }
    }, 2000);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private clearConnectTimers(): void {
    if (this.connectTimeout !== null) {
      window.clearTimeout(this.connectTimeout);
      this.connectTimeout = null;
    }
    if (this.relayFallbackTimer !== null) {
      window.clearTimeout(this.relayFallbackTimer);
      this.relayFallbackTimer = null;
    }
    this.stopRelayRetry();
  }

  public sendToGuest(clientId: string, msg: NetMessage): void {
    if (this.role !== 'host') return;
    const guest = this.hostGuests.get(clientId);
    if (!guest) return;
    if (guest.conn && guest.conn.open) {
      try {
        guest.conn.send(msg);
      } catch {
        // Ignore transient closed-channel send race
      }
    } else if (guest.viaRelay && this.relay?.isReady()) {
      this.relay.publishJson(msg);
    }
  }

  public send(msg: NetMessage): void {
    if (this.role === 'host') {
      let needsRelayBroadcast = false;
      for (const guest of this.hostGuests.values()) {
        if (guest.conn && guest.conn.open) {
          try {
            guest.conn.send(msg);
          } catch {
            // Ignore transient closed-channel send race
          }
        } else if (guest.viaRelay) {
          needsRelayBroadcast = true;
        }
      }
      if (needsRelayBroadcast && this.relay?.isReady()) {
        this.relay.publishJson(msg);
      }
      return;
    }

    if (this.activeMode === 'webrtc') {
      if (this.guestConn && this.guestConn.open) {
        try {
          this.guestConn.send(msg);
        } catch {
          // Ignore transient closed-channel send race
        }
      }
    } else if (this.activeMode === 'relay') {
      const envelope: RelayEnvelope = {
        __sbFrom: this.localClientId,
        msg,
      };
      this.relay?.publishJson(envelope);
    }
  }

  private cleanupAll(): void {
    this.stopPingLoop();
    this.clearConnectTimers();
    this.activeMode = null;
    this.relayHandshakeActive = false;
    this.maxPlayers = 2;
    this.localSlot = 0;
    if (this.relay) {
      this.relay.close();
      this.relay = null;
    }
    if (this.guestConn) {
      try {
        this.guestConn.close();
      } catch {
        // Ignore
      }
      this.guestConn = null;
    }
    for (const guest of this.hostGuests.values()) {
      if (guest.conn) {
        try {
          guest.conn.close();
        } catch {
          // Ignore
        }
      }
    }
    this.hostGuests.clear();
    this.connToClientId.clear();
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // Ignore
      }
      this.peer = null;
    }
  }

  public destroy(): void {
    this.destroyed = true;
    this.cleanupAll();
    this.role = null;
    this.roomCode = '';
    this.events.onPingUpdate(null);
  }
}
