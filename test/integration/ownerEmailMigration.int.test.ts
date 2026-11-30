import { describe, expect, it } from 'vitest';
import { useDatabase, resetDatabase } from './helpers/migrations';

/**
 * `0003_lowercase_owner_email.sql` against a real D1: a row stored by the earlier verifier with a mixed-case address is
 * normalised to the lower-cased value the kit's `accessAuth` publishes, and the statement is safe to run again.
 */

const MIGRATION = __INTEGRATION_MIGRATION_FILES__.find((entry) => entry.name === '0003_lowercase_owner_email.sql');

async function insert(db: D1Database, slug: string, owner: string): Promise<void> {
  await db
    .prepare(
      'INSERT INTO images (slug, owner_email, file_id, file_name, mime_type, size_bytes, telegram_message_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .bind(slug, owner, 'file', 'a.png', 'image/png', 1, 1, '2026-01-01T00:00:00.000Z')
    .run();
}

describe('0003_lowercase_owner_email', () => {
  it('lower-cases and trims existing owners, leaves the rest alone, and is idempotent', async () => {
    const db = await useDatabase();
    await resetDatabase(db);
    await insert(db, 'AAAAAAAA00000001', 'Alice@Example.COM');
    await insert(db, 'AAAAAAAA00000002', 'bob@example.com');
    expect(MIGRATION).toBeDefined();

    await db
      .prepare(
        MIGRATION?.sql
          .split('\n')
          .filter((line) => !line.startsWith('--'))
          .join('\n') ?? '',
      )
      .run();
    await db
      .prepare(
        MIGRATION?.sql
          .split('\n')
          .filter((line) => !line.startsWith('--'))
          .join('\n') ?? '',
      )
      .run();

    const { results } = await db.prepare('SELECT owner_email FROM images ORDER BY slug').all<{ owner_email: string }>();
    expect(results.map((row) => row.owner_email)).toEqual(['alice@example.com', 'bob@example.com']);
  });
});
