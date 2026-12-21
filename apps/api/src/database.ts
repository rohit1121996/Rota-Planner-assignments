import { Database } from 'bun:sqlite';
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Pool, type PoolClient } from 'pg';

const pool = process.env.DATABASE_URL
  ? new Pool({ connectionString: process.env.DATABASE_URL })
  : null;
const dbPath = process.env.DATABASE_PATH || './apps/api/data/rota.sqlite';
if (!pool) mkdirSync(dirname(dbPath), { recursive: true });
const sqlite = pool ? null : new Database(dbPath, { create: true });
const context = new AsyncLocalStorage<PoolClient | 'sqlite'>();
let sqliteQueue: Promise<void> = Promise.resolve();

function postgresSql(sql: string) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

async function pgRows(sql: string, params: unknown[]) {
  const client = context.getStore();
  const result = await (client && client !== 'sqlite' ? client : pool!).query(
    postgresSql(sql),
    params,
  );
  return result.rows;
}

async function waitForSqliteTurn() {
  if (context.getStore() !== 'sqlite') await sqliteQueue;
}

export const db = {
  query(sql: string) {
    return {
      async get(...params: unknown[]) {
        if (pool) return (await pgRows(sql, params))[0] ?? null;
        await waitForSqliteTurn();
        return (
          sqlite!
            .query(sql)
            .get(
              ...(params as Parameters<ReturnType<Database['query']>['get']>),
            ) ?? null
        );
      },
      async all(...params: unknown[]) {
        if (pool) return await pgRows(sql, params);
        await waitForSqliteTurn();
        return sqlite!
          .query(sql)
          .all(...(params as Parameters<ReturnType<Database['query']>['all']>));
      },
      async run(...params: unknown[]) {
        if (pool) {
          await pgRows(sql, params);
          return;
        }
        await waitForSqliteTurn();
        sqlite!
          .query(sql)
          .run(...(params as Parameters<ReturnType<Database['query']>['run']>));
      },
    };
  },
  async exec(sql: string) {
    if (pool) {
      for (const statement of sql
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean))
        await pool.query(statement);
    } else sqlite!.exec(sql);
  },
  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    if (pool) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const value = await context.run(client, fn);
        await client.query('COMMIT');
        return value;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    }
    const previous = sqliteQueue;
    let release!: () => void;
    sqliteQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    sqlite!.exec('BEGIN IMMEDIATE');
    try {
      const value = await context.run('sqlite', fn);
      sqlite!.exec('COMMIT');
      return value;
    } catch (error) {
      sqlite!.exec('ROLLBACK');
      throw error;
    } finally {
      release();
    }
  },
};
