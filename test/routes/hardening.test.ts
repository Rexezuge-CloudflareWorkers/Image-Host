import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createImageHostApp, ImageHostWorker } from '@image-host/api/workers/ImageHostWorker';
import { fakeEnv } from '../helpers/fakeD1';
import { testContext, json, type ErrorEnvelope } from '../helpers/worker';
import { urlOf } from '../helpers/fetchUrl';

/**
 * The kit's guards and headers as this worker configures them: the body ceiling (1 MiB for JSON, `MAX_UPLOAD_BYTES` plus
 * multipart framing for the one upload path), the origin and content-type guards, and which responses are `no-store`.
 */

const ORIGIN = 'https://img.example.com';
const app = createImageHostApp();
const FRAMING = 64 * 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function stubTelegram() {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = urlOf(input);
    if (url.includes('/sendDocument')) {
      return Response.json({
        ok: true,
        result: {
          message_id: 900,
          date: 1,
          chat: { id: -100_999, type: 'supergroup' },
          document: { file_id: 'TELEGRAM-FILE-ID', file_unique_id: 'U', file_name: 'photo.png' },
        },
      });
    }
    if (url.includes('/getFile'))
      return Response.json({ ok: true, result: { file_id: 'TELEGRAM-FILE-ID', file_path: 'documents/photo.png' } });
    return new Response('image-bytes', { status: 200, headers: { 'Content-Length': '11' } });
  });
}

let env: Env;

/**
 * A multipart upload as bytes, not a `FormData` body: cancelling a `FormData`-backed request stream (which the guard
 * does when it rejects the body) raises an unhandled "ReadableStream is already closed" inside Node's undici, a
 * test-runtime artifact that does not occur on workerd.
 */
async function uploadRequest(bytes: number, init: RequestInit = {}): Promise<Request> {
  const form = new FormData();
  // The kit checks a PNG's leading bytes against its declared type, so the filler starts with the real signature.
  const content = new Uint8Array(bytes).fill(1);
  content.set(PNG_SIGNATURE.slice(0, bytes));
  form.append('file', new File([content], 'photo.png', { type: 'image/png' }));
  const encoded = new Response(form);
  const contentType = encoded.headers.get('content-type') ?? '';
  const body = await encoded.arrayBuffer();
  const headers = { Origin: ORIGIN, 'Content-Type': contentType, ...(init.headers as Record<string, string> | undefined) };
  return new Request(`${ORIGIN}/user/images`, { method: 'POST', body, ...init, headers });
}

beforeEach(() => {
  ({ env } = fakeEnv({ MAX_UPLOAD_BYTES: '1000' }));
  vi.stubGlobal('fetch', stubTelegram());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/**
A multipart upload of one named file, to probe the media-type rules the kit enforces on the file part.
*/
async function fileUpload(name: string, type: string, content: BlobPart): Promise<Request> {
  const form = new FormData();
  form.append('file', new File([content], name, { type }));
  const encoded = new Response(form);
  const contentType = encoded.headers.get('content-type') ?? '';
  return new Request(`${ORIGIN}/user/images`, {
    method: 'POST',
    body: await encoded.arrayBuffer(),
    headers: { Origin: ORIGIN, 'Content-Type': contentType },
  });
}

describe('upload media types', () => {
  const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';

  it('refuses an SVG upload with 415 (active content is never admitted under the image/* wildcard)', async () => {
    const response = await app.fetch(await fileUpload('logo.svg', 'image/svg+xml', SVG), env, testContext());
    expect(response.status).toBe(415);
  });

  it('refuses SVG bytes disguised as another image type with 415', async () => {
    const response = await app.fetch(await fileUpload('logo.gif', 'image/x-unlisted', SVG), env, testContext());
    expect(response.status).toBe(415);
  });

  it('refuses HTML under an image name with 415', async () => {
    const response = await app.fetch(await fileUpload('page.png', 'text/html', '<!doctype html><html></html>'), env, testContext());
    expect(response.status).toBe(415);
  });

  it('refuses a type outside the accepted families with 415', async () => {
    const response = await app.fetch(await fileUpload('a.zip', 'application/zip', 'PK'), env, testContext());
    expect(response.status).toBe(415);
  });

  it.each([
    ['clip.mp4', 'video/mp4'],
    ['song.mp3', 'audio/mpeg'],
    ['icon.ico', 'image/x-icon'],
  ])('accepts %s (%s) through its family wildcard', async (name, type) => {
    const response = await app.fetch(await fileUpload(name, type, 'bytes'), env, testContext());
    expect(response.status).toBe(201);
  });
});

describe('upload size', () => {
  it('passes an upload within the limit', async () => {
    const response = await app.fetch(await uploadRequest(500), env, testContext());
    expect(response.status).toBe(201);
  });

  it('answers 413 at the edge for a body past MAX_UPLOAD_BYTES plus the multipart framing', async () => {
    const response = await app.fetch(await uploadRequest(1000 + FRAMING + 1), env, testContext());
    expect(response.status).toBe(413);
    await expect(json<ErrorEnvelope>(response)).resolves.toMatchObject({ Exception: { Type: 'PayloadTooLarge' } });
  });

  it('answers 413 from the service for a file past the limit but inside the framing allowance', async () => {
    const response = await app.fetch(await uploadRequest(1001), env, testContext());
    expect(response.status).toBe(413);
  });

  it('caps a streamed (no Content-Length) upload too', async () => {
    const source = await uploadRequest(1000 + FRAMING + 1);
    const bytes = new Uint8Array(await source.arrayBuffer());
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    });
    const response = await app.fetch(
      new Request(`${ORIGIN}/user/images`, {
        method: 'POST',
        body: stream,
        headers: { Origin: ORIGIN, 'Content-Type': source.headers.get('content-type') ?? '' },
        duplex: 'half',
      } as RequestInit),
      env,
      testContext(),
    );
    expect(response.status).toBe(413);
  });

  it('takes the ceiling from the environment', async () => {
    const roomy = fakeEnv({ MAX_UPLOAD_BYTES: String(200_000) }).env;
    expect((await app.fetch(await uploadRequest(150_000), roomy, testContext())).status).toBe(201);
  });

  it('keeps every other path at 1 MiB, even with a large upload ceiling', async () => {
    const roomy = fakeEnv({ MAX_UPLOAD_BYTES: String(20 * 1024 * 1024) }).env;
    const response = await app.fetch(
      new Request(`${ORIGIN}/user/images/1/block`, {
        method: 'PUT',
        headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ blocked: true, padding: 'x'.repeat(1_048_576) }),
      }),
      roomy,
      testContext(),
    );
    expect(response.status).toBe(413);
  });
});

describe('content type', () => {
  it('rejects a multipart body on a JSON path', async () => {
    const form = new FormData();
    form.append('blocked', 'true');
    const response = await app.fetch(
      new Request(`${ORIGIN}/user/images/1/block`, { method: 'PUT', body: form, headers: { Origin: ORIGIN } }),
      env,
      testContext(),
    );
    expect(response.status).toBe(415);
  });

  it('rejects a non-JSON body on a JSON path', async () => {
    const response = await app.fetch(
      new Request(`${ORIGIN}/user/images/1/block`, {
        method: 'PUT',
        body: 'blocked=true',
        headers: { Origin: ORIGIN, 'Content-Type': 'text/plain' },
      }),
      env,
      testContext(),
    );
    expect(response.status).toBe(415);
  });

  it('answers 415 to a non-multipart body on the upload path, with no content-type exclude', async () => {
    const response = await app.fetch(
      await uploadRequest(10, { body: 'not multipart', headers: { Origin: ORIGIN, 'Content-Type': 'text/plain' } }),
      env,
      testContext(),
    );
    expect(response.status).toBe(415);
  });

  it('admits multipart on the upload path only: a JSON body there and multipart on a sibling are both 415', async () => {
    const json = await app.fetch(
      new Request(`${ORIGIN}/user/images`, {
        method: 'POST',
        body: '{}',
        headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      }),
      env,
      testContext(),
    );
    expect(json.status).toBe(415);
    const form = new FormData();
    form.append('file', new File(['x'], 'a.png', { type: 'image/png' }));
    const sibling = await app.fetch(
      new Request(`${ORIGIN}/user/images/1/block`, { method: 'PUT', body: form, headers: { Origin: ORIGIN } }),
      env,
      testContext(),
    );
    expect(sibling.status).toBe(415);
  });

  it('accepts a body-less DELETE', async () => {
    const response = await app.fetch(
      new Request(`${ORIGIN}/user/images/999`, { method: 'DELETE', headers: { Origin: ORIGIN } }),
      env,
      testContext(),
    );
    expect(response.status).toBe(404);
  });
});

describe('origin guard', () => {
  it.each([
    [
      'upload',
      async () => {
        const request = await uploadRequest(10);
        const headers = new Headers(request.headers);
        headers.delete('origin');
        return new Request(request, { headers });
      },
    ],
    [
      'block',
      () =>
        new Request(`${ORIGIN}/user/images/1/block`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: '{"blocked":true}',
        }),
    ],
    ['delete', () => new Request(`${ORIGIN}/user/images/1`, { method: 'DELETE' })],
  ])('rejects a /user %s mutation with neither Origin nor Referer', async (_name, build) => {
    const response = await app.fetch(await build(), env, testContext());
    expect(response.status).toBe(403);
  });

  it('rejects a foreign Origin', async () => {
    const response = await app.fetch(await uploadRequest(10, { headers: { Origin: 'https://evil.example' } }), env, testContext());
    expect(response.status).toBe(403);
  });

  it('accepts a same-origin Referer in place of Origin', async () => {
    const response = await app.fetch(await uploadRequest(10, { headers: { Referer: `${ORIGIN}/user/` } }), env, testContext());
    expect(response.status).toBe(201);
  });

  it('does not require an Origin on a read', async () => {
    const response = await app.fetch(new Request(`${ORIGIN}/user/me`), env, testContext());
    expect(response.status).toBe(200);
  });
});

describe('caching', () => {
  it('keeps the share link cacheable and marks the private surface no-store', async () => {
    const uploaded = await json<{ image: { slug: string } }>(await app.fetch(await uploadRequest(10), env, testContext()));
    const shared = await app.fetch(new Request(`${ORIGIN}/i/${uploaded.image.slug}`), env, testContext());
    expect(shared.status).toBe(200);
    expect(shared.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    expect(shared.headers.get('ETag')).toBe(`"${uploaded.image.slug}"`);

    for (const path of ['/user/me', '/user/images']) {
      const response = await app.fetch(new Request(`${ORIGIN}${path}`), env, testContext());
      expect(response.headers.get('Cache-Control')).toBe('no-store');
    }
  });

  it('does not mark the public shell, health check or a share-link 404 no-store', async () => {
    for (const path of ['/', '/health', '/i/AbCdEfGh12345678']) {
      const response = await app.fetch(new Request(`${ORIGIN}${path}`), env, testContext());
      expect(response.headers.get('Cache-Control')).not.toBe('no-store');
    }
  });

  it('marks the upload response and an error on the private surface no-store', async () => {
    expect((await app.fetch(await uploadRequest(10), env, testContext())).headers.get('Cache-Control')).toBe('no-store');
    expect((await app.fetch(await uploadRequest(1000 + FRAMING + 1), env, testContext())).headers.get('Cache-Control')).toBe('no-store');
  });
});

describe('security headers', () => {
  it('serves the shell under a strict script policy with no inline allowance', async () => {
    const response = await app.fetch(new Request(`${ORIGIN}/`), env, testContext());
    const policy = response.headers.get('Content-Security-Policy') ?? '';
    expect(policy).toContain("script-src 'self'");
    expect(policy).not.toContain("script-src 'self' 'unsafe-inline'");
    expect(policy).toContain("frame-ancestors 'none'");
  });
});

describe('cross-origin embedding of share links', () => {
  it('lets another site embed an image but keeps every other response same-origin', async () => {
    const worker = new ImageHostWorker();
    const uploaded = await json<{ image: { slug: string } }>(await worker.fetch(await uploadRequest(10), env, testContext()));

    const shared = await worker.fetch(new Request(`${ORIGIN}/i/${uploaded.image.slug}`), env, testContext());
    expect(shared.status).toBe(200);
    expect(shared.headers.get('Cross-Origin-Resource-Policy')).toBe('cross-origin');

    const me = await worker.fetch(new Request(`${ORIGIN}/user/me`), env, testContext());
    expect(me.headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
    const missing = await worker.fetch(new Request(`${ORIGIN}/i/AbCdEfGh12345678`), env, testContext());
    expect(missing.headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
    const blockedShare = await worker.fetch(new Request(`${ORIGIN}/i/${uploaded.image.slug}`, { method: 'POST' }), env, testContext());
    expect(blockedShare.headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
    const asset = await worker.fetch(new Request(`${ORIGIN}/`), env, testContext());
    expect(asset.headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
  });

  it('does not relax a share link nested under another path or an upload response', async () => {
    const worker = new ImageHostWorker();
    const upload = await worker.fetch(await uploadRequest(10), env, testContext());
    expect(upload.status).toBe(201);
    expect(upload.headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
    const nested = await worker.fetch(new Request(`${ORIGIN}/i/a/b`), env, testContext());
    expect(nested.headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
  });
});
