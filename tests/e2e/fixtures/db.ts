import pg from "pg";

/** SQL-оракул для full-лейна: подключение ленивое, fast-лейн его не открывает. */
export type DbOracle = {
  rows: (sql: string, ...args: unknown[]) => Promise<Record<string, unknown>[]>;
  close: () => Promise<void>;
};

export async function connectOracle(): Promise<DbOracle> {
  const client = new pg.Client({
    host: process.env.DB_HOST ?? "db",
    port: Number(process.env.DB_PORT ?? 5432),
    database: "mis",
    user: "postgres",
    password: process.env.OWNER_PASSWORD,
  });
  await client.connect();
  return {
    rows: async (sql, ...args) => (await client.query(sql, args)).rows,
    close: () => client.end(),
  };
}
