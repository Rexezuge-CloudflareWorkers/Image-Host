export { CurrentUserSchema, userContract } from './user';
export { ImagePageSchema, ImageViewSchema, UploadedImageSchema, imagesContract } from './images';

import { defineContract } from '@rexezuge/contracts';
import { imagesContract } from './images';
import { userContract } from './user';

/**
Everything the SPA calls through `createContractClient`.
*/
export const apiContract = defineContract({ ...userContract, ...imagesContract });
