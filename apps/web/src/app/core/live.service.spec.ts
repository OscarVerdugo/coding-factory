import { TestBed } from '@angular/core/testing';
import type { WsTopicMessage } from '@factory/shared';
import { LIVE_SOCKET_FACTORY, LiveService, type LiveSocket } from './live.service';

class FakeSocket implements LiveSocket {
  readyState = 0;
  onopen: ((event: Event) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  readonly sent: unknown[] = [];
  closed = false;

  constructor(readonly url: string) {}

  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }
  close(): void {
    this.closed = true;
  }
  open(): void {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }
  receive(data: unknown): void {
    this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(data) }));
  }
  drop(): void {
    this.readyState = 3;
    this.onclose?.(new CloseEvent('close'));
  }
}

const changed = (id: number): WsTopicMessage => ({
  type: 'run.changed',
  topic: `update:${id}`,
  run: {
    id: 1,
    updateId: id,
    kind: 'implement',
    status: 'running',
    sessionId: null,
    model: null,
    claudeVersion: null,
    costUsdEstimate: 0,
    numTurns: 0,
    durationMs: null,
    endMessage: null,
    startedAt: '2026-12-17T00:00:00.000Z',
    endedAt: null,
  },
});

describe('LiveService', () => {
  let sockets: FakeSocket[];
  let live: LiveService;

  beforeEach(() => {
    vi.useFakeTimers();
    sockets = [];
    TestBed.configureTestingModule({
      providers: [
        {
          provide: LIVE_SOCKET_FACTORY,
          useValue: (url: string) => {
            const socket = new FakeSocket(url);
            sockets.push(socket);
            return socket;
          },
        },
      ],
    });
    live = TestBed.inject(LiveService);
  });

  afterEach(() => vi.useRealTimers());

  it('connects on the first subscription and routes messages by topic', () => {
    const got: WsTopicMessage[] = [];
    live.subscribe('update:5', { onMessage: (m) => got.push(m) });
    expect(sockets).toHaveLength(1);
    expect(sockets[0]!.url).toMatch(/^ws:\/\/.+\/ws$/);

    sockets[0]!.open();
    expect(live.connected()).toBe(true);
    expect(sockets[0]!.sent).toEqual([{ type: 'subscribe', topic: 'update:5' }]);

    sockets[0]!.receive({ type: 'hello', version: '0.0.0' });
    sockets[0]!.receive(changed(6));
    sockets[0]!.receive(changed(5));
    expect(got).toEqual([changed(5)]);
  });

  it('reconnects, subscribes again and tells listeners they may have missed messages', () => {
    const onReconnect = vi.fn();
    live.subscribe('update:5', { onMessage: () => undefined, onReconnect });
    sockets[0]!.open();
    sockets[0]!.drop();
    expect(live.connected()).toBe(false);

    vi.advanceTimersByTime(1000);
    expect(sockets).toHaveLength(2);
    sockets[1]!.open();
    expect(sockets[1]!.sent).toEqual([{ type: 'subscribe', topic: 'update:5' }]);
    expect(onReconnect).toHaveBeenCalledTimes(1);
  });

  it('unsubscribes and closes the socket when nobody listens', () => {
    const off = live.subscribe('update:5', { onMessage: () => undefined });
    sockets[0]!.open();
    off();
    expect(sockets[0]!.sent.at(-1)).toEqual({ type: 'unsubscribe', topic: 'update:5' });
    expect(sockets[0]!.closed).toBe(true);
    vi.advanceTimersByTime(20_000);
    expect(sockets).toHaveLength(1);
  });
});
