import { useCurrentUser } from '@rexezuge/web';
import './i18n';
import { LocalizedCurrentUserGate } from '@rexezuge/web/i18n';
import { apiClient } from './lib/api';
import type { CurrentUserResponse } from './types';
import { PublicView } from './components/PublicView';
import { ConsoleView } from './components/ConsoleView';

/**
 * The one document, rendered three ways.
 *
 * The worker serves this same shell to everyone, which is what lets `/` be a public landing page *and* the console
 * without the server picking between two documents. The choice is made here, from the answer to a single probe
 * (`GET /user/me`), through the kit's session gate:
 *
 * - loading: the gate's spinner (the anonymous view must not flash while the probe is in flight).
 * - 401 or 403, or an answer that is not the API's (Cloudflare Access redirecting a signed-out visitor to its login page,
 *   which the browser reports as a network error or which arrives as HTML, or an offline browser): the landing page.
 * - any error the API itself answered (a 5xx, a 429): the gate's retry screen. Showing the landing page there told a
 *   signed-in user to sign in again because the server hiccuped.
 * - a user: the console.
 */
export default function App() {
  const me = useCurrentUser<CurrentUserResponse>(apiClient);
  // "Not the API's answer": the transport failed before any HTTP response (`createApiClient` wraps the thrown
  // `TypeError` as the error's cause), or a 2xx came back that is not JSON (a login page served in the API's place).
  const unreachable = me.error !== null && (me.error.cause instanceof Error || me.error.status < 400);

  return (
    <main className="shell">
      <header className="masthead">
        <h1>Image Host</h1>
        {me.user && <span className="identity">{me.user.email}</span>}
      </header>

      {unreachable ? (
        <PublicView />
      ) : (
        <LocalizedCurrentUserGate state={me} renderUnauthorized={() => <PublicView />}>
          {(user) => <ConsoleView email={user.email} />}
        </LocalizedCurrentUserGate>
      )}
    </main>
  );
}
