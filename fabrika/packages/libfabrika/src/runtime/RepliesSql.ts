/**
 * The `Replies` layer over the runtime's own recovery SQL. One SQL transaction reads the row, sends
 * the reply machine its Msg and inserts what it remembers, within the runtime's storage capacity.
 */
import { applyCell } from "@demlik/tea";
import { Effect, Layer, Result, Schema, SchemaIssue } from "effect";
import * as Arr from "effect/Array";

import type { Accounting } from "../processes/Quotas.ts";
import type { Sql } from "../Sql.ts";
import { Model, Remember, Reply, reply as machine } from "./internal/reply.ts";
import { Replies, RepliesError } from "./Replies.ts";

const TABLE =
  "CREATE TABLE IF NOT EXISTS process_replies (name TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (name, id))";

const decode = Schema.decodeUnknownResult(Schema.fromJsonString(Reply));

const encode = Schema.encodeSync(Schema.fromJsonString(Reply));

const issues = SchemaIssue.makeFormatterStandardSchemaV1();

const bytes = (text: string) => new TextEncoder().encode(text).length;

const badRow = (detail: string) =>
  new RepliesError({ reason: "bad_row", cause: new Error(detail) });

/** The stored reply under this key as the machine's Model; a row that fails throws `bad_row`. The
 *  table must exist. */
const load = (sql: Sql, name: string, id: string): typeof Model.Type => {
  const [row] = sql.exec("SELECT value FROM process_replies WHERE name=? AND id=?", name, id);

  if (row === undefined) {
    return Model.cases.empty.make({});
  }

  const saved = decode(row.value);

  if (Result.isFailure(saved)) {
    const paths = Arr.map(
      issues(saved.failure.issue).issues,
      (i) => Arr.join(Arr.map(i.path ?? [], String), ".") || "row",
    );

    throw badRow(`a stored reply does not decode at ${Arr.join(paths, ", ")}`);
  }

  if (saved.success.name !== name || saved.success.id !== id) {
    throw badRow("a stored reply disagrees with its key");
  }

  return Model.cases.remembered.make({ reply: saved.success });
};

/** Sends the stored Model its `remember` Msg and inserts what it newly remembers. Run inside one
 *  transaction, so a failed or full write keeps nothing. */
const remember = (
  sql: Sql,
  capacity: number,
  reply: typeof Reply.Type,
  accounting?: Accounting,
  at = 0,
): typeof Reply.Type => {
  if (reply.answer.reason === "quota") {
    return reply;
  }

  const model = load(sql, reply.name, reply.id);
  const [next] = applyCell(machine, model, Remember.make({ reply }));

  // The machine never forgets: a remember always leaves a remembered Model.
  if (next._tag !== "remembered") {
    throw new RepliesError({ reason: "storage" });
  }

  if (model._tag === "empty") {
    const value = encode(next.reply);

    if (sql.size() + bytes(reply.name) + bytes(reply.id) + bytes(value) > capacity) {
      throw new RepliesError({ reason: "storage" });
    }

    accounting?.change("reply", 1, bytes(reply.name) + bytes(reply.id) + bytes(value), at, true);
    sql.exec(
      "INSERT INTO process_replies (name,id,value) VALUES (?,?,?)",
      reply.name,
      reply.id,
      value,
    );
  }

  return next.reply;
};

const stored = <A>(f: () => A) =>
  Effect.try({
    try: f,
    catch: (error) =>
      error instanceof RepliesError ? error : new RepliesError({ reason: "storage", cause: error }),
  });

/**
 * Layer that provides `Replies` over the runtime's own recovery SQL, within `capacity` bytes.
 *
 * **Details**
 *
 * `reply` reads one row. `rememberReply` runs in one transaction, so a failed or full write keeps
 * nothing; it fails with `storage` when the new row would pass `capacity`, and with `bad_row` when a
 * stored row does not decode or disagrees with its key. With `accounting`, each saved reply is
 * charged to the process's recovery room. A quota refusal is never saved as a reply.
 *
 * @category layers
 */
export const layer = (
  sql: Sql,
  limits: { readonly capacity: number; readonly accounting?: Accounting },
): Layer.Layer<Replies> =>
  Layer.sync(Replies, () => {
    let ready = false;

    // Made before any transaction: a CREATE inside one that rolls back would leave `ready` true and
    // no table. A call that fails first leaves `ready` false.
    const tables = () => {
      if (!ready) {
        sql.exec(TABLE);
        ready = true;
      }
    };

    return {
      reply: Effect.fn("replies.reply")(function* (name: string, id: string) {
        const model = yield* stored(() => {
          tables();

          return load(sql, name, id);
        });

        return model._tag === "remembered" ? model.reply : null;
      }),
      rememberReply: Effect.fn("replies.remember")(function* (reply: typeof Reply.Type) {
        return yield* Effect.clockWith((clock) =>
          stored(() => {
            tables();

            const save = () =>
              sql.transaction(() =>
                remember(
                  sql,
                  limits.capacity,
                  reply,
                  limits.accounting,
                  clock.currentTimeMillisUnsafe(),
                ),
              );

            return limits.accounting === undefined ? save() : limits.accounting.protect(save);
          }),
        );
      }),
    };
  });
