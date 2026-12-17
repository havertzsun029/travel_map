import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { homedir } from 'node:os';
import { join } from 'node:path';

const schema = `
  CREATE TABLE IF NOT EXISTS accounts (
    id uuid PRIMARY KEY, username text UNIQUE NOT NULL, password_hash text NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    digest text PRIMARY KEY, account uuid NOT NULL REFERENCES accounts, expires_at timestamptz NOT NULL
  );
  CREATE TABLE IF NOT EXISTS documents (
    id uuid PRIMARY KEY, owner uuid NOT NULL REFERENCES accounts, shared boolean NOT NULL,
    data jsonb NOT NULL, revision integer NOT NULL DEFAULT 1, clocks jsonb NOT NULL DEFAULT '{}',
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS members (
    doc uuid REFERENCES documents, account uuid REFERENCES accounts,
    role text NOT NULL CHECK (role IN ('editor','viewer')), PRIMARY KEY(doc, account)
  );
  CREATE TABLE IF NOT EXISTS links (
    project uuid REFERENCES documents, segment uuid REFERENCES documents,
    day integer, PRIMARY KEY(project,segment)
  );
  CREATE INDEX IF NOT EXISTS owner_docs ON documents(owner);
  CREATE INDEX IF NOT EXISTS member_docs ON members(account);
`;

export async function openDatabase() {
  if (!process.env.DATABASE_URL) {
    const db = new PGlite(process.env.ROUTEMAP_DATA || join(homedir(), '.routemap-studio-pg'));
    await db.exec(schema);
    return db;
  }
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  await pool.query(schema);
  return {
    query: (sql, params) => pool.query(sql, params),
    close: () => pool.end(),
    async transaction(work) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await work(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
