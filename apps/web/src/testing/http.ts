import type { HttpRequest } from '@angular/common/http';
import type { HttpTestingController, TestRequest } from '@angular/common/http/testing';

/**
 * Waits until a request matching `url` (or the predicate) is sent and returns it.
 * `match` removes what it returns, so each request is taken only once.
 */
export function nextRequest(
  http: HttpTestingController,
  url: string | ((req: HttpRequest<unknown>) => boolean),
): Promise<TestRequest> {
  return vi.waitFor(() => {
    const [req] = typeof url === 'string' ? http.match(url) : http.match(url);
    if (req === undefined)
      throw new Error(`${typeof url === 'string' ? url : 'request'} not sent yet`);
    return req;
  });
}
