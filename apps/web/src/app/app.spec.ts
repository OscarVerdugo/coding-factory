import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  type TestRequest,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { MeResponse } from '@factory/shared';
import { App } from './app';
import { ConnectionService } from './core/connection.service';

const ME: MeResponse = {
  user: { id: 1, name: 'oscar' },
  settings: { allowedRoots: [], worktreesDir: null, defaultModel: null, autoPermissions: false },
};

function fakeLocation(href: string): Location {
  return { href } as Location;
}

describe('ConnectionService and App', () => {
  let http: HttpTestingController;
  let service: ConnectionService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [App],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    http = TestBed.inject(HttpTestingController);
    service = TestBed.inject(ConnectionService);
  });

  afterEach(() => http.verify());

  /** Waits for the request to be sent. `match` removes what it returns, so call it only once. */
  function nextRequest(url: string): Promise<TestRequest> {
    return vi.waitFor(() => {
      const [req] = http.match(url);
      if (req === undefined) throw new Error(`${url} not sent yet`);
      return req;
    });
  }

  async function flushNext(url: string, body: object | null, status = 200): Promise<void> {
    const req = await nextRequest(url);
    if (status === 200) req.flush(body);
    else req.flush(body, { status, statusText: 'error' });
  }

  it('exchanges the URL token, removes it from the address bar and connects', async () => {
    const history = { state: null, replaceState: vi.fn() } as unknown as History;
    const done = service.connect(
      fakeLocation('http://localhost:4200/board?token=secret#x'),
      history,
    );

    const session = await nextRequest('/api/session');
    expect(session.request.method).toBe('POST');
    expect(session.request.body).toEqual({ token: 'secret' });
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/board#x');
    session.flush(null, { status: 204, statusText: 'No Content' });

    await flushNext('/api/health', { status: 'ok', version: '0.0.0' });
    await flushNext('/api/me', ME);
    await done;

    expect(service.state()).toEqual({ kind: 'connected', version: '0.0.0', me: ME });
  });

  it('reports unauthorized when there is no valid session', async () => {
    const done = service.connect(fakeLocation('http://localhost:4200/'), window.history);
    await flushNext('/api/health', { status: 'ok', version: '0.0.0' });
    await flushNext('/api/me', { error: 'unauthorized', message: 'x' }, 401);
    await done;
    expect(service.state()).toEqual({ kind: 'unauthorized' });
  });

  it('reports offline when the server is unreachable', async () => {
    const done = service.connect(fakeLocation('http://localhost:4200/'), window.history);
    (await nextRequest('/api/health')).error(new ProgressEvent('error'));
    await done;
    expect(service.state()).toEqual({ kind: 'offline' });
  });

  it('renders the connected user', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await flushNext('/api/health', { status: 'ok', version: '0.0.0' });
    await flushNext('/api/me', ME);
    // The sidebar loads the project list once connected.
    await flushNext('/api/projects', [
      { id: 1, name: 'coding-factory', keyPrefix: 'CF', repoCount: 1, createdAt: '' },
    ]);
    await fixture.whenStable();
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent?.replace(/\s+/g, ' ') ?? '';
    expect(text).toContain('Connected as oscar');
    expect(text).toContain('coding-factory');
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('.nav-item .key')?.textContent,
    ).toBe('CF');
  });
});
