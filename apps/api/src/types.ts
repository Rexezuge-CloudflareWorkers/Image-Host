import type { ApiApp as KitApiApp, FamilyContext, FamilyEnv } from '@rexezuge/http/hono';
import type { Hono } from 'hono';
import type { Container } from '@image-host/backend-services/composition';

/**
What this worker adds to the kit's typed context: the per-request service container, published by `scopeMiddleware`
before any data route runs. The caller's address is the kit's own `AuthenticatedUserEmailAddress`.
*/
interface ApiVariables {
  Scope: Container;
}

type ApiApp = KitApiApp<Env, ApiVariables>;
type ApiEnv = FamilyEnv<Env, ApiVariables>;
type ApiContext = FamilyContext<Env, ApiVariables>;
/**
The raw Hono instance the kit hands to `routes(app, { hono })`.
*/
type RawApiApp = Hono<ApiEnv>;

export type { ApiApp, ApiContext, ApiEnv, ApiVariables, RawApiApp };
