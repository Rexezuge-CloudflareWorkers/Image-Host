# Contracts: what moved and what is left

`@image-host/contracts` holds every `/user` endpoint the SPA and the worker share. The worker registers them with `registerContract` (`apps/api/src/workers/routes/UserRoutes.ts`) and the SPA calls them through `createContractClient` (`apps/web/src/lib/api.ts`).

Done: `GET /user/me`, `GET /user/images`, `POST /user/images` (multipart, `201`), `DELETE /user/images/:id`, `PUT /user/images/:id/block`.

## Remaining

- `GET /i/:slug` streams bytes and `GET /health` is a probe; neither is a JSON endpoint, so both stay raw.
- None. The upload's `mediaTypes` is the wildcard families `image/*`, `video/*`, `audio/*` plus exact `application/pdf` (`UploadConstraints.mediaTypes`). The kit never admits active content under a wildcard, so SVG uploads are a `415` by design; do not list `image/svg+xml`.

Differences a contract brings: a bad body or query is a `400` from the schema before the handler runs, an upload with a wrong or empty declared type is a `415` at the edge, and the endpoints appear in `/docs`.
