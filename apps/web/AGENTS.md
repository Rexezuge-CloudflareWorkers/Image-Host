# Image-Host — Web SPA

Scope: `apps/web/**`. Parent index: [`../../AGENTS.md`](../../AGENTS.md). The route surfaces the SPA talks to: [`../api/AGENTS.md`](../api/AGENTS.md).

## One document, four renders

The Worker serves the same shell to everyone, so the client decides what to show. `App.tsx` probes `GET /user/me` with the kit's `useCurrentUser` and renders through `LocalizedCurrentUserGate`:

| Probe state                                          | Renders                                   |
| ---------------------------------------------------- | ----------------------------------------- |
| loading                                              | the kit's spinner (no anonymous flash)    |
| `401` / `403`, or "not the API's answer" (see below) | `PublicView` — the landing page           |
| any other API error (`5xx`, `429`)                   | the kit's retry screen, `reload` on press |
| a user                                               | `ConsoleView` — upload + library          |

**Loading is its own state** so the anonymous view never flashes on an authenticated load. **A `5xx` is not "signed out"**: it used to show the landing page and told a signed-in user to sign in again because the server hiccuped.

**"Not the API's answer" is treated as signed out.** Cloudflare Access answers an unauthenticated `/user/*` request with a redirect to its login page. The browser reports that as a network failure (the client's error carries the thrown `TypeError` as its `cause`) or `fetch` returns the login page's HTML with a 2xx (a status below 400 and a malformed-body error). Either is "this did not come from the API", which is the one reading that is safe. The gate's labels are the kit's, in every supported locale; `src/i18n.ts` only boots the i18next runtime it reads (English bundle, empty).

The sign-in affordance points at `/user/`, not `/`. `/user/` is the path Cloudflare Access is configured to intercept, so navigating there starts the login flow; `/` deliberately does not.

## The API client

`src/lib/api.ts`: one `createApiClient` (same-origin, cookies only, no token in JavaScript) and `createContractClient(apiContract)` for the JSON endpoints. Errors are `ServiceError`s decoded from the family envelope: branch on `error.status`, show `error.message`. Upload goes through the same client: `api.uploadImage({ body: FormData })`, which the kit passes through without JSON encoding. Concurrent probes are not deduplicated by hand any more; the kit's hook owns the request.

## Conventions

- **Client-side routes under `/user/`; everything else is bytes or 404.** No client route is a data path, so the Worker's catch-all cannot serve HTML where a share link should stream.
- **No optimistic mutations.** `delete` and `block` await the server then reload. An optimistic delete the server rejects — and it can, with a 404 — would leave a row that no longer exists.
- **A 401 anywhere sends the user to `/user/`.** The session can lapse while the console is open, and the probe is the only thing that can move the app back to the anonymous view.
- **The multipart field name comes from `@image-host/shared/schema`.** The client and the server read the same constant, so they cannot drift into a 400 that only reproduces in a browser.
- **A drag needs `dragover` cancelled, and file drags only.** Without it no `drop` is delivered and the browser opens the file — taking the console with it, which is the failure the drop zone exists to prevent. A _text_ drag must reach the browser untouched: cancelling that one is what would stop text being dropped into the library's search box. `useFileDrop` holds both halves.
- **The drop zone highlights on a counter, not a boolean.** `dragleave` fires when the pointer moves onto a child of the zone, so a boolean flickers off mid-drag. `useFileDrop` is the only place that logic lives, and the enter/enter/leave case in `test/web/ConsoleView.test.tsx` is what pins it.
- **Upload pre-checks assert the server's rules, they do not replace them.** `lib/upload.ts` mirrors `ImageService.upload`'s checks, order and wording against the same shared constants, so a refused file is named identically on both sides. The size ceiling is `UploadConstraints.maxBytes` — the constant, not a deployment's configured `MAX_UPLOAD_BYTES` — so the client can only ever be _looser_ than the server, which stays authoritative and still answers 413.
- English UI text uses Title Case.

## Build

`vite.config.ts` pins an **absolute `root`** for `spaShellEmbedPlugin`. The plugin defaults to `process.cwd()`, which `pnpm --filter` sets to `apps/web` — the shell would be written to `apps/web/apps/api/...` and the build would still succeed. See [`../../docs/agents/runtime/AGENTS.md`](../../docs/agents/runtime/AGENTS.md).

The dev server proxies both `/user` and `/i` to `http://localhost:8787`; `/user` uses the kit's `origin: true`, which rewrites `Origin` / `Referer` to the worker's origin so a local mutation passes the worker's origin guard. The `/i` entry matters as much as the API one: an `<img src="/i/...">` pointing at the dev server's own port would 404 and the previews would render as broken.

## Testing

Suites live in `test/web/**` (jsdom) and import through the `@image-host/web/*` alias. The probe's request/abort handling is the kit's.
