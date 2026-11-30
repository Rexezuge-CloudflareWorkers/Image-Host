import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accessJwksFetch, forgeAccessRequest } from '@rexezuge/testing';
import { createImageHostApp } from '@image-host/api/workers/ImageHostWorker';
import { fakeEnv } from '../helpers/fakeD1';
import { testContext } from '../helpers/worker';

/**
 * Authentication on `/user/*`, through the kit's `accessAuth` with really signed Access tokens (RS256, the JWKS served
 * through `fetch`), so the production verifier runs end to end instead of being mocked.
 */

const TEAM = 'https://team.example.com';
const AUD = 'aud-123';
const app = createImageHostApp();

function productionEnv(overrides: Record<string, unknown> = {}): Env {
  return fakeEnv({ ENVIRONMENT: 'production', DEV_AUTH_EMAIL: undefined, TEAM_DOMAIN: TEAM, POLICY_AUD: AUD, ...overrides }).env;
}

async function signedIn(email: string, extra: { emailVerified?: boolean; aud?: string } = {}): Promise<Request> {
  return forgeAccessRequest('https://img.example.com/user/me', { email, aud: extra.aud ?? AUD, teamDomain: TEAM, ...extra });
}

beforeEach(() => {
  vi.stubGlobal('fetch', accessJwksFetch(TEAM));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Cloudflare Access verification', () => {
  it('authenticates a verified token and publishes the address lower-cased', async () => {
    const response = await app.fetch(await signedIn('Alice@Example.com', { emailVerified: true }), productionEnv(), testContext());
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ email: 'alice@example.com' });
  });

  it('refuses a token whose email_verified is false', async () => {
    const response = await app.fetch(await signedIn('alice@example.com', { emailVerified: false }), productionEnv(), testContext());
    expect(response.status).toBe(401);
  });

  it('refuses a token minted for another audience', async () => {
    const response = await app.fetch(await signedIn('alice@example.com', { aud: 'someone-elses-app' }), productionEnv(), testContext());
    expect(response.status).toBe(401);
  });

  it('refuses a request with no token', async () => {
    const response = await app.fetch(new Request('https://img.example.com/user/me'), productionEnv(), testContext());
    expect(response.status).toBe(401);
  });

  it('answers the 401 in the family envelope and never cacheable', async () => {
    const response = await app.fetch(new Request('https://img.example.com/user/me'), productionEnv(), testContext());
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    await expect(response.json()).resolves.toMatchObject({ Exception: { Type: 'Unauthorized' } });
  });
});

describe('the local bypasses', () => {
  it('ignores DEV_AUTH_EMAIL in production instead of authenticating every caller as that address', async () => {
    const response = await app.fetch(
      new Request('https://img.example.com/user/me'),
      productionEnv({ DEV_AUTH_EMAIL: 'dev@example.com' }),
      testContext(),
    );
    expect(response.status).toBe(401);
  });

  it('ignores DEMO_MODE in production', async () => {
    const response = await app.fetch(new Request('https://img.example.com/user/me'), productionEnv({ DEMO_MODE: 'true' }), testContext());
    expect(response.status).toBe(401);
  });

  it.each(['staging', 'Preview', 'prodcution'])('does not treat ENVIRONMENT=%s as local', async (environment) => {
    const response = await app.fetch(
      new Request('https://img.example.com/user/me'),
      productionEnv({ ENVIRONMENT: environment, DEV_AUTH_EMAIL: 'dev@example.com' }),
      testContext(),
    );
    expect(response.status).toBe(401);
  });

  it('does not treat an unset ENVIRONMENT as local', async () => {
    const response = await app.fetch(
      new Request('https://img.example.com/user/me'),
      productionEnv({ ENVIRONMENT: undefined, DEV_AUTH_EMAIL: 'dev@example.com' }),
      testContext(),
    );
    expect(response.status).toBe(401);
  });

  it('honours DEV_AUTH_EMAIL in a local environment', async () => {
    const response = await app.fetch(
      new Request('https://img.example.com/user/me'),
      productionEnv({ ENVIRONMENT: 'development', DEV_AUTH_EMAIL: 'dev@example.com' }),
      testContext(),
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ email: 'dev@example.com' });
  });

  it('honours DEMO_MODE in a local environment with the fixed demo identity', async () => {
    const response = await app.fetch(
      new Request('https://img.example.com/user/me'),
      productionEnv({ ENVIRONMENT: 'development', DEMO_MODE: 'true' }),
      testContext(),
    );
    await expect(response.json()).resolves.toEqual({ email: 'demo@image-host.invalid' });
  });
});

describe('the OpenAPI surface', () => {
  it.each(['/docs', '/openapi.json'])('%s needs a session', async (path) => {
    const response = await app.fetch(new Request(`https://img.example.com${path}`), productionEnv(), testContext());
    expect(response.status).toBe(401);
  });

  it('serves the document to a signed-in caller, describing the contract endpoints', async () => {
    const request = await forgeAccessRequest('https://img.example.com/openapi.json', {
      email: 'alice@example.com',
      aud: AUD,
      teamDomain: TEAM,
    });
    const response = await app.fetch(request, productionEnv(), testContext());
    expect(response.status).toBe(200);
    const document = await response.json<{ paths: Record<string, unknown> }>();
    expect(Object.keys(document.paths)).toEqual(
      expect.arrayContaining(['/user/me', '/user/images', '/user/images/{id}', '/user/images/{id}/block']),
    );
  });
});
