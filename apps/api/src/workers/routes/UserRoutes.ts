import { registerContract } from '@rexezuge/http/hono';
import { BadRequestError } from '@rexezuge/errors';
import { imagesContract, userContract } from '@image-host/contracts';
import { UploadConstraints } from '@image-host/shared/schema';
import { Tokens } from '@image-host/backend-services/composition';
import { getScope } from '@/middleware';
import type { ApiApp, ApiContext } from '@/types';

/**
 * The authenticated half of the API. Every route here is owner-scoped: the address comes from the Zero Trust session
 * (the kit's `AuthenticatedUserEmailAddress`) and is passed into the DAO query, so there is no "fetch then compare"
 * step to forget.
 *
 * The JSON endpoints are `@image-host/contracts` endpoints, registered with the kit's `registerContract`: the zod
 * schemas validate the request, document it at `/docs`, and type the SPA's calls. A contract endpoint answers 401 when
 * the Access middleware did not run on its path, so unmounting auth cannot open one. Upload is one of them: its
 * multipart body is parsed and held to the file limit and media-type allow-list by the kit.
 */
function registerContractRoutes(app: ApiApp): void {
  /**
   * The client's authentication probe.
   *
   * The SPA calls this on mount: a 200 is the only signal that means "authenticated", which is why this route exists
   * separately from the rest of `/user/*` rather than being inferred from them.
   */
  registerContract(app, userContract, {
    getCurrentUser: (_input, c) => ({ email: c.get('AuthenticatedUserEmailAddress') }),
  });

  registerContract(app, imagesContract, {
    // 201: the slug is new and the share link did not exist before. The kit has already enforced the file part, its
    // ceiling and its media type; `ImageService.upload` owns the domain checks (accepted prefixes, the env-configurable
    // limit, an empty file) and the Telegram write.
    uploadImage: async ({ body }, c) => {
      const images = await getScope(c).get(Tokens.ImageService);
      const { image } = await images.upload(ownerEmail(c), originOf(c), body.files[UploadConstraints.fieldName]);
      return { success: true as const, image };
    },
    listImages: async ({ query }, c) => {
      const images = await getScope(c).get(Tokens.ImageService);
      const page = await images.listOwned(ownerEmail(c), originOf(c), query.page, query.pageSize, query.q);
      return { success: true as const, ...page };
    },
    deleteImage: async ({ params }, c) => {
      await (await getScope(c).get(Tokens.ImageService)).softDelete(ownerEmail(c), parseId(params.id));
      return { success: true as const };
    },
    setImageBlocked: async ({ params, body }, c) => {
      await (await getScope(c).get(Tokens.ImageService)).setBlocked(ownerEmail(c), parseId(params.id), body.blocked);
      return { success: true as const };
    },
  });
}

/**
 * The authenticated caller's address, as the kit published it (verified, trimmed, lower-cased).
 */
function ownerEmail(c: Pick<ApiContext, 'get'>): string {
  const email = c.get('AuthenticatedUserEmailAddress');
  if (typeof email !== 'string' || email.length === 0) {
    // Unreachable while `accessAuth` is mounted on `/user/*`. Throwing a 500 rather than reading `undefined` keeps a
    // future unmount from turning into a query scoped to the literal string "undefined".
    throw new Error('AuthenticatedUserEmailAddress is unset. Is accessAuth mounted on /user/*?');
  }
  return email;
}

function originOf(c: Pick<ApiContext, 'req'>): string {
  return new URL(c.req.url).origin;
}

/**
 * Parses a path id.
 *
 * Rejects rather than coercing: `Number('12abc')` is `NaN` and `Number('')` is `0`,
 * so a permissive parse turns a malformed URL into a delete of image 0.
 */
function parseId(raw: string | undefined): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    throw new BadRequestError('Invalid image id.');
  }
  return id;
}

export { registerContractRoutes };
