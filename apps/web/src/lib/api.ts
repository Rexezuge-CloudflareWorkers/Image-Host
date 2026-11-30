import { createApiClient, createContractClient, serviceErrorFromResponse } from '@rexezuge/web';
import { apiContract } from '@image-host/contracts';
import type { ImageView } from '@image-host/shared/model';
import { UploadConstraints } from '@image-host/shared/schema';

/**
 * The SPA's one transport: same-origin, cookies only, no token in JavaScript. Errors are `ServiceError`s decoded from
 * the family `{ Exception: { Type, Message } }` envelope (an Access login page or a proxy body decodes to a status-only
 * error), so a component branches on `error.status` and shows `error.message`.
 */
export const apiClient = createApiClient((input, init) => fetch(input, init));

/**
The typed call for every contract endpoint (`/user/me`, list, delete, block).
*/
export const api = createContractClient(apiContract, { apiClient });

/**
 * `POST /user/images`, multipart. A contract cannot declare a multipart body and `createApiClient` always JSON-encodes
 * its `body`, so the upload is a plain `fetch` whose failures go through the kit's own decoder. `Content-Type` is left
 * unset so the browser adds the multipart boundary.
 * TODO(sdk): `createApiClient` passing a `FormData` body through untouched would let this use the client (and its bookmarks).
 */
export async function uploadImage(file: File): Promise<{ success: true; image: ImageView }> {
  const formData = new FormData();
  // The field name is shared with the server, from the same module, so the two cannot drift into a 400 that only
  // reproduces in the browser.
  formData.append(UploadConstraints.fieldName, file);
  const response = await fetch('/user/images', { method: 'POST', body: formData });
  if (!response.ok) throw await serviceErrorFromResponse(response);
  return await response.json<{ success: true; image: ImageView }>();
}
