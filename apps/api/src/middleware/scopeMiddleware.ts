import type { Next } from 'hono';
import { createRequestScope, type Container } from '@image-host/backend-services/composition';
import type { ApiContext } from '@/types';

/**
 * Installs one `Container` per request.
 *
 * Mounted as the kit's `beforeAuth` hook, so every *data* route, including the anonymous `GET /i/:slug`, resolves
 * services through `getScope(c)` rather than each minting its own container. One container means one `ImagesDAO`
 * and one Telegram client per request, and it is what lets a unit test swap one collaborator.
 */
async function scopeMiddleware(c: ApiContext, next: Next): Promise<void> {
  c.set('Scope', createRequestScope(c.env));
  await next();
}

/**
The request's container. Throws rather than returning undefined: a missing scope is a wiring bug.
*/
function getScope(c: Pick<ApiContext, 'get'>): Container {
  const scope = c.get('Scope');
  if (!scope) {
    throw new Error('No request scope. Is scopeMiddleware registered as a beforeAuth hook?');
  }
  return scope;
}

export { getScope, scopeMiddleware };
