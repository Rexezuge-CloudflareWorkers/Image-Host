import { isD1DailyLimitError } from '@rexezuge/d1';
import { createApiApp } from '@rexezuge/http/hono';
import { AbstractEntrypointWorker, createLogger } from '@rexezuge/runtime';
import type { WorkerExecutionContext, WorkerScheduledController } from '@rexezuge/runtime';
import { AppConfiguration } from '@image-host/backend-services/config';
import { MAX_UPLOAD_BYTES } from '@image-host/shared/constants';
import { SPA_HTML } from '@/generated/spa-shell';
import { scopeMiddleware, userAuthentication } from '@/middleware';
import type { ApiApp, ApiVariables } from '@/types';
import { registerPublicRoutes } from './routes/PublicRoutes';
import { registerContractRoutes } from './routes/UserRoutes';
import { handleScheduled } from './scheduled';

/**
The ceiling for every JSON body. Only the upload path takes more.
*/
const DEFAULT_MAX_BODY_BYTES = 1_048_576;

/**
 * Multipart framing (boundary lines and part headers) added to the file's own bytes. The service enforces the exact
 * file limit; this slack only keeps the edge guard from rejecting a file that is within it.
 */
const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

/**
The one path that takes a file: `POST /user/images`. An exact match, so no other `/user/images/...` path gets the large ceiling.
*/
const UPLOAD_PATH = '/user/images';

/**
The one public path whose bytes other sites embed: `GET /i/:slug`. The kit relaxes `Cross-Origin-Resource-Policy` for a
`GET`/`HEAD` that answered 2xx or 304 here only; errors and every other path keep `same-origin`. It is not under
`sensitivePaths` (the kit refuses a relaxed path that is).
*/
const SHARE_PATH = /^\/i\/[^/]+$/;

/**
 * Builds the application.
 *
 * ### Route surfaces
 *
 * Two, and the split is the security design rather than a routing convenience:
 *
 * - **`/user/*` is the human surface and sits behind Cloudflare Access.** Upload, management and the console live
 *   here, with the kit's origin guard (a mutation with neither `Origin` nor `Referer` is rejected), content-type
 *   guard and body ceiling.
 * - **Everything else is public.** `GET /i/:slug` has to work in an `<img src>` with no cookie, no header and no
 *   session, and `GET /` serves the SPA shell so an anonymous visitor sees a landing page instead of a login
 *   redirect. The client's auth state is discovered by probing `GET /user/me`, not by the server choosing a document.
 */
function createImageHostApp(): ApiApp {
  return createApiApp<Env, ApiVariables>({
    logger: (env) => createLogger('api', 'Rexezuge-CloudflareWorkers/Image-Host', env),
    // Only private surfaces are `no-store`. `/i/:slug` keeps its own `immutable` caching and `/health` stays cacheable.
    sensitivePaths: ['/user/', '/docs', '/openapi.json'],
    docs: { info: { title: 'Image Host', version: '1' } },
    hardening: {
      // Every guard stays on. The one loosening is a larger ceiling for the upload path, taken from `MAX_UPLOAD_BYTES`.
      maxBodyBytes: (env) => ({
        default: DEFAULT_MAX_BODY_BYTES,
        paths: [
          { match: UPLOAD_PATH, maxBytes: AppConfiguration.fromEnv(env).getMaxUploadBytes(MAX_UPLOAD_BYTES) + MULTIPART_OVERHEAD_BYTES },
        ],
      }),
      // The upload contract admits `multipart/form-data` for its own method and path only: no `contentType.exclude`.
    },
    // A share link is embedded cross-site (`<img src="https://host/i/...">`); nothing else may be.
    securityHeaders: { crossOriginResourcePolicy: { paths: [{ match: SHARE_PATH, policy: 'cross-origin' }] } },
    errors: {
      dailyLimit: isD1DailyLimitError,
    },
    hooks: { beforeAuth: [scopeMiddleware] },
    auth: {
      '/user/*': userAuthentication(),
      // The generated OpenAPI document describes the management surface; it is no more public than that surface.
      '/docs': userAuthentication(),
      '/openapi.json': userAuthentication(),
    },
    rateLimits: [{ path: '/user/*', keyPrefix: 'user', windowMs: 60_000, max: 300 }],
    routes: (app, { hono }) => {
      registerPublicRoutes(hono);
      registerContractRoutes(app);

      // The public shell. Served to everyone: the SPA renders an anonymous landing page or the console depending on
      // what `GET /user/me` reports. Navigating to `/user/` instead is what triggers the Zero Trust login flow.
      hono.get('/', (c) => c.html(SPA_HTML));
      // Preserves the query string across the redirect, so a deep link that was rewritten to `/user` keeps it.
      hono.get('/user', (c) => c.redirect('/user/' + new URL(c.req.url).search));
      // The SPA catch-all: the shell for `/user/*` (the authenticated console and any client-side route under it), and
      // a 404 envelope for everything else, so a dead share link never answers 200 with an HTML page.
      hono.get('*', (c, next) => (new URL(c.req.url).pathname.startsWith('/user/') ? c.html(SPA_HTML) : next()));
    },
  });
}

class ImageHostWorker extends AbstractEntrypointWorker {
  private readonly app: ApiApp = createImageHostApp();

  protected async onRequest(request: Request, env: Env, ctx: WorkerExecutionContext): Promise<Response> {
    return await this.app.fetch(request, env, ctx as unknown as ExecutionContext);
  }

  /**
   * The cron surface: the daily `image_views` retention prune. One trigger (see `apps/api/wrangler.template.jsonc`), so
   * the handler does not branch on `event.cron`. The base class logs a throw and contains it.
   */
  protected override async onScheduled(event: WorkerScheduledController, env: Env): Promise<void> {
    await handleScheduled(event, env);
  }
}

export { createImageHostApp, ImageHostWorker };
