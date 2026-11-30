import { defineContract, defineEndpoint } from '@rexezuge/contracts';
import { z } from 'zod';
import { ListImagesQuerySchema, SetBlockedSchema } from '@image-host/shared/schema';

/**
An image as the API presents it. Mirrors `ImageView` in `@image-host/shared/model`.
*/
const ImageViewSchema = z.object({
  id: z.number().int(),
  slug: z.string(),
  fileName: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().nullable(),
  createdAt: z.string(),
  blocked: z.boolean(),
  viewCount: z.number().int(),
  url: z.string(),
});

const ImagePageSchema = z.object({
  success: z.literal(true),
  data: z.array(ImageViewSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
});

const SuccessSchema = z.object({ success: z.literal(true) });

const ImageIdParams = z.object({ id: z.string() });

/**
 * The JSON image endpoints. Upload is not here: it is a multipart body, which contracts cannot declare.
 * TODO(sdk): a multipart/form-data body slot in defineEndpoint would let `POST /user/images` join this contract.
 */
const imagesContract = defineContract({
  listImages: defineEndpoint({
    method: 'GET',
    path: '/user/images',
    summary: 'List the caller’s images',
    tags: ['images'],
    auth: 'access',
    query: ListImagesQuerySchema,
    response: ImagePageSchema,
  }),
  deleteImage: defineEndpoint({
    method: 'DELETE',
    path: '/user/images/:id',
    summary: 'Delete one of the caller’s images',
    tags: ['images'],
    auth: 'access',
    params: ImageIdParams,
    response: SuccessSchema,
    errors: { 404: 'No such image' },
  }),
  setImageBlocked: defineEndpoint({
    method: 'PUT',
    path: '/user/images/:id/block',
    summary: 'Block or unblock a share link',
    tags: ['images'],
    auth: 'access',
    params: ImageIdParams,
    body: SetBlockedSchema,
    response: SuccessSchema,
    errors: { 404: 'No such image' },
  }),
});

export { ImagePageSchema, ImageViewSchema, imagesContract };
