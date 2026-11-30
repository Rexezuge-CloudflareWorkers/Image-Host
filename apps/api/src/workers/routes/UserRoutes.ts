import { registerContract } from '@rexezuge/http/hono';
import { BadRequestError } from '@rexezuge/errors';
import { imagesContract, userContract } from '@image-host/contracts';
import { Tokens } from '@image-host/backend-services/composition';
import { UploadConstraints } from '@image-host/shared/schema';
import { getScope } from '@/middleware';
import type { ApiApp, ApiContext, RawApiApp } from '@/types';

/**
 * The authenticated half of the API. Every route here is owner-scoped: the address comes from the Zero Trust session
 * (the kit's `AuthenticatedUserEmailAddress`) and is passed into the DAO query, so there is no "fetch then compare"
 * step to forget.
 *
 * The JSON endpoints are `@image-host/contracts` endpoints, registered with the kit's `registerContract`: the zod
 * schemas validate the request, document it at `/docs`, and type the SPA's calls. A contract endpoint answers 401 when
 * the Access middleware did not run on its path, so unmounting auth cannot open one. Upload is a hand-written route
 * because a contract cannot declare a multipart body.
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
 * Upload: `POST /user/images`, multipart, answered 201 (the slug is new and the share link did not exist before).
 *
 * Its size ceiling is the kit's per-path `maxBodyBytes` (see `ImageHostWorker`), checked before this handler reads a
 * byte; `ImageService.upload` then enforces the exact `MAX_UPLOAD_BYTES`. The content-type guard is excluded for this
 * one path and fails closed anyway: `readForm` answers 400 to anything that is not a parseable multipart body.
 */
function registerUploadRoute(app: RawApiApp): void {
  app.post('/user/images', async (c) => {
    const file = readUploadedFile(await readForm(c));
    const images = await getScope(c).get(Tokens.ImageService);
    const { image } = await images.upload(ownerEmail(c), originOf(c), file);
    return c.json({ success: true, image }, 201);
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

/**
 * Parses a multipart body.
 *
 * A malformed body is a 400 rather than the 500 an unhandled
 * `TypeError: Cannot read properties of undefined` would produce — the boundary
 * between "the client sent something wrong" and "we broke" is exactly what this
 * wrapper exists to hold.
 */
async function readForm(c: ApiContext): Promise<FormData> {
  try {
    return await c.req.formData();
  } catch {
    throw new BadRequestError('Expected a multipart/form-data body.');
  }
}

/**
The upload file, typed. A missing field is a 400 naming the field the client owes us.
*/
export function readUploadedFile(formData: FormData): File {
  const entry = formData.get(UploadConstraints.fieldName);
  if (!(entry instanceof File)) {
    throw new BadRequestError(`Missing multipart field "${UploadConstraints.fieldName}".`);
  }
  if (entry.size === 0) {
    throw new BadRequestError('Uploaded file is empty.');
  }
  return entry;
}

export { registerContractRoutes, registerUploadRoute };
