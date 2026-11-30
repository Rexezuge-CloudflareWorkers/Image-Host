import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from '@image-host/web/App';
import { currentUserGateLabels } from '@rexezuge/web/i18n';
import { urlOf } from '../helpers/fetchUrl';

/**
 * The session gate: loading, anonymous, retry and authenticated.
 *
 * The kit's `LocalizedCurrentUserGate` decides: loading holds both views back (so the anonymous view never flashes on an
 * authenticated load), 401/403 and "not the API's answer" are the landing page, and any other error is a retry screen
 * rather than a landing page that tells a signed-in user to sign in again.
 */
function stubMe(response: () => Promise<Response>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = urlOf(input);
    if (url.includes('/user/me')) return response();
    if (url.includes('/user/images')) {
      return Response.json(
        { success: true, data: [], page: 0, pageSize: 20, total: 0 },
        {
          headers: { 'Content-Type': 'application/json' },
        },
      );
    }
    return new Response('{}', { headers: { 'Content-Type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Content-Type': 'application/json' } });

describe('App auth states', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shows nothing but the session check while the probe is pending', async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (urlOf(input).includes('/user/me')) {
          await gate;
          return json({ email: 'owner@example.com' });
        }
        return json({ success: true, data: [], page: 0, pageSize: 20, total: 0 });
      }),
    );

    render(<App />);

    // Not the landing page and not the console — the probe has not answered yet.
    expect(screen.getByLabelText(currentUserGateLabels('en').loading)).toBeInTheDocument();
    expect(screen.queryByText(/sign in to upload/i)).not.toBeInTheDocument();

    release?.();
    await waitFor(() => expect(screen.getByText('owner@example.com')).toBeInTheDocument());
  });

  it('shows the anonymous landing page when the probe rejects', async () => {
    stubMe(() => Promise.reject(new Error('no session')));
    render(<App />);
    await waitFor(() => expect(screen.getByText(/sign in to upload/i)).toBeInTheDocument());
    expect(screen.queryByText('owner@example.com')).not.toBeInTheDocument();
  });

  it('treats a 401 as anonymous', async () => {
    stubMe(() => Promise.resolve(json({ Exception: { Type: 'Unauthorized', Message: 'no' } }, 401)));
    render(<App />);
    await waitFor(() => expect(screen.getByText(/sign in to upload/i)).toBeInTheDocument());
  });

  it('treats the Access login page as anonymous, not as an error', async () => {
    // Cloudflare Access answers an unauthenticated `/user/*` request with a
    // redirect to its login page, and `fetch` follows it — so the SPA receives
    // HTML. Treating that as a parse failure rather than "not signed in" is what
    // would put a login page's markup in front of the user.
    stubMe(() => Promise.resolve(new Response('<!doctype html><title>Access</title>', { status: 200 })));
    render(<App />);
    await waitFor(() => expect(screen.getByText(/sign in to upload/i)).toBeInTheDocument());
    expect(document.body.textContent).not.toContain('<!doctype');
  });

  it('shows a retry screen, not the landing page, when the API answers with a server error', async () => {
    let healthy = false;
    stubMe(() =>
      Promise.resolve(
        healthy ? json({ email: 'owner@example.com' }) : json({ Exception: { Type: 'ServiceUnavailable', Message: 'down' } }, 503),
      ),
    );
    render(<App />);
    const labels = currentUserGateLabels('en');
    await waitFor(() => expect(screen.getByText(labels.errorTitle)).toBeInTheDocument());
    expect(screen.queryByText(/sign in to upload/i)).not.toBeInTheDocument();

    healthy = true;
    fireEvent.click(screen.getByRole('button', { name: labels.retry }));
    await waitFor(() => expect(screen.getByText('owner@example.com')).toBeInTheDocument());
  });

  it('shows the console when the probe resolves', async () => {
    stubMe(() => Promise.resolve(json({ email: 'owner@example.com' })));
    render(<App />);
    await waitFor(() => expect(screen.getByText('owner@example.com')).toBeInTheDocument());
    expect(screen.getByRole('heading', { name: /upload/i })).toBeInTheDocument();
    expect(screen.queryByText(/sign in to upload/i)).not.toBeInTheDocument();
  });

  it('points the sign-in affordance at the Access entry point', async () => {
    stubMe(() => Promise.resolve(json({ Exception: {} }, 401)));
    render(<App />);
    await waitFor(() => expect(screen.getByText(/sign in to upload/i)).toBeInTheDocument());
    // `/user/` is the path Cloudflare Access is configured to intercept; `/` is not.
    expect(screen.getByRole('button', { name: /sign in to upload/i }).closest('a')).toHaveAttribute('href', '/user/');
  });
});
