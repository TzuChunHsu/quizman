import postgres from 'postgres';

export type Sql = postgres.Sql;
export type TxSql = postgres.TransactionSql;
export type AnySql = Sql | TxSql;
export { postgres };

export interface ConnectOptions {
  url: string;
  max?: number;
  /** Hyperdrive/pgbouncer transaction mode → no prepared statements */
  prepare?: boolean;
}

/**
 * Connection factory. In Workers the URL comes from Hyperdrive (cache disabled for transactional paths).
 * bigint columns are returned as JS numbers only when safe; otherwise an error is thrown.
 */
export function connect(opts: ConnectOptions): Sql {
  return postgres(opts.url, {
    max: opts.max ?? 5,
    prepare: opts.prepare ?? false,
    idle_timeout: 20,
    connect_timeout: 10,
    onnotice: () => {},
    types: {
      bigint: {
        to: 20,
        from: [20],
        serialize: (x: number | bigint) => x.toString(),
        parse: (x: string) => {
          const n = Number(x);
          if (!Number.isSafeInteger(n)) throw new RangeError(`bigint out of safe range: ${x}`);
          return n;
        },
      },
    },
  });
}

// Runtime code only: this module is bundled into Workers. Migrations, the bundle and the security checks read files
// from the repository with Node.js APIs and live in '@ka/db/tooling' (src/tooling.ts).
