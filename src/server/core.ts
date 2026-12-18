import type { QueryResultRow } from "pg";
export type DB = {
  userId: string;
  now: string;
  q: <T extends QueryResultRow = QueryResultRow>(
    sql: string,
    values?: unknown[],
  ) => Promise<T[]>;
};
export class Problem extends Error {
  constructor(
    public status: number,
    message: string,
    public code: string = "invalid",
    public extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}
export type Body = Record<string, unknown>;
export type Context = {
  userId: string;
  now: string;
  tx: <T>(work: (db: DB) => Promise<T>) => Promise<T>;
};
