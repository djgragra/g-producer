// Zenon Media database, step M4b: the stored points of an item (Cut In, Cut Out, Mix) and its name. READ ONLY: one SELECT
// by the item's number, with a short timeout; nothing is ever written. The connection details and the password live in
// the app's own settings (src/server/zenon-db-store.ts), never in the shows file.
//
// What the database holds (verified on a real archive, see docs/DECISIONS.md D-087): one row per item in dbo.T_ROTATION, the key
// NUM_ROTATION is the number in the file name; CUT_IN, CUT_OUT, MIX, INTRO and MASTER_LENGTH are whole milliseconds. MIX is the
// length of the overlap before the Cut Out, so the mix point inside the file is CUT_OUT - MIX (MIX 0 = the mix point is the
// Cut Out). A row with CUT_OUT 0 has no points: the file then plays whole, as for any file without points.

import tedious from 'tedious';
import { ProducerError } from '../core/errors.ts';
import type { PointsResolution } from '../core/types.ts';

export interface ZenonDbConnection {
  server: string;
  port: number;
  /** SQL Server instance name (for example SQLEXPRESS); empty for the default instance. */
  instance: string;
  database: string;
  user: string;
  password: string;
  /** TLS for the whole connection. Old servers often have no certificate: the login is protected anyway. */
  encrypt: boolean;
}

export interface ZenonItem {
  id: number;
  /** Name and title as stored (either may be empty). */
  name: string;
  title: string;
  points: PointsResolution;
  introMs: number | null;
  masterLengthMs: number | null;
  /** The raw values, for the page to show. */
  raw: { cutInMs: number; cutOutMs: number; mixMs: number };
}

export interface ZenonDbLookup {
  /** The item with this number, or null when there is none. Throws a ProducerError when the server cannot be used. */
  find(id: string): Promise<ZenonItem | null>;
  /** Connects and runs a trivial read; resolves with how long it took, or throws a ProducerError. */
  test(): Promise<{ ms: number }>;
}

/** A way to run one SELECT: tedious for real, a fake in the tests. */
export type SqlRunner = (connection: ZenonDbConnection, sql: string, id: number | null) => Promise<Record<string, unknown>[]>;

export const ZENON_DB_TIMEOUT_MS = 8000;
const MAX_INT = 2147483647;

export const FIND_SQL =
  'SELECT TOP 1 NUM_ROTATION, NAME, TITLE, CUT_IN, CUT_OUT, MIX, INTRO, MASTER_LENGTH FROM dbo.T_ROTATION WHERE NUM_ROTATION = @id';
export const PING_SQL = 'SELECT TOP 1 NUM_ROTATION FROM dbo.T_ROTATION';

const whole = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0);
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Points of a row: none when the row has no usable Cut Out (the file then plays whole). */
export function pointsFromRow(row: { cutInMs: number; cutOutMs: number; mixMs: number }): PointsResolution {
  const { cutInMs, cutOutMs, mixMs } = row;
  if (cutOutMs <= 0 || cutOutMs <= cutInMs) return {};
  // MIX is the overlap before the Cut Out: a value that is not inside the played part means "no overlap"
  const overlap = mixMs > 0 && mixMs < cutOutMs - cutInMs ? mixMs : 0;
  return { cutInMs, cutOutMs, mixMs: cutOutMs - overlap };
}

export function itemFromRow(row: Record<string, unknown>): ZenonItem {
  const raw = { cutInMs: whole(row.CUT_IN), cutOutMs: whole(row.CUT_OUT), mixMs: whole(row.MIX) };
  const intro = whole(row.INTRO);
  const master = whole(row.MASTER_LENGTH);
  return {
    id: whole(row.NUM_ROTATION),
    name: text(row.NAME),
    title: text(row.TITLE),
    points: pointsFromRow(raw),
    introMs: intro > 0 ? intro : null,
    masterLengthMs: master > 0 ? master : null,
    raw,
  };
}

/** A problem with the server or the account, in words the owner can act on. The password never appears. */
export function describeDbError(error: unknown, connection: ZenonDbConnection): ProducerError {
  if (error instanceof ProducerError) return error;
  const e = error as { code?: unknown; number?: unknown; message?: unknown };
  const code = typeof e.code === 'string' ? e.code : '';
  const number = typeof e.number === 'number' ? e.number : 0;
  let reason: string;
  let hint: string;
  if (code === 'ELOGIN' || number === 18456 || number === 18452) {
    reason = 'login-failed';
    hint = 'The server refused the user name or the password.';
  } else if (number === 4060 || number === 911) {
    reason = 'no-database';
    hint = `The account cannot open the database "${connection.database}": check its name and that the account may read it.`;
  } else if (number === 229 || number === 230 || number === 208) {
    reason = 'no-permission';
    hint = 'The account may not read the item table: ask for read access (db_datareader) on the Zenon Media database.';
  } else if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(typeof e.message === 'string' ? e.message : '')) {
    // a computer name that this computer cannot turn into an address (a name that works from another PC, or in a share,
    // may not be known to the name service): the address in numbers always works
    reason = 'name-not-found';
    hint = `The name "${connection.server}" is not known to this computer: write the server's numeric address (for example 192.168.x.y) instead of its name.`;
  } else if (code === 'ESOCKET' || code === 'ETIMEOUT' || code === 'EINSTLOOKUP' || code === 'ECONNRESET') {
    reason = 'unreachable';
    hint = `The server ${connection.server}:${connection.port} did not answer: check the address, the port and that this computer can reach it.`;
  } else {
    reason = 'other';
    hint = 'The database could not be read.';
  }
  const detail = typeof e.message === 'string' ? e.message.split(connection.password).join('***').slice(0, 200) : '';
  return new ProducerError('SOURCE_ADAPTER_FAILED', `Zenon Media database: ${hint}`, { reason, ...(detail ? { detail } : {}) });
}

/** The real thing: one connection per question (a lookup is rare), closed at the end. */
export const tediousRunner: SqlRunner = (connection, sql, id) =>
  new Promise((resolvePromise, reject) => {
    const { Connection, Request, TYPES } = tedious;
    let done = false;
    const finish = (error: Error | null, rows: Record<string, unknown>[] = []): void => {
      if (done) return;
      done = true;
      try {
        db.close();
      } catch {
        // already closed
      }
      if (error) reject(error);
      else resolvePromise(rows);
    };
    const db = new Connection({
      server: connection.server,
      authentication: { type: 'default', options: { userName: connection.user, password: connection.password } },
      options: {
        ...(connection.instance ? { instanceName: connection.instance } : { port: connection.port }),
        database: connection.database,
        encrypt: connection.encrypt,
        trustServerCertificate: true,
        connectTimeout: ZENON_DB_TIMEOUT_MS,
        requestTimeout: ZENON_DB_TIMEOUT_MS,
        rowCollectionOnRequestCompletion: true,
        appName: 'G-Producer',
        readOnlyIntent: true,
      },
    });
    db.on('error', (error: Error) => finish(error));
    db.connect((error?: Error) => {
      if (error) return finish(error);
      const request = new Request(sql, (err, _count, rows) => {
        if (err) return finish(err);
        const out = (rows as unknown as { metadata: { colName: string }; value: unknown }[][]).map((columns) => {
          const record: Record<string, unknown> = {};
          for (const column of columns) record[column.metadata.colName] = column.value;
          return record;
        });
        finish(null, out);
      });
      if (id !== null) request.addParameter('id', TYPES.Int, id);
      db.execSql(request);
    });
  });

export function createZenonDbLookup(connection: ZenonDbConnection, runner: SqlRunner = tediousRunner): ZenonDbLookup {
  return {
    async find(id: string): Promise<ZenonItem | null> {
      if (!/^[0-9]{1,10}$/.test(id)) return null;
      const number = Number(id);
      if (number > MAX_INT) return null;
      let rows: Record<string, unknown>[];
      try {
        rows = await runner(connection, FIND_SQL, number);
      } catch (error) {
        throw describeDbError(error, connection);
      }
      const row = rows[0];
      return row ? itemFromRow(row) : null;
    },
    async test(): Promise<{ ms: number }> {
      const started = Date.now();
      try {
        await runner(connection, PING_SQL, null);
      } catch (error) {
        throw describeDbError(error, connection);
      }
      return { ms: Date.now() - started };
    },
  };
}
