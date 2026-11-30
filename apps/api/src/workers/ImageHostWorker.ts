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
import { registerContractRoutes, registerUploadRoute } from './routes/UserRoutes';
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
 * The `Cross-Origin-Resource-Policy` of a share-link response.
 *
 * The kit sets `same-origin` on every response, which makes a browser refuse to render `<img src="https://host/i/...">`
 * on any other site: the one thing a share link exists to do. Only `GET /i/:slug` is relaxed, after the kit has
 * answered, so every other path keeps the strict header.
 * TODO(sdk): a per-path `Cross-Origin-Resource-Policy` override in `createApiApp` would remove this wrapper.
 */
const SHARE_PATH = /^\/i\/[^/]+$/;

function allowCrossOriginEmbedding(request: Request, response: Response): Response {
  if (request.method !== 'GET' || !SHARE_PATH.test(new URL(request.url).pathname) || response.status !== 200) return response;
  const relaxed = new Response(response.body, response);
  relaxed.headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
  return relaxed;
}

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
      // The upload is multipart, which no JSON path may send. Excluding exactly this path (and nothing under it) is
      // narrower than adding multipart to `allowed` for every `/user/*` mutation, and it fails closed: the route's own
      // form parser answers 400 to a body that is not multipart.
      contentType: { exclude: [UPLOAD_PATH] },
    },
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
      registerUploadRoute(hono);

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
    return allowCrossOriginEmbedding(request, await this.app.fetch(request, env, ctx as unknown as ExecutionContext));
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
