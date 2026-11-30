# Contracts: what moved and what is left

`@image-host/contracts` holds the JSON endpoints the SPA and the worker share. The worker registers them with `registerContract` (`apps/api/src/workers/routes/UserRoutes.ts`) and the SPA calls them through `createContractClient` (`apps/web/src/lib/api.ts`).

Done (the API has five `/user` endpoints, so all of the JSON ones moved): `GET /user/me`, `GET /user/images`, `DELETE /user/images/:id`, `PUT /user/images/:id/block`.

## Remaining

- `POST /user/images` (multipart upload) stays a hand-written route and a plain `fetch` in the SPA. A contract cannot declare a `multipart/form-data` body, and `createApiClient` always JSON-encodes its `body`. `TODO(sdk)` markers sit in `packages/contracts/src/images.ts` and `apps/web/src/lib/api.ts`. When the kit supports both, move it with `status: 201` and delete `registerUploadRoute` plus its content-type exclude in `ImageHostWorker.ts`.
- `GET /i/:slug` streams bytes and `GET /health` is a probe; neither is a JSON endpoint, so both stay raw.

Wire shapes did not change. Differences a contract brings: a bad body or query is a `400` from the schema before the handler runs (`PUT .../block` with an empty body is now that, not a handler message), and the endpoints appear in `/docs`.
