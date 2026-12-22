import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { homedir } from 'node:os';
import { join } from 'node:path';

const schema = `
  CREATE TABLE IF NOT EXISTS accounts (
    id uuid PRIMARY KEY, username text UNIQUE NOT NULL, password_hash text NOT NULL
  );
  ALTER TABLE accounts ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'user';
  ALTER TABLE accounts ADD COLUMN IF NOT EXISTS storage_quota_bytes bigint NOT NULL DEFAULT 2147483648;
  ALTER TABLE accounts ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
  CREATE TABLE IF NOT EXISTS app_settings (key text PRIMARY KEY, value text NOT NULL);
  INSERT INTO app_settings (key, value) VALUES ('default_storage_quota_bytes', '2147483648')
    ON CONFLICT (key) DO NOTHING;
  CREATE TABLE IF NOT EXISTS friendships (
    requester uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    addressee uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    status text NOT NULL CHECK (status IN ('pending', 'accepted')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (requester, addressee),
    CHECK (requester <> addressee)
  );
  CREATE INDEX IF NOT EXISTS friendships_addressee_idx ON friendships (addressee, status);
  CREATE INDEX IF NOT EXISTS friendships_requester_idx ON friendships (requester, status);
  CREATE TABLE IF NOT EXISTS signup_invites (
    digest text PRIMARY KEY, issuer uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    digest text PRIMARY KEY, account uuid NOT NULL REFERENCES accounts, expires_at timestamptz NOT NULL
  );
  CREATE TABLE IF NOT EXISTS documents (
    id uuid PRIMARY KEY, owner uuid NOT NULL REFERENCES accounts, shared boolean NOT NULL,
    data jsonb NOT NULL, revision integer NOT NULL DEFAULT 1, clocks jsonb NOT NULL DEFAULT '{}',
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  ALTER TABLE documents ADD COLUMN IF NOT EXISTS parent_id uuid REFERENCES documents(id) ON DELETE RESTRICT;
  ALTER TABLE documents ADD COLUMN IF NOT EXISTS anchor_node_id text;
  ALTER TABLE documents ADD COLUMN IF NOT EXISTS phase text CHECK (phase IN ('planning','traveling','completed'));
  ALTER TABLE documents ADD COLUMN IF NOT EXISTS start_date date;
  ALTER TABLE documents ADD COLUMN IF NOT EXISTS end_date date;
  CREATE INDEX IF NOT EXISTS documents_parent ON documents(parent_id);
  CREATE TABLE IF NOT EXISTS members (
    doc uuid REFERENCES documents, account uuid REFERENCES accounts,
    role text NOT NULL CHECK (role IN ('editor','viewer')), PRIMARY KEY(doc, account)
  );
  CREATE TABLE IF NOT EXISTS links (
    project uuid REFERENCES documents, segment uuid REFERENCES documents,
    day integer, PRIMARY KEY(project,segment)
  );
  CREATE TABLE IF NOT EXISTS project_references (
    project uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    source uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    ord bigserial,
    PRIMARY KEY (project, source),
    CHECK (project <> source)
  );
  CREATE INDEX IF NOT EXISTS project_references_source ON project_references(source);
  CREATE TABLE IF NOT EXISTS footprints (
    account uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    doc uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    node_ids text[] NOT NULL DEFAULT '{}'::text[],
    route_ids text[] NOT NULL DEFAULT '{}'::text[],
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (account, doc)
  );
  CREATE INDEX IF NOT EXISTS footprints_doc ON footprints(doc);
  CREATE TABLE IF NOT EXISTS project_tiles (
    doc_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    tile_key text NOT NULL,
    PRIMARY KEY (doc_id, tile_key)
  );
  CREATE INDEX IF NOT EXISTS owner_docs ON documents(owner);
  CREATE INDEX IF NOT EXISTS member_docs ON members(account);
  CREATE INDEX IF NOT EXISTS project_tiles_key ON project_tiles (tile_key);
  CREATE TABLE IF NOT EXISTS cover_assets (
    slug text PRIMARY KEY,
    title text NOT NULL,
    subtitle text NOT NULL,
    location text NOT NULL,
    coords_label text NOT NULL,
    camera jsonb NOT NULL,
    data jsonb NOT NULL,
    active boolean NOT NULL DEFAULT true,
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS cover_tiles (
    slug text NOT NULL REFERENCES cover_assets(slug) ON DELETE CASCADE,
    tile_key text NOT NULL,
    PRIMARY KEY (slug, tile_key)
  );
  CREATE INDEX IF NOT EXISTS cover_tiles_key ON cover_tiles (tile_key);
  CREATE TABLE IF NOT EXISTS wishes (
    id uuid PRIMARY KEY,
    account uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
    note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS wishes_account_idx ON wishes (account, created_at, id);
  CREATE TABLE IF NOT EXISTS invitations (
    id uuid PRIMARY KEY,
    project uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    inviter uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    invitee uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    role text NOT NULL CHECK (role IN ('editor','viewer')),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (inviter <> invitee)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS invitations_project_invitee_idx ON invitations (project, invitee);
  CREATE INDEX IF NOT EXISTS invitations_invitee_idx ON invitations (invitee, created_at);
  CREATE INDEX IF NOT EXISTS invitations_inviter_idx ON invitations (inviter, created_at);
  CREATE TABLE IF NOT EXISTS visits (
    id uuid PRIMARY KEY,
    project uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    revision integer NOT NULL DEFAULT 1,
    node_id text,
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 100),
    date date,
    start_time text,
    end_time text,
    note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 2000),
    done boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS visits_project_idx ON visits (project, date, start_time, created_at, id);
`;

export function resolveTileCacheDir() {
  if (process.env.ROUTEMAP_TILE_CACHE) return process.env.ROUTEMAP_TILE_CACHE;
  if (process.env.ROUTEMAP_DATA) return join(process.env.ROUTEMAP_DATA, 'tile-cache');
  return join(homedir(), '.routemap-studio-pg', 'tile-cache');
}

export async function openDatabase() {
  const tileCacheDir = resolveTileCacheDir();
  if (!process.env.DATABASE_URL) {
    const db = new PGlite(process.env.ROUTEMAP_DATA || join(homedir(), '.routemap-studio-pg'));
    await db.exec(schema);
    db.tileCacheDir = tileCacheDir;
    return db;
  }
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  await pool.query(schema);
  return {
    tileCacheDir,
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
