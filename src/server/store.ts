import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import type { Pool } from 'pg';
import type { Board } from '../game/engine.js';
import { token, tokenHash } from './live.js';

type Admin = { id: string; username: string; password_hash: string };
type BoardRow = { id: string; name: string; data: Board };

function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, (error, key) => error ? reject(error) : resolve(key));
  });
}

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${(await derive(password, salt)).toString('hex')}`;
}

async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [salt, digest] = stored.split(':');
  if (!salt || !digest) throw new Error('Invalid stored password hash');
  const expected = Buffer.from(digest, 'hex');
  const actual = await derive(password, salt);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export class Store {
  private readonly sessions = new Map<string, { adminId: string; expires: number }>();
  private dummyHash = '';
  constructor(readonly pool: Pool) {}

  async init(): Promise<void> {
    await this.pool.query('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)');
    const applied = await this.pool.query('SELECT version FROM schema_migrations WHERE version = 1');
    if (!applied.rowCount) {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`CREATE TABLE IF NOT EXISTS admins (
          id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL
        )`);
        await client.query(`CREATE TABLE IF NOT EXISTS admin_invites (
          token_hash TEXT PRIMARY KEY, expires_at TIMESTAMPTZ NOT NULL
        )`);
        await client.query(`CREATE TABLE IF NOT EXISTS boards (
          id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES admins(id),
          name TEXT NOT NULL, data JSONB NOT NULL
        )`);
        await client.query('INSERT INTO schema_migrations (version) VALUES (1)');
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    }
    this.dummyHash = await hashPassword(token());
  }

  async bootstrap(username: string | undefined, password: string | undefined): Promise<void> {
    const result = await this.pool.query<{ count: string }>('SELECT COUNT(*) AS count FROM admins');
    if (Number(result.rows[0]?.count) > 0) return;
    if (!username || !password) throw new Error('Set BOOTSTRAP_USERNAME and BOOTSTRAP_PASSWORD to create the first administrator');
    validateCredentials(username, password);
    await this.pool.query('INSERT INTO admins (id, username, password_hash) VALUES ($1, $2, $3)',
      [randomUUID(), username.toLowerCase(), await hashPassword(password)]);
  }

  async login(username: string, password: string): Promise<string | null> {
    const result = await this.pool.query<Admin>('SELECT id, username, password_hash FROM admins WHERE username = $1', [username.toLowerCase()]);
    const admin = result.rows[0];
    const valid = await checkPassword(password, admin?.password_hash ?? this.dummyHash);
    if (!admin || !valid) return null;
    const value = token();
    this.sessions.set(tokenHash(value), { adminId: admin.id, expires: Date.now() + 12 * 60 * 60 * 1000 });
    return value;
  }

  session(value: string): string | null {
    const hash = tokenHash(value);
    const session = this.sessions.get(hash);
    if (!session) return null;
    if (session.expires <= Date.now()) {
      this.sessions.delete(hash);
      return null;
    }
    return session.adminId;
  }

  logout(value: string): void {
    this.sessions.delete(tokenHash(value));
  }

  async createInvite(): Promise<string> {
    const value = token();
    await this.pool.query('INSERT INTO admin_invites (token_hash, expires_at) VALUES ($1, $2)',
      [tokenHash(value), new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)]);
    return value;
  }

  async acceptInvite(value: string, username: string, password: string): Promise<void> {
    validateCredentials(username, password);
    const passwordHash = await hashPassword(password);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const invite = await client.query('DELETE FROM admin_invites WHERE token_hash = $1 AND expires_at > NOW() RETURNING token_hash', [tokenHash(value)]);
      if (invite.rowCount !== 1) throw new Error('Invitation is invalid or expired');
      await client.query('INSERT INTO admins (id, username, password_hash) VALUES ($1, $2, $3)',
        [randomUUID(), username.toLowerCase(), passwordHash]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async listBoards(owner: string): Promise<{ id: string; name: string }[]> {
    const result = await this.pool.query<{ id: string; name: string }>('SELECT id, name FROM boards WHERE owner_id = $1 ORDER BY name', [owner]);
    return result.rows;
  }

  async getBoard(owner: string, id: string): Promise<BoardRow | null> {
    const result = await this.pool.query<BoardRow>('SELECT id, name, data FROM boards WHERE owner_id = $1 AND id = $2', [owner, id]);
    return result.rows[0] ?? null;
  }

  async saveBoard(owner: string, id: string | null, name: string, board: Board): Promise<string | null> {
    if (id) {
      const result = await this.pool.query('UPDATE boards SET name = $1, data = $2 WHERE id = $3 AND owner_id = $4',
        [name, JSON.stringify(board), id, owner]);
      return result.rowCount === 1 ? id : null;
    }
    const newId = randomUUID();
    await this.pool.query('INSERT INTO boards (id, owner_id, name, data) VALUES ($1, $2, $3, $4)',
      [newId, owner, name, JSON.stringify(board)]);
    return newId;
  }
}

export function validateCredentials(username: string, password: string): void {
  if (!/^[A-Za-z0-9._-]{3,40}$/.test(username)) throw new Error('Username must be 3–40 letters, numbers, dots, underscores or hyphens');
  if (password.length < 12 || password.length > 1024) throw new Error('Password must be 12–1024 characters');
}
