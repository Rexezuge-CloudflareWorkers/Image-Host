import { api } from '../lib/api';

export { uploadImage } from '../lib/api';

export function listImages(page = 0, query?: string) {
  return api.listImages({ query: { page, ...(query !== undefined && { q: query }) } });
}

export function deleteImage(id: number) {
  return api.deleteImage({ params: { id: String(id) } });
}

export function setImageBlocked(id: number, blocked: boolean) {
  return api.setImageBlocked({ params: { id: String(id) }, body: { blocked } });
}
