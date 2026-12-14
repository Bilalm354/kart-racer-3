/**
 * Shared by the API functions (files starting with _ are not routes on
 * Vercel): one Neon client per DATABASE_URL, with the schema applied once
 * per function instance before the first query.
 */
import { neon, type NeonQueryFunction } from '@neondatabase/serverless';
import { SCHEMA_STATEMENTS } from '../src/shared/schema.js';

export interface Neon {
  sql: NeonQueryFunction<false, false>;
  /** resolves once the tables exist (idempotent "if not exists" statements) */
  ensure: () => Promise<unknown>;
}

export function connect(url: string): Neon {
  const sql = neon(url);
  let ready: Promise<unknown> | null = null;
  const ensure = () =>
    (ready ??= (async () => {
      for (const q of SCHEMA_STATEMENTS) await sql.query(q); // in order: indexes need their table
    })().catch((e) => {
      ready = null;
      throw e;
    }));
  return { sql, ensure };
}
