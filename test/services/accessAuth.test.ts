import { describe, expect, it, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import type { CryptoKey, JWK } from 'jose';
import { InternalServerError, UnauthorizedError } from '@rexezuge/errors';
import { ImageHostAuthService } from '@image-host/backend-services/auth';

/**
 * What a verified Access token is allowed to say.
 *
 * The tokens are really signed and the JWKS is really fetched (from a stubbed
 * `fetch`), so this runs the kit verifier `ImageHostAuthService` delegates to end
 * to end. Before the delegation, any `email` claim was accepted — including one
 * Access had marked unverified, and one that was not an address at all — and
 * the platform identity was taken at its word in the same way.
 */
const TEAM = 'https://team.example.com';
const AUD = 'aud-123';
const KID = 'test-key';

let privateKey: CryptoKey;
let publicJwk: JWK;

beforeAll(async () => {
  const pair = await generateKeyPair('RS256');
  privateKey = pair.privateKey;
  publicJwk = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: 'RS256', use: 'sig' };
});

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'debug').mockImplementation(() => {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url !== `${TEAM}/cdn-cgi/access/certs`) return new Response('not found', { status: 404 });
      return Response.json({ keys: [publicJwk] });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function tokenWith(claims: Record<string, unknown>): Promise<Request> {
  const token = await new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid: KID })
    .setIssuer(TEAM)
    .setAudience(AUD)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
  return new Request('https://app.example.com/user/me', { headers: { 'cf-access-jwt-assertion': token } });
}

describe('ImageHostAuthService.verifyAccessJwt claims', () => {
  it('accepts a verified token with a well-formed email', async () => {
    const request = await tokenWith({ email: 'Alice@Example.com', email_verified: true });
    await expect(ImageHostAuthService.verifyAccessJwt(request, TEAM, AUD)).resolves.toBe('alice@example.com');
  });

  it('accepts a token that carries no email_verified claim', async () => {
    // Access omits the claim for most identity providers; only an explicit
    // `false` is a refusal.
    const request = await tokenWith({ email: 'alice@example.com' });
    await expect(ImageHostAuthService.verifyAccessJwt(request, TEAM, AUD)).resolves.toBe('alice@example.com');
  });

  it('rejects a token whose email_verified is false', async () => {
    const request = await tokenWith({ email: 'alice@example.com', email_verified: false });
    const failure = await ImageHostAuthService.verifyAccessJwt(request, TEAM, AUD).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(UnauthorizedError);
    expect((failure as Error).message).toBe('JWT verification failed.');
  });

  it('rejects email_verified false through the request path too', async () => {
    const svc = new ImageHostAuthService({ TEAM_DOMAIN: TEAM, POLICY_AUD: AUD });
    const request = await tokenWith({ email: 'alice@example.com', email_verified: false });
    await expect(svc.getAuthenticatedUserEmail(request)).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it.each(['not-an-email', 'alice@', '@example.com', 'alice @example.com', ''])('rejects a malformed email claim %p', async (email) => {
    const request = await tokenWith({ email });
    await expect(ImageHostAuthService.verifyAccessJwt(request, TEAM, AUD)).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('rejects a token with no email claim', async () => {
    const request = await tokenWith({ sub: 'user-1' });
    await expect(ImageHostAuthService.verifyAccessJwt(request, TEAM, AUD)).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('rejects a token minted for another audience', async () => {
    const request = await tokenWith({ email: 'alice@example.com' });
    await expect(ImageHostAuthService.verifyAccessJwt(request, TEAM, 'other-aud')).rejects.toThrow(/^JWT verification failed\.$/);
  });
});

describe('ImageHostAuthService bypasses', () => {
  it('still returns the demo identity in demo mode', async () => {
    await expect(new ImageHostAuthService({ DEMO_MODE: 'true' }).getAuthenticatedUserEmail(new Request('https://x/'))).resolves.toBe(
      'demo@image-host.invalid',
    );
  });

  it('still honours DEV_AUTH_EMAIL outside production and fails closed inside it', async () => {
    await expect(
      new ImageHostAuthService({ DEV_AUTH_EMAIL: 'dev@example.com' }).getAuthenticatedUserEmail(new Request('https://x/')),
    ).resolves.toBe('dev@example.com');
    await expect(
      new ImageHostAuthService({ DEV_AUTH_EMAIL: 'dev@example.com', ENVIRONMENT: 'production' }).getAuthenticatedUserEmail(
        new Request('https://x/'),
      ),
    ).rejects.toBeInstanceOf(InternalServerError);
  });
});

describe('ImageHostAuthService platform identity claims', () => {
  const service = new ImageHostAuthService({});
  const anonymous = (): Request => new Request('https://app.example.com/user/me');
  const identity = (value: Record<string, unknown> | null) => ({ access: { getIdentity: vi.fn().mockResolvedValue(value) } });

  it('accepts a well-formed platform identity', async () => {
    await expect(service.getAuthenticatedUserEmail(anonymous(), identity({ email: 'worker@example.com' }))).resolves.toBe(
      'worker@example.com',
    );
  });

  it.each([{ email_verified: false }, { emailVerified: false }])('rejects a platform identity marked %o', async (flag) => {
    // Falls through to the JWT path, which has no token, so the caller is
    // refused rather than signed in as the unverified address.
    await expect(service.getAuthenticatedUserEmail(anonymous(), identity({ email: 'worker@example.com', ...flag }))).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it.each(['not-an-email', 'worker@', 'two words@example.com'])('rejects a malformed platform identity email %p', async (email) => {
    await expect(service.getAuthenticatedUserEmail(anonymous(), identity({ email }))).rejects.toBeInstanceOf(UnauthorizedError);
  });
});
