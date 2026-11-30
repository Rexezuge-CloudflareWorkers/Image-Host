import { defineContract, defineEndpoint } from '@rexezuge/contracts';
import { z } from 'zod';
import { ListImagesQuerySchema, SetBlockedSchema, UploadConstraints } from '@image-host/shared/schema';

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

const UploadedImageSchema = z.object({ success: z.literal(true), image: ImageViewSchema });

const SuccessSchema = z.object({ success: z.literal(true) });

const ImageIdParams = z.object({ id: z.string() });

/**
 * The image endpoints. Upload is the one multipart body: one file part under `UploadConstraints.fieldName`, held to the
 * upload ceiling and media-type allow-list by the kit (400 unknown part, 413 too large, 415 wrong type). The service
 * still owns the domain checks (accepted prefixes, the env-configurable limit, the empty file).
 */
const imagesContract = defineContract({
  uploadImage: defineEndpoint({
    method: 'POST',
    path: '/user/images',
    summary: 'Upload an image',
    tags: ['images'],
    auth: 'access',
    status: 201,
    body: {
      kind: 'multipart',
      files: {
        [UploadConstraints.fieldName]: { maxBytes: UploadConstraints.maxBytes, mediaTypes: [...UploadConstraints.mediaTypes] },
      },
    },
    response: UploadedImageSchema,
  }),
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

export { ImagePageSchema, ImageViewSchema, UploadedImageSchema, imagesContract };
