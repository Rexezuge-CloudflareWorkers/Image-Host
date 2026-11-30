import { createApiClient, createContractClient } from '@rexezuge/web';
import { apiContract } from '@image-host/contracts';
import type { ImageView } from '@image-host/shared/model';
import { UploadConstraints } from '@image-host/shared/schema';
import { mimeForFileName } from '@image-host/shared/utils';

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
 * `POST /user/images`, multipart, through the contract client: it passes a `FormData` body through untouched and leaves
 * `Content-Type` unset, so the browser adds the multipart boundary.
 */
export async function uploadImage(file: File): Promise<{ success: true; image: ImageView }> {
  const formData = new FormData();
  // The field name is shared with the server, from the same module, so the two cannot drift into a 400 that only
  // reproduces in the browser.
  // A browser may leave `type` empty; the server used to fall back to the extension, and the contract needs a declared
  // type, so the same fallback is applied here.
  const declared = file.type === '' ? new File([file], file.name, { type: mimeForFileName(file.name) }) : file;
  formData.append(UploadConstraints.fieldName, declared);
  return await api.uploadImage({ body: formData });
}
