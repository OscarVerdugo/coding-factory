import { Injectable, InjectionToken, inject, signal } from '@angular/core';
import { WsTopicMessage, type WsClientMessage, type WsTopic } from '@factory/shared';

/** The part of a WebSocket the service uses; replaced in tests. */
export interface LiveSocket {
  readonly readyState: number;
  onopen: ((event: Event) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  send(data: string): void;
  close(): void;
}

export const LIVE_SOCKET_FACTORY = new InjectionToken<(url: string) => LiveSocket>(
  'LIVE_SOCKET_FACTORY',
  {
    providedIn: 'root',
    factory: () => (url: string) => new WebSocket(url),
  },
);

interface Listener {
  onMessage: (message: WsTopicMessage) => void;
  /** Called after the socket reconnects: live messages may have been missed. */
  onReconnect?: () => void;
}

const OPEN = 1;
const MAX_BACKOFF_MS = 10_000;

/**
 * Live updates from the server over `/ws` (design-v0.1 §10). The session cookie
 * authenticates the socket. Connects on the first subscription, reconnects with
 * backoff and subscribes again to every topic.
 */
@Injectable({ providedIn: 'root' })
export class LiveService {
  private readonly createSocket = inject(LIVE_SOCKET_FACTORY);
  private readonly listeners = new Map<WsTopic, Set<Listener>>();
  private socket: LiveSocket | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private backoffMs = 1000;
  private everOpened = false;

  readonly connected = signal(false);

  subscribe(topic: WsTopic, listener: Listener): () => void {
    let set = this.listeners.get(topic);
    const isNewTopic = !set;
    if (!set) {
      set = new Set();
      this.listeners.set(topic, set);
    }
    set.add(listener);
    if (this.socket === null) this.connect();
    else if (isNewTopic) this.send({ type: 'subscribe', topic });

    return () => {
      const current = this.listeners.get(topic);
      if (!current) return;
      current.delete(listener);
      if (current.size > 0) return;
      this.listeners.delete(topic);
      this.send({ type: 'unsubscribe', topic });
      if (this.listeners.size === 0) this.disconnect();
    };
  }

  private connect(): void {
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    const socket = this.createSocket(`${scheme}://${location.host}/ws`);
    this.socket = socket;
    socket.onopen = () => {
      this.connected.set(true);
      this.backoffMs = 1000;
      for (const topic of this.listeners.keys()) this.send({ type: 'subscribe', topic });
      if (this.everOpened) {
        for (const set of this.listeners.values()) for (const l of set) l.onReconnect?.();
      }
      this.everOpened = true;
    };
    socket.onmessage = (event) => this.dispatch(event.data);
    socket.onclose = () => {
      this.connected.set(false);
      if (this.socket !== socket) return;
      this.socket = null;
      if (this.listeners.size > 0) {
        this.retry = setTimeout(() => {
          this.retry = null;
          if (this.socket === null && this.listeners.size > 0) this.connect();
        }, this.backoffMs);
        this.backoffMs = Math.min(this.backoffMs * 2, MAX_BACKOFF_MS);
      }
    };
  }

  private disconnect(): void {
    if (this.retry !== null) clearTimeout(this.retry);
    this.retry = null;
    const socket = this.socket;
    this.socket = null;
    this.everOpened = false;
    this.connected.set(false);
    socket?.close();
  }

  private send(message: WsClientMessage): void {
    if (this.socket?.readyState === OPEN) this.socket.send(JSON.stringify(message));
  }

  private dispatch(data: unknown): void {
    if (typeof data !== 'string') return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    const result = WsTopicMessage.safeParse(parsed);
    if (!result.success) return; // the hello greeting and unknown messages
    for (const listener of this.listeners.get(result.data.topic) ?? []) {
      listener.onMessage(result.data);
    }
  }
}
