// The kernel: what Kalfa would own in the "a step is one SQLite transaction" model.
// Everything durable is a row in the process's own SQLite file. There is no journal and no in-memory state here.
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Cause, Context, Effect, Exit, FiberSet, Schema, type Scope, Semaphore } from "effect";
import { Reactivity } from "effect/reactivity";
import { Migrator, SqlClient, type SqlError } from "effect/sql";

// ---- Step: the capability that only a running step has ----------------------------------------------------------

/** Present only inside a step's transaction. Every write helper asks for it, so read-only code cannot write. */
export class Step extends Context.Service<Step, { readonly number: number; readonly input: string; readonly id: string }>()(
  "kalfa/Step",
) {}

/** What a step may need: the database and the step. Nothing of the host. */
export type InStep = SqlClient.SqlClient | Step;

type Codec<A> = Schema.Codec<A, any>;
const json = <A>(schema: Codec<A>) => Schema.fromJsonString(schema);
const encodeJson = <A>(schema: Codec<A>, value: A) => Schema.encodeEffect(json(schema))(value);
const decodeJson = <A>(schema: Codec<A>, text: string) => Schema.decodeUnknownEffect(json(schema))(text);

export class StepFailed extends Schema.TaggedError<StepFailed>()("StepFailed", {
  id: Schema.String,
  input: Schema.String,
  error: Schema.String,
}) {}

export class OpenFailed extends Schema.TaggedError<OpenFailed>()("OpenFailed", {
  reason: Schema.String,
}) {}

// ---- Events ------------------------------------------------------------------------------------------------------

export interface Event<Tag extends string, A> {
  readonly tag: Tag;
  readonly schema: Codec<A>;
}

/** Says an event: one row in the outbox, in the step's transaction. */
export const say = Effect.fnUntraced(function* <Tag extends string, A>(event: Event<Tag, A>, payload: NoInfer<A>) {
  const sql = yield* SqlClient.SqlClient;
  const step = yield* Step;
  const text = yield* encodeJson(event.schema, payload);
  yield* sql`INSERT INTO kalfa_outbox (step, event, payload) VALUES (${step.number}, ${event.tag}, ${text})`;
});

// ---- Cells: typed rows of a key-value table ----------------------------------------------------------------------

export interface Cell<A> {
  readonly name: string;
  readonly schema: Codec<A>;
  readonly initial: A;
}

const cellGet = Effect.fnUntraced(function* <A>(cell: Cell<A>) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ value: string }>`SELECT value FROM kalfa_cell WHERE name = ${cell.name}`;
  const row = rows[0];
  return row === undefined ? cell.initial : yield* decodeJson(cell.schema, row.value);
});

const cellSet = Effect.fnUntraced(function* <A>(cell: Cell<A>, value: NoInfer<A>) {
  const sql = yield* SqlClient.SqlClient;
  yield* Step;
  const text = yield* encodeJson(cell.schema, value);
  yield* sql`INSERT INTO kalfa_cell (name, value) VALUES (${cell.name}, ${text})
             ON CONFLICT (name) DO UPDATE SET value = excluded.value`;
});

export const Cell = {
  /** The table every cell lives in. A library such as Undo may name it. */
  table: "kalfa_cell",
  make: <A>(name: string, schema: Codec<A>, options: { readonly initial: A }): Cell<A> => ({
    name,
    schema,
    initial: options.initial,
  }),
  get: cellGet,
  set: cellSet,
  update: Effect.fnUntraced(function* <A>(cell: Cell<A>, f: (value: A) => A) {
    const next = f(yield* cellGet(cell));
    yield* cellSet(cell, next);
    return next;
  }),
};

// ---- Program: inputs, libraries, asks ----------------------------------------------------------------------------

export interface Input<A> {
  readonly schema: Codec<A>;
  readonly handler: (payload: A) => Effect.Effect<void, unknown, InStep>;
}

export type Migrations = Record<string, Effect.Effect<void, unknown, SqlClient.SqlClient>>;

/** What a library hands to a program. Only `name` is required. */
export interface Library {
  /** Names the library's migration table. Two uses of one library share it. */
  readonly name: string;
  readonly migrations?: Migrations;
  /** Runs on every open, after all migrations, in the same transaction. For derived things such as triggers. */
  readonly opened?: Effect.Effect<void, unknown, SqlClient.SqlClient>;
  /** A fiber of the library's own, alive while the process is open. It changes state only by sending inputs. */
  readonly background?: (process: Sender) => Effect.Effect<void, unknown, never>;
}

export interface Ask<Request, Answer, R> extends Library {
  readonly request: Codec<Request>;
  readonly answer: Codec<Answer>;
  readonly run: (request: Request) => Effect.Effect<Answer, unknown, R>;
  /** In a step: writes the request. The host is called later, with no transaction open. */
  readonly ask: (request: Request) => Effect.Effect<void, SqlError.SqlError | Schema.SchemaError, InStep>;
  /** The name of the input that carries the answer back. */
  readonly answered: string;
  /** Builds that input. */
  readonly onAnswer: <Eff extends Effect.Effect<any, any, InStep>>(
    body: (answered: { readonly request: Request; readonly answer: Answer }) => Generator<Eff, void, never>,
  ) => Input<{ readonly request: Request; readonly answer: Answer }>;
}

export const Ask = {
  make: <Request, Answer, R>(
    name: string,
    options: {
      readonly request: Codec<Request>;
      readonly answer: Codec<Answer>;
      readonly run: (request: Request) => Effect.Effect<Answer, unknown, R>;
    },
  ): Ask<Request, Answer, R> => {
    const Answered = Schema.Struct({ request: options.request, answer: options.answer }) as unknown as Codec<{
      readonly request: Request;
      readonly answer: Answer;
    }>;
    return {
      name,
      ...options,
      answered: `${name}/answered`,
      ask: Effect.fnUntraced(function* (request: Request) {
        const sql = yield* SqlClient.SqlClient;
        const step = yield* Step;
        const text = yield* encodeJson(options.request, request);
        yield* sql`INSERT INTO kalfa_ask (name, request, step) VALUES (${name}, ${text}, ${step.number})`;
      }),
      onAnswer: (body) => Program.input(Answered, body),
    };
  },
};

export interface Program<Name extends string, Inputs extends Record<string, Input<any>>, R> {
  readonly name: Name;
  readonly migrations: Migrations;
  readonly uses: ReadonlyArray<Library>;
  readonly asks: ReadonlyArray<Ask<any, any, R>>;
  readonly inputs: Inputs;
}

export const Program = {
  make: <const Name extends string, Inputs extends Record<string, Input<any>>, R = never>(
    name: Name,
    options: {
      readonly migrations?: Migrations;
      readonly uses?: ReadonlyArray<Library>;
      readonly asks?: ReadonlyArray<Ask<any, any, R>>;
      readonly inputs: Inputs;
    },
  ): Program<Name, Inputs, R> => ({
    name,
    migrations: options.migrations ?? {},
    uses: options.uses ?? [],
    asks: options.asks ?? [],
    inputs: options.inputs,
  }),
  /** One input: a schema and a step body. The body may need the database and the step, never the host. */
  input: <A, Eff extends Effect.Effect<any, any, InStep>>(
    schema: Codec<A>,
    body: (payload: A) => Generator<Eff, void, never>,
  ): Input<A> => ({ schema, handler: Effect.fnUntraced(body) as Input<A>["handler"] }),
  event: <const Tag extends string, const Fields extends Schema.Struct.Fields>(
    tag: Tag,
    fields: Fields,
  ): Event<Tag, Schema.Struct<Fields>["Type"]> => ({ tag, schema: Schema.Struct(fields) as any }),
};

// ---- Process: one program on one SQLite file ---------------------------------------------------------------------

export interface Said {
  readonly event: string;
  readonly payload: unknown;
}

export interface Message<Inputs extends Record<string, Input<any>>, K extends keyof Inputs = keyof Inputs> {
  /** The same id twice is the same message: it is handled once. */
  readonly id: string;
  readonly input: K;
  readonly payload: Inputs[K] extends Input<infer A> ? A : never;
}

/** The loose face a library's background fiber and a connection see. */
export interface Sender {
  readonly sendEncoded: (message: {
    readonly id: string;
    readonly input: string;
    readonly payload: string;
  }) => Effect.Effect<ReadonlyArray<Said>, StepFailed | SqlError.SqlError>;
  /** Runs read-only code on a second, read-only connection. A write fails in SQLite itself. */
  readonly query: <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>) => Effect.Effect<A, E>;
}

export interface Process<Name extends string, Inputs extends Record<string, Input<any>>> extends Sender {
  readonly name: Name;
  readonly send: <K extends keyof Inputs & string>(
    message: Message<Inputs, K>,
  ) => Effect.Effect<ReadonlyArray<Said>, StepFailed | SqlError.SqlError | Schema.SchemaError>;
  /** Waits until the inbox is empty and no host call is running. */
  readonly settled: Effect.Effect<void, SqlError.SqlError>;
  /** The writable client. For the host side (connections, tests), never for a program. */
  readonly sql: SqlClient.SqlClient;
}

const kernelMigrations: Migrations = {
  "0001_kernel": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE kalfa_inbox (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, input TEXT NOT NULL, payload TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'pending', error TEXT)`;
    yield* sql`CREATE TABLE kalfa_outbox (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, step INTEGER NOT NULL, event TEXT NOT NULL, payload TEXT NOT NULL)`;
    yield* sql`CREATE TABLE kalfa_cell (name TEXT PRIMARY KEY, value TEXT NOT NULL)`;
    yield* sql`CREATE TABLE kalfa_ask (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, request TEXT NOT NULL, step INTEGER NOT NULL,
      state TEXT NOT NULL DEFAULT 'pending')`;
    yield* sql`CREATE TABLE kalfa_delivery (connection TEXT PRIMARY KEY, seq INTEGER NOT NULL)`;
  }),
};

const migrate = Migrator.make({});
const tableOf = (name: string) => `kalfa_migrations_${name.replace(/[^a-z0-9]/gi, "_")}`;

// Runs one migration set under its own table. Refuses a file that a newer version of the code already migrated,
// because upstream's Migrator skips that case in silence (Migrator.ts, the `currentId <= latest.value.id` test).
const migrateSet = Effect.fnUntraced(function* (name: string, migrations: Migrations) {
  const sql = yield* SqlClient.SqlClient;
  const table = tableOf(name);
  yield* migrate({ loader: Migrator.fromRecord(migrations), table });
  const known = Object.keys(migrations).map((key) => Number.parseInt(key, 10));
  const rows = yield* sql<{ latest: number | null }>`SELECT max(migration_id) AS latest FROM ${sql(table)}`;
  const latest = rows[0]?.latest ?? 0;
  if (latest > Math.max(0, ...known)) {
    return yield* new OpenFailed({ reason: `the file is at migration ${latest} of "${name}", newer than this code` });
  }
});

const open = Effect.fnUntraced(function* <Name extends string, Inputs extends Record<string, Input<any>>, R>(
  program: Program<Name, Inputs, R>,
  options: { readonly filename: string },
) {
  const sql = yield* SqliteClient.make({ filename: options.filename });
  const provideSql = Effect.provideService(SqlClient.SqlClient, sql);
  const host = yield* Effect.context<R>();

  // Libraries are known by name. One library used twice is one set of tables. Two different ones under a name is an error.
  const libraries = new Map<string, Library>();
  for (const library of [...program.uses, ...program.asks]) {
    const seen = libraries.get(library.name);
    if (seen !== undefined && seen.migrations !== library.migrations) {
      return yield* new OpenFailed({ reason: `two different libraries are both named "${library.name}"` });
    }
    if (seen === undefined) libraries.set(library.name, library);
  }
  const asks = new Map(program.asks.map((ask) => [ask.name, ask]));

  yield* sql
    .withTransaction(
      Effect.gen(function* () {
        yield* migrateSet("kernel", kernelMigrations);
        for (const library of libraries.values()) {
          if (library.migrations !== undefined) yield* migrateSet(library.name, library.migrations);
        }
        yield* migrateSet(`program_${program.name}`, program.migrations);
        for (const library of program.uses) if (library.opened !== undefined) yield* library.opened;
      }),
    )
    .pipe(
      provideSql,
      Effect.catch((error) =>
        error instanceof OpenFailed ? Effect.fail(error) : Effect.fail(new OpenFailed({ reason: String(error) })),
      ),
    );

  const reader = yield* SqliteClient.make({ filename: options.filename, readonly: true });
  const fibers = yield* FiberSet.make<void, unknown>();
  const backgrounds = yield* FiberSet.make<void, unknown>();
  const pump = yield* Semaphore.make(1);
  const asking = new Set<number>();

  const accept = (message: { readonly id: string; readonly input: string; readonly payload: string }) =>
    sql`INSERT INTO kalfa_inbox (id, input, payload) VALUES (${message.id}, ${message.input}, ${message.payload})
        ON CONFLICT (id) DO NOTHING`;

  // One step: the handled mark, the handler's writes and its events, in one transaction.
  const step = (row: { readonly seq: number; readonly id: string; readonly input: string; readonly payload: string }) =>
    Effect.gen(function* () {
      const input = program.inputs[row.input];
      const run = sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`UPDATE kalfa_inbox SET state = 'handled' WHERE seq = ${row.seq}`;
          if (input === undefined) return yield* Effect.fail(`no input named "${row.input}"`);
          yield* input.handler(yield* decodeJson(input.schema, row.payload));
        }),
      );
      const exit = yield* Effect.exit(
        run.pipe(provideSql, Effect.provideService(Step, { number: row.seq, input: row.input, id: row.id })),
      );
      // A failed step leaves nothing but this note. An interrupted one leaves the input pending.
      if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)) {
        const error = Cause.pretty(exit.cause).split("\n")[0] ?? "failed";
        yield* sql`UPDATE kalfa_inbox SET state = 'failed', error = ${error} WHERE seq = ${row.seq}`;
      } else if (Exit.isFailure(exit)) {
        return yield* Effect.failCause(exit.cause as Cause.Cause<never>);
      }
    });

  const drain: Effect.Effect<void, SqlError.SqlError> = pump
    .withPermit(
      Effect.gen(function* () {
        while (true) {
          const rows = yield* sql<{ seq: number; id: string; input: string; payload: string }>`
            SELECT seq, id, input, payload FROM kalfa_inbox WHERE state = 'pending' ORDER BY seq LIMIT 1`;
          const row = rows[0];
          if (row === undefined) return;
          yield* step(row);
        }
      }),
    )
    .pipe(Effect.andThen(Effect.suspend(() => serve)));

  // The host is called here, with no transaction open. The answer comes back as an input whose id is the request's.
  const serveOne = (row: { readonly id: number; readonly name: string; readonly request: string }) =>
    Effect.gen(function* () {
      const ask = asks.get(row.name);
      if (ask === undefined) return;
      const request = yield* decodeJson(ask.request, row.request);
      const answer = yield* ask.run(request).pipe(Effect.provideContext(host));
      const payload = yield* Schema.encodeEffect(
        json(Schema.Struct({ request: ask.request, answer: ask.answer }) as Codec<any>),
      )({ request, answer });
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* accept({ id: `ask/${row.id}`, input: ask.answered, payload });
          yield* sql`UPDATE kalfa_ask SET state = 'answered' WHERE id = ${row.id}`;
        }),
      );
      asking.delete(row.id);
      yield* drain;
    }).pipe(Effect.ensuring(Effect.sync(() => asking.delete(row.id))));

  const serve: Effect.Effect<void, SqlError.SqlError> = Effect.gen(function* () {
    const rows = yield* sql<{ id: number; name: string; request: string }>`
      SELECT id, name, request FROM kalfa_ask WHERE state = 'pending' ORDER BY id`;
    for (const row of rows) {
      if (asking.has(row.id)) continue;
      asking.add(row.id);
      yield* FiberSet.run(fibers, Effect.ignore(serveOne(row)));
    }
  });

  const sendEncoded: Sender["sendEncoded"] = Effect.fnUntraced(function* (message) {
    yield* accept(message);
    yield* drain;
    const rows = yield* sql<{ seq: number; state: string; error: string | null; input: string }>`
      SELECT seq, state, error, input FROM kalfa_inbox WHERE id = ${message.id}`;
    const row = rows[0]!;
    if (row.state === "failed") {
      return yield* new StepFailed({ id: message.id, input: row.input, error: row.error ?? "" });
    }
    const said = yield* sql<{ event: string; payload: string }>`
      SELECT event, payload FROM kalfa_outbox WHERE step = ${row.seq} ORDER BY seq`;
    return said.map((each): Said => ({ event: each.event, payload: JSON.parse(each.payload) }));
  });

  const query: Sender["query"] = (effect) => Effect.provideService(effect, SqlClient.SqlClient, reader);

  const settled: Effect.Effect<void, SqlError.SqlError> = Effect.gen(function* () {
    while (true) {
      yield* drain;
      yield* FiberSet.awaitEmpty(fibers);
      const rows = yield* sql<{ n: number }>`SELECT count(*) AS n FROM kalfa_inbox WHERE state = 'pending'`;
      if ((rows[0]?.n ?? 0) === 0) return;
    }
  });

  const process: Process<Name, Inputs> = {
    name: program.name,
    sql,
    sendEncoded,
    query,
    settled,
    send: (message) =>
      Effect.flatMap(encodeJson(program.inputs[message.input]!.schema, message.payload), (payload) =>
        sendEncoded({ id: message.id, input: message.input, payload }),
      ),
  };

  // After a restart: finish what was accepted, ask again what was not answered, start the libraries' fibers.
  yield* drain;
  for (const library of libraries.values()) {
    if (library.background !== undefined) yield* FiberSet.run(backgrounds, Effect.ignore(library.background(process)));
  }
  return process;
});

export const Process = {
  /** Opens the file, migrates it, recovers. Closing the scope is the process going away: memory is dropped. */
  open: <Name extends string, Inputs extends Record<string, Input<any>>, R>(
    program: Program<Name, Inputs, R>,
    options: { readonly filename: string },
  ): Effect.Effect<Process<Name, Inputs>, OpenFailed | SqlError.SqlError, R | Scope.Scope> =>
    open(program, options).pipe(Effect.provide(Reactivity.layer)),
};

// ---- Connections: one outbox to another inbox --------------------------------------------------------------------

export interface Connection {
  readonly name: string;
  readonly event: string;
  readonly input: string;
}

type PayloadOf<I> = I extends Input<infer A> ? A : never;

export const Connection = {
  /** `from.event -> to.input`. It compiles only if the event's payload fits the input. */
  make: <A, Inputs extends Record<string, Input<any>>, K extends keyof Inputs & string>(options: {
    readonly from: Program<string, any, any>;
    readonly event: Event<string, A>;
    readonly to: Program<string, Inputs, any>;
    readonly input: A extends PayloadOf<Inputs[K]> ? K : never;
  }): Connection => ({
    name: `${options.from.name}.${options.event.tag}->${options.to.name}.${options.input}`,
    event: options.event.tag,
    input: options.input,
  }),
  /**
   * One pass. Reads the sender's outbox past the connection's mark, writes the receiver's inbox, moves the mark.
   * The message id is `connection/sequence`, so a pass that dies half way and runs again delivers nothing twice.
   */
  deliver: Effect.fnUntraced(function* (connection: Connection, from: Process<string, any>, to: Sender) {
    const sql = from.sql;
    const rows = yield* sql<{ seq: number; payload: string }>`
      SELECT seq, payload FROM kalfa_outbox
      WHERE event = ${connection.event}
        AND seq > coalesce((SELECT seq FROM kalfa_delivery WHERE connection = ${connection.name}), 0)
      ORDER BY seq`;
    for (const row of rows) {
      // A receiver's step that fails is the receiver's to keep (its inbox says `failed`). The mark still moves.
      yield* to
        .sendEncoded({ id: `${connection.name}/${row.seq}`, input: connection.input, payload: row.payload })
        .pipe(Effect.catchTag("StepFailed", () => Effect.void));
      yield* sql`INSERT INTO kalfa_delivery (connection, seq) VALUES (${connection.name}, ${row.seq})
                 ON CONFLICT (connection) DO UPDATE SET seq = excluded.seq`;
    }
    return rows.length;
  }),
};
