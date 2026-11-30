# Image-Host — Runtime And Configuration

Scope: Wrangler bindings, build output, migrations, env vars. Parent index: [`../../../AGENTS.md`](../../../AGENTS.md). Workspace layout and the layer table: [`../repo/AGENTS.md`](../repo/AGENTS.md).

## Two deployment targets

| Target       | Name             | Config                             | Serves                                                               |
| ------------ | ---------------- | ---------------------------------- | -------------------------------------------------------------------- |
| Worker (API) | `image-host`     | `apps/api/wrangler.template.jsonc` | `/api`-ish JSON, `/i/:slug` bytes, and the SPA shell                 |
| Pages (SPA)  | `image-host-web` | `apps/web/wrangler.template.jsonc` | `apps/web/dist` static assets; everything else proxies to the Worker |

Both templates are copied to a gitignored `wrangler.jsonc` per deployer. The Worker is materialized by `rexezuge prepare-wrangler` (writes `WRANGLER_JSONC` or falls back to copying the template; `WRANGLER_PATCH_JSON` top-level merge + `WRANGLER_VARS_PATCH_JSON` vars merge, then the template-coverage check, then fills `000…` placeholder ids and auto-provisions the D1 database and Secrets Store).

`functions/[[path]].ts` is the Pages entrypoint: `createPagesProxy()` forwards every non-static path to the Worker over the `API_WORKER` service binding. The factory deletes every forwarding header the client could have set (`X-Real-Ip`, `True-Client-IP`, `Forwarded`, `X-Forwarded-*`) before writing the three the Worker trusts — the Worker reads `cf-connecting-ip` for view telemetry, and a pass-through would let a client forge the IP recorded against a view.

**The custom domain should point at the Worker**, which is where `/user/*` sits behind Access. Pointing it at Pages instead also works — the proxy forwards — but then the Access policy has to cover the Pages hostname or the SPA loads with no session and every API call 401s.

## The SPA shell, and the `root` that pins it

The Worker serves the SPA from its own page-route catch-all as `SPA_HTML`, embedded from `apps/web/dist/index.html` into `apps/api/src/generated/spa-shell.ts` by the Vite `closeBundle` hook. Both are gitignored.

`apps/web/vite.config.ts` passes an **explicit absolute `root`** to `spaShellEmbedPlugin`. This is not optional. The plugin defaults to `process.cwd()`, and `pnpm --filter @image-host/web build` runs the script with the _package_ directory as cwd — so a root-relative `path` writes the shell to `apps/web/apps/api/src/generated/spa-shell.ts`. The build succeeds, the Worker keeps serving the `postinstall` stub, and the only symptom is a blank page in production. `verify:spa-shell` catches it; AWS-AccessBridge and Edge-Git hand-roll the plugin for the same reason.

`postinstall` writes a minimal stub when the file is absent, so `tsc` can resolve `SPA_HTML` in a fresh clone. **The stub is a valid file** — so `verify:spa-shell`, not `tsc`, is the gate that distinguishes a real shell from a stub one.

## Bindings

| Binding              | Kind          | Source                                                                                                                                                                                                                                                                                                |
| -------------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ImageHostDB`        | D1            | template, `database_name: image-host-db`. A **legacy binding name**: every deployment's stored `WRANGLER_JSONC` carries it, and renaming it to `IMAGE_HOST_DB` would fail each deploy at the template-coverage check, so `.rexezuge.jsonc` keeps it with a written reason (`features.d1.legacyName`). |
| `IMAGE_HOST_SECRETS` | Secrets Store | template, `image-host-telegram-bot-token`                                                                                                                                                                                                                                                             |
| `TELEGRAM_CHAT_ID`   | var           | template                                                                                                                                                                                                                                                                                              |

Vars: `ENVIRONMENT`, `DEMO_MODE`, `DEV_AUTH_EMAIL`, `POLICY_AUD`, `TEAM_DOMAIN`, `MAX_UPLOAD_BYTES`, `VIEW_LOG_RETENTION_DAYS`, `TELEGRAM_CHAT_ID`.

**The cron trigger lives in this template and only this one.** `triggers.crons` (`17 3 * * *`) drives `handleScheduled` — the daily `image_views` retention prune. The Pages target cannot carry it (Pages has no cron triggers), so a fork that points its custom domain at Pages still needs the Worker trigger in place, which `rexezuge prepare-wrangler` materializes from this template. Its template-coverage check refuses a config that dropped it: a missing trigger has no symptom at deploy time and shows up only as a view log that grows forever. A deployer whose stored `WRANGLER_JSONC` predates the trigger therefore fails the next deploy until they regenerate it (or add `triggers.crons` to the stored copy) — deliberately, because the alternative is a prune that silently never runs.

`VIEW_LOG_RETENTION_DAYS` (default 30, from `shared/constants`) is read by `ViewLogRetentionService`; a non-positive or non-numeric value falls back to the default rather than honouring a `0` that would empty the log on the next run.

**A Secrets Store binding is not a record.** `IMAGE_HOST_SECRETS` is a `SecretsStoreSecret`: it carries no readable properties and hands the value over through an async `get()`, so the token is read with `await env.IMAGE_HOST_SECRETS.get()`. Reading `env.IMAGE_HOST_SECRETS.TELEGRAM_BOT_TOKEN` yields `undefined` on every request — including the ones where the secret is present and correct. The `secret_name` in the template is how the binding _resolves_ its value; it does not become a property of the binding object.

Nothing checks that `ServiceEnv` agrees with the generated `worker-configuration.d.ts`: `Env extends ServiceEnv`, while `pnpm run typegen` augments `CloudflareEnv`, so the two never meet, and `rexezuge prepare-wrangler --check` compares the materialized config with the template, not with `ServiceEnv`. A binding's type there is a claim about the runtime that nothing verifies, so a test double has to carry the real shape (`{ get: async () => '…' }`) or it is testing a fiction.

`get()` takes no name argument, so a missing secret can only be reported as _this secret in this binding_. `Container.telegramClient` resolves the token up front for that reason — a named 500 beats an upstream `BadGatewayError` that reads like Telegram being down.

**The bot token cannot be generated, and the kit cannot supply it.** A Telegram bot token is issued by `@BotFather`. The kit's `rexezuge init-secrets` (run by the reusable CD workflow) only generates `*-encryption-key` / `*-signing-secret` values and skips a secret that already exists, so it fails with `Unknown secret` for `image-host-telegram-bot-token` when it is absent. **Create it once by hand before the first deploy** (`wrangler secrets-store secret create <store-id> --name image-host-telegram-bot-token --scopes workers --remote`, pasting the `@BotFather` token). Every later deploy finds it and leaves it alone, so a redeploy cannot invalidate a working group — and **a bad token written once survives every later deploy** and has to be deleted and recreated by hand. The `TG_BOT_TOKEN` repository secret is no longer read: the reusable workflow declares none, and GitHub rejects an undeclared one. `TODO(sdk)`: an env-supplied secret mode in `init-secrets` (and a way to pass the secret through `worker-cd.yml`) would restore the one-step bootstrap.

**`DEV_AUTH_EMAIL` and `DEMO_MODE` are ignored outside a local environment.** The kit's `accessAuth` only honours them when `ENVIRONMENT` is on an allow-list (`development`, `dev`, `local`, `test`); an unset value counts as `production`. A value promoted from `.dev.vars` therefore authenticates nobody (it used to be a `500` under `production` and a bypass under any other name, `staging` included). `wrangler dev` needs `ENVIRONMENT=development` in `.dev.vars`.

`MAX_UPLOAD_BYTES` mirrors the Telegram Bot API's own 20 MB ceiling, because `getFile` refuses to return a download URL for anything larger. A raise here without a raise there produces an upload that succeeds and can never be served again.

## Migrations

Apply with `pnpm exec wrangler d1 migrations apply image-host-db [--local|--remote]` (requires a materialized `wrangler.jsonc`, or pass `--config`). Three files: `0001_init.sql`, creating `images` and `image_views`, `0002_image_views_retention.sql`, adding the `viewed_at` index the retention prune scans by, and `0003_lowercase_owner_email.sql`, lower-casing `images.owner_email` because the kit's Access verifier publishes the address lower-cased.

D1 honours neither `PRAGMA foreign_keys = off` nor `PRAGMA legacy_alter_table = on`, and `defer_foreign_keys` does not suppress the `ON DELETE CASCADE` from `image_views.image_id` — so the cascade is real, and a hard `DELETE FROM images` would drop view rows whether or not that was intended. Soft delete avoids the question entirely.

There is **no squash file**, so the migration lock's baseline exemption does not apply and every migration is immutable. See [`../repo/AGENTS.md`](../repo/AGENTS.md).

## The `sendDocument` decision

Every upload uses `sendDocument`, never `sendPhoto`. `sendPhoto` downsamples to a 2560px maximum edge and recompresses, and refuses formats it cannot represent (SVG, AVIF). This host's contract is that the bytes uploaded are the bytes served, so a transparent PNG returned as a flattened JPEG is not a smaller file — it is a corrupted one.

The cost is no inline preview in the Telegram client itself. That is an acceptable trade for a host whose product _is_ the file.

One code path also means one thing to get wrong, rather than five MIME-specific branches — of which the predecessor's was missing the `audio` case entirely, so an uploaded sound file threw a `TypeError` and returned a 500.

## `fetch` is a method on the global scope

**Never store the bare global `fetch` and call it as a method of an object.** Inject `globalFetch` from `provider-clients/telegram` instead.

On workerd `fetch` is not a free function. It is `JSG_METHOD(fetch)` on `ServiceWorkerGlobalScope`, so it must be invoked with `this === globalThis`. Store it on a class instance and call `this.fetchImpl(url)`, and the receiver becomes the instance — V8 rejects it before the native callback ever runs:

```
TypeError: Illegal invocation: function called with incorrect `this` reference.
```

`undefined` is the one receiver that is _also_ valid; V8 converts it to the global proxy. So the same function value works when called freely and fails when called as a method, which is what makes the bug read as arbitrary rather than as a rule. The wrapper in `globalFetch` fixes the stored _value_ rather than the call sites, so `this.fetchImpl(...)` is safe whether the value is the default or an injected stub.

**Nothing but workerd can catch this.** `typeof fetch` is a plain function signature, so `tsc` and ESLint both see nothing. Node's `fetch` is not receiver-checked, so the same code passes under vitest — and every test in `test/providers/telegram.test.ts` injects a stub, meaning the default parameter had no coverage at all. The guard is [`test/integration/telegram.int.test.ts`](../../../test/integration/telegram.int.test.ts), which runs in workerd and is narrow on purpose: it asserts that a call leaves the isolate as a network attempt, not that Telegram behaves.

This bit the whole client, not just uploads. `download`, `resolveFilePath` and `deleteMessage` share the same call, and `deleteMessage` catches every rejection by design — so a delete reported success while leaving the message and its bytes in the group forever.
