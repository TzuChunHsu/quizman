import postgres from 'postgres';
import { ARRAY_TYPES, arrayTypes, safeBigint } from './array-types';

export type Sql = postgres.Sql;
export type TxSql = postgres.TransactionSql;
export type AnySql = Sql | TxSql;
export { ARRAY_TYPES, postgres };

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
    // the array types are listed in array-types.ts instead of being read from the database on every connection
    fetch_types: false,
    types: {
      ...arrayTypes,
      bigint: {
        to: 20,
        from: [20],
        serialize: (x: number | bigint) => x.toString(),
        parse: safeBigint,
      },
    },
  });
}

// Runtime code only: this module is bundled into Workers. Migrations, the bundle and the security checks read files
// from the repository with Node.js APIs and live in '@ka/db/tooling' (src/tooling.ts).
