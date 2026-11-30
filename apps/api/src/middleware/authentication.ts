import { accessAuth } from '@rexezuge/http/hono';
import { AppConfiguration } from '@image-host/backend-services/config';
import type { ApiVariables } from '@/types';

/**
 * The fixed identity of the read-only showcase (`DEMO_MODE`). `.invalid` is reserved, so it can never be a real mailbox.
 */
const DEMO_USER_EMAIL = 'demo@image-host.invalid';

/**
 * The signed-in surface: Cloudflare Access through the kit. Mounted on `/user/*` only, so `GET /i/:slug`, the anonymous
 * share link, never reaches it: a share link has to work in an `<img src>` with no session, cookie or header.
 *
 * Closed by the kit and not options here: `email_verified: false` is refused, every failure is one generic 401, and a
 * missing `ACCESS` binding is a 401, never an open door. The two local bypasses are an allow-list on `ENVIRONMENT`
 * (`AppConfiguration.isBypassAllowed`), so `DEV_AUTH_EMAIL` and `DEMO_MODE` are ignored in production instead of
 * authenticating every caller as one address. The account key is the verified address.
 */
function userAuthentication() {
  return accessAuth<Env, ApiVariables>({
    teamDomain: (env) => AppConfiguration.fromEnv(env).getTeamDomain(),
    policyAud: (env) => AppConfiguration.fromEnv(env).getPolicyAud(),
    devBypass: (env) => ({
      allowed: AppConfiguration.fromEnv(env).isBypassAllowed(),
      email: AppConfiguration.fromEnv(env).getDevAuthEmail(),
    }),
    demo: (env) => ({ enabled: AppConfiguration.fromEnv(env).isDemoMode(), email: DEMO_USER_EMAIL }),
    resolveUserId: (email) => Promise.resolve(email),
  });
}

export { DEMO_USER_EMAIL, userAuthentication };
