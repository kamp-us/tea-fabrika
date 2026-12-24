import type { Sender } from "@kalfa/identity";
import { type Entry, EntryId, type Ledger, type NewEntry } from "@kalfa/ledger";
import { Process, Program, State } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import {
  type Array,
  Context,
  Deferred,
  Duration,
  Effect,
  Equal,
  Option,
  Result,
  Schema,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import type { Edge } from "./ConnectionWords.ts";
import { Script } from "./index.ts";
import { version } from "./Pack.test-support.ts";
import { roomName } from "./Pause.ts";
import { lab, type More, Watch, watch } from "./PromptBinding.test-support.ts";
import { approve, save } from "./Restart.ts";
import { comes, published, saves, stream } from "./ScriptOrder.test-support.ts";
import { read, reasked } from "./Send.test-support.ts";
import { keyOf, ScriptHost } from "./Send.ts";

type Draw = Parameters<typeof lab>[0];
export type Chain = Array.NonEmptyReadonlyArray<Sender>;
export type To = typeof ProcessLedger.Addressed.fields.to.Type;

/**
 * A script's line that says it is alone once a role of it said this last word. No script may say a role's own word as its own, since only a
 * job knows that program. So a step stands between. `ended` is the same for every program and needs none.
 */
export const aloneAfter = (role: string, word: string) =>
  word === "ended"
    ? `\n@${role}: ended -> alone`
    : `\nrelay as r\n@${role}: ${word} -> @r.pass\n@r: passed -> alone`;
/** The decided script, as its answer has it: https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7864097813 */
export const sync = `from ./tickets use pending_updates, sync_log, check_answer
use @provider

pending_updates as updates
sync_log as log
check_answer as answers

@updates: pending -> @provider.apply
@provider: synced -> @log.confirm
@provider: failed -> @log.record_failure
@provider: answer -> @answers.check`;
/** The same, with a line for the last word its provider says, if one is named. */
export const ending = (word?: string) =>
  word === undefined ? sync : "from ./tickets use relay\n" + sync + aloneAfter("provider", word);
/** Its lines as a law reads them: what says a word, the word, and who is told what. */
type Line = readonly [from: string, event: string, to: string, input: string];
const lines: readonly Line[] = [
  ["updates", "pending", "provider", "apply"],
  ["provider", "synced", "log", "confirm"],
  ["provider", "failed", "log", "record_failure"],
  ["provider", "answer", "answers", "check"],
];
/** What a provider answers to an update. */
export const answerTo = (update: number) => (["synced", "failed", "answer"] as const)[update % 3]!;

const word = Schema.Struct({ update: Schema.Int });
const input = word.annotate({ actions: [] });
const final = word.annotate({ final: true });
const blank = { args: {}, outputs: {}, startup: { actions: [] }, needs: [] };

const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);
/** How long the timer of a `ticker` runs: longer than a law takes to change who may do what. */
export const timer = Duration.toMillis(recheck) * 96;

/** Test programs with the decided inputs and events, and what each was told, in order. */
export const programs = () => {
  const heard: { readonly id: string; readonly input: string; readonly update: number }[] = [];
  /** Providers that end their life at the next `crash`, once each. */
  const crashing = { on: false };
  /** A provider that takes an update while this is set says so here, and gets no further. */
  const holding: { at?: Deferred.Deferred<void> } = {};
  /** A provider that is told to quit while this is set says so here, and says its last word when it may go on. */
  const quitting: { last?: { at: Deferred.Deferred<void>; go: Deferred.Deferred<void> } } = {};
  const hear = Effect.fnUntraced(function* (input: string, update: number) {
    heard.push({ id: (yield* ProcessLedger.Recipient)!, input, update });
  });
  const providerOf = (name: string) =>
    Program.make(name, {
      ...blank,
      inputs: {
        apply: input,
        synced: input,
        failed: input,
        answer: input,
        quit: input,
        crash: input,
      },
      events: { synced: word, failed: word, answer: word, closed: final },
    });
  const crashes = () =>
    Effect.suspend(() => {
      if (!crashing.on) return Effect.void;
      crashing.on = false;
      return Effect.die(new Error("the provider broke"));
    });
  const implement = (provider: ReturnType<typeof providerOf>) =>
    Program.implement(provider, {
      inputs: {
        apply: (data) =>
          Effect.gen(function* () {
            if (holding.at) {
              yield* Deferred.succeed(holding.at, undefined);
              return yield* Effect.never;
            }
            yield* hear("apply", data.update);
            return yield* Program.emit(provider, answerTo(data.update), data);
          }),
        synced: (data) => Program.emit(provider, "synced", data),
        failed: (data) => Program.emit(provider, "failed", data),
        answer: (data) => Program.emit(provider, "answer", data),
        quit: (data) =>
          Effect.gen(function* () {
            const { last } = quitting;
            if (last) {
              yield* Deferred.succeed(last.at, undefined);
              yield* Deferred.await(last.go);
            }
            return yield* Program.emit(provider, "closed", data);
          }),
        crash: crashes,
      },
    });
  const [provider, owned] = [providerOf("provider"), providerOf("own_provider")];
  const [provides, ownedProvides] = [implement(provider), implement(owned)];
  const quiet = Object.fromEntries(
    Object.keys(provider.inputs).map((name) => [name, () => Effect.void]),
  );
  /** A later build of the provider, whose `synced` has one field more. */
  const noted = Program.make("provider", {
    ...provider,
    events: {
      ...provider.events,
      synced: Schema.Struct({ update: Schema.Int, note: Schema.String }),
    },
  });
  const notes = Program.implement(noted, {
    inputs: {
      ...quiet,
      synced: ({ update }: typeof word.Type) =>
        Program.emit(noted, "synced", { update, note: "note " + update }),
      failed: (data: typeof word.Type) => Program.emit(noted, "failed", data),
      quit: (data: typeof word.Type) => Program.emit(noted, "closed", data),
      crash: crashes,
    },
  } as never);
  /** Whether a script's own service was there, and the one it declared itself, each time the provider below showed something. */
  const shown: { readonly script: boolean; readonly own: boolean }[] = [];
  /** While this is on, what it shows never ends. */
  const stuck = { on: false };
  /** A provider that shows something. A script that reads what it says runs none of that. */
  const showing = Program.make("showing", {
    ...provider,
    outputs: { n: Schema.Int },
    needs: [{ service: Watch, contract: watch }],
  });
  const shows = Program.implement(showing, {
    inputs: {
      ...quiet,
      synced: (data: typeof word.Type) => Program.emit(showing, "synced", data),
    },
    outputs: () =>
      Effect.gen(function* () {
        const script = Option.isSome(yield* Effect.serviceOption(ScriptHost));
        shown.push({ script, own: Option.isSome(yield* Effect.serviceOption(Watch)) });
        if (stuck.on) return yield* Effect.never;
        return { n: 1 };
      }),
  } as never);
  /** Other providers: one never says `synced`, and one takes no `apply`. */
  const lacking = (name: string, input: string, event: string) => {
    const without = (all: object, key: string) =>
      Object.fromEntries(Object.entries(all).filter(([name]) => name !== key));
    const declaration = Program.make(name, {
      ...provider,
      inputs: without(provider.inputs, input) as typeof provider.inputs,
      events: without(provider.events, event) as typeof provider.events,
    });
    const inputs = Object.fromEntries(
      Object.keys(declaration.inputs).map((input) => [input, () => Effect.void]),
    );
    return { declaration, implementation: Program.implement(declaration, { inputs } as never) };
  };
  /** Which update each run of the wait words below was about. */
  const asked: number[] = [];
  const Due = State.make("due", { schema: Schema.NullOr(Schema.Int), defaultValue: () => null });
  /** A program that says `synced` when its timer fires, and says while it waits which update that is for. */
  const ticker = Program.make("ticker", {
    ...blank,
    inputs: { later: input, synced: input },
    events: { synced: word },
    outputs: {
      due: Program.sayWait(Schema.NullOr(Schema.Int), (update) => {
        if (update === null) return [];
        asked.push(update);
        return ["update " + update];
      }),
    },
  });
  const ticks = Program.implement(ticker, {
    inputs: {
      later: ({ update }) =>
        Effect.andThen(Due.set(update), Effect.asVoid(Process.startTimer(timer))),
      synced: (data) => Program.emit(ticker, "synced", data),
    },
    timeout: () =>
      Effect.gen(function* () {
        const update = yield* Due;
        yield* Due.set(null);
        yield* Program.emit(ticker, "synced", { update: update! });
      }),
    outputs: () => Effect.map(Due, (due) => ({ due })),
  });
  const ticking = { declaration: ticker, implementation: ticks };
  /** A step that says one word for each word it is told. */
  const says = <const E extends string>(name: string, inputs: string, event: E) => {
    const declaration = Program.make(name, {
      ...blank,
      inputs: { [inputs]: input },
      events: { [event]: word },
    });
    const implementation = Program.implement(declaration, {
      inputs: { [inputs]: (data: typeof word.Type) => Program.emit(declaration, event, data) },
    } as never);
    return { declaration, implementation };
  };
  /** A step that only listens. */
  const hears = (name: string, inputs: readonly string[]) => {
    const declaration = Program.make(name, {
      ...blank,
      inputs: Object.fromEntries(inputs.map((name) => [name, input])),
      events: {},
    });
    const implementation = Program.implement(declaration, {
      inputs: Object.fromEntries(
        inputs.map((name) => [name, ({ update }: typeof word.Type) => hear(name, update)]),
      ),
    } as never);
    return { declaration, implementation };
  };
  /** A step that also hears a note, if there is one. */
  const noteLog = Program.make("note_log", {
    ...blank,
    inputs: {
      confirm: Schema.Struct({
        update: Schema.Int,
        note: Schema.optionalKey(Schema.String),
      }).annotate({ actions: [] }),
    },
    events: {},
  });
  /** A step that takes an age, as one that asks for a default does. */
  const agedStep = Program.make("aged", {
    ...blank,
    args: { age: Schema.Duration },
    inputs: { pass: input },
    events: { passed: word },
  });
  const aged = {
    declaration: agedStep,
    implementation: Program.implement(agedStep, {
      inputs: { pass: (data) => Program.emit(agedStep, "passed", data) },
    }),
  };
  const noting = {
    declaration: noteLog,
    implementation: Program.implement(noteLog, {
      inputs: { confirm: ({ update }: typeof word.Type) => hear("confirm", update) },
    } as never),
  };
  /** The steps of the decided script, by their names. */
  const steps = {
    pending_updates: says("pending_updates", "look", "pending"),
    sync_log: hears("sync_log", ["confirm", "record_failure"]),
    check_answer: hears("check_answer", ["check"]),
  };
  return {
    heard,
    crashing,
    holding,
    quitting,
    provider,
    provides,
    owned,
    ownedProvides,
    says,
    steps,
    noting,
    aged,
    ticking,
    asked,
    noted: { declaration: noted, implementation: notes },
    showing: { declaration: showing, implementation: shows },
    shown,
    stuck,
    mute: lacking("mute", "synced", "synced"),
    deaf: lacking("deaf", "apply", ""),
  };
};

/**
 * A place where a law stops the host: at a saved step of a process, at a send, at a script's own record (`inside>` for one that runs in
 * another), or after a room has read what it needs to answer a typed line.
 */
export type Point = {
  readonly at: "step" | "send" | "record" | "survey" | "right";
  readonly side: "before" | "after";
  readonly of: string;
};

const real = Effect.promise(() => new Promise<void>((done) => setTimeout(done, 2)));
/** One look of every watch, with the work it starts. */
export const round = Effect.andThen(
  TestClock.adjust(recheck),
  Effect.andThen(Effect.repeat(Effect.yieldNow, { times: 200 }), real),
);
/** How many rows each stream holds. */
export const sizes = Effect.fnUntraced(function* (ledger: Ledger["Service"]) {
  const all: Record<string, number> = {};
  for (const name of yield* Stream.runCollect(ledger.streams("")))
    all[name] = (yield* read(ledger, name)).length;
  return all;
});

/** The same row with the project's stamp in place of every person's. */
const byProject = (body: Schema.Json, project: string): Schema.Json =>
  JSON.parse(JSON.stringify(body), (key, value) =>
    key === "identity" && value?._tag === "stamped"
      ? { _tag: "project", project, program: "root" }
      : value,
  );

/** The same row, with a field that no kalfa knows in every state of a script that it holds. */
const garble = (body: Schema.Json): Schema.Json =>
  JSON.parse(JSON.stringify(body), (key, value) =>
    key === "script" && value?.progress ? { ...value, garbled: true } : value,
  );

/** Whether a look of the watcher runs, and not a turn of the script. */
const Looking = Context.Reference<boolean>("BorrowedLines/Looking", { defaultValue: () => false });
/** What a process was sent by one sender, from its inbox, in saved order. */
const Mail = Schema.Struct({
  to: ProcessLedger.Addressed.fields.to,
  send: ProcessLedger.Addressed.fields.send,
  message: Schema.Struct({ _tag: Schema.String, data: Schema.Struct({ update: Schema.Int }) }),
});
/** Each message one sender got into the inbox of this very process, and not of another that had its name. */
export const mail = (
  ledger: Ledger["Service"],
  to: Pick<To, "name" | "id">,
  issuer: Pick<To, "id">,
) =>
  Effect.map(read(ledger, InboxLedger.streamOf(to.name)), (rows) =>
    rows.flatMap(({ body, position }) => {
      const one = Option.getOrUndefined(Schema.decodeUnknownOption(Mail)(body));
      return one?.send.issuer === issuer.id && one.to.id === to.id
        ? [{ position, input: one.message._tag, update: one.message.data.update }]
        : [];
    }),
  );
export const words = (all: readonly { readonly input: string; readonly update: number }[]) =>
  all.map(({ input, update }) => [input, update] as const);
const Spoken = Schema.Struct({ name: Schema.String, data: Schema.Struct({ update: Schema.Int }) });
const Placed = Schema.Struct({
  progress: Schema.Array(Schema.Struct({ source: Schema.String, position: Schema.Int })),
});
const Chosen = Schema.Struct({
  choice: Schema.Struct({ passed: Schema.optionalKey(Schema.String) }),
});
const eventsOf = (row: Entry) =>
  Schema.decodeUnknownSync(
    Schema.Struct({
      record: Schema.Struct({
        msg: Schema.Struct({ value: Schema.Struct({ events: Schema.Array(Schema.Json) }) }),
      }),
    }),
  )(row.body).record.msg.value.events.flatMap((event) =>
    Option.toArray(
      Schema.decodeUnknownOption(Schema.Union([Spoken, Schema.Struct({ event: Spoken })]))(event),
    ).map((one) => ("event" in one ? one.event : one)),
  );

/**
 * A room where people start scripts at a prompt and hand them running processes. Every script here has steps of the decided names. `scripts`
 * adds others beside the decided one.
 */
export const world = Effect.fnUntraced(function* (
  draw: Draw,
  scripts: Readonly<Record<string, string>> = {},
  /** How long a provider is away after each crash. */
  waits: readonly number[] = [],
  switches = false,
) {
  const made = programs();
  let stop:
    | (Point & { readonly reached: Deferred.Deferred<void>; readonly go: Deferred.Deferred<void> })
    | undefined;
  const cut = new Error("the host stopped");
  /** Every place a law can stop at passes here. A host stopped there goes on only when the law says so. */
  const pass = (at: Point["at"], side: Point["side"], of: string) =>
    Effect.suspend(() => {
      if (!stop || stop.at !== at || stop.side !== side || !of.startsWith(stop.of))
        return Effect.void;
      return Effect.andThen(Deferred.succeed(stop.reached, undefined), Deferred.await(stop.go));
    });
  const around = <A, E, R>(at: "step" | "send", of: string, work: Effect.Effect<A, E, R>) =>
    pass(at, "before", of).pipe(
      Effect.andThen(work),
      Effect.tap(() => pass(at, "after", of)),
    );
  const first = { declaration: made.provider, implementation: made.provides };
  const service = (
    at: number,
    pair: { readonly declaration: Program.Declaration; readonly implementation: unknown } = first,
  ) => ({
    declaration: pair.declaration,
    program: Program.supervise(Result.getOrThrow(Program.bind(pair as never)), {
      restart: ProcessLedger.restartAfter(waits),
    }),
    version: version(at),
  });
  /** The words with these numbers are saved as the project's own, as what a service does by itself after the project started it. */
  const unsigned = new Set<number>();
  /** Updates whose timer names nobody who asked for it, as an older build saved it. */
  const nameless = new Set<number>();
  /** The jobs whose saved record this host cannot read. */
  const garbled = new Set<string>();
  /** What each answer to a typed line read. */
  const surveyed: string[][] = [];
  /** While this is set, no room saves anything more, so none takes a word. */
  let asleep: Deferred.Deferred<void> | undefined;
  /** While this is set, the host does not get to close the process of that name. */
  let closing: { readonly name: string; readonly opened: Deferred.Deferred<void> } | undefined;
  const more: More = {
    scripts: { sync_tickets: sync, ...scripts },
    steps: {
      ...Object.fromEntries(
        Object.entries(made.steps).map(([name, step]) => ["tickets/" + name, step]),
      ),
      // A provider that a script starts itself.
      "tickets/own_provider": { declaration: made.owned, implementation: made.ownedProvides },
      "tickets/relay": made.says("relay", "pass", "passed"),
      "tickets/note_log": made.noting,
      "tickets/aged": made.aged,
      "tickets/ticker": made.ticking,
    },
    services: {
      provider: service(20),
      later: service(21),
      noted: service(22, made.noted),
      showing: service(23, made.showing),
      mute: service(26, made.mute),
      deaf: service(24, made.deaf),
      ticker: service(27, made.ticking),
      hearing: service(25, made.says("hearing", "pass", "heard")),
    },
    scriptHost: (host) => ({
      ...host,
      ledger: {
        ...host.ledger,
        transaction: (step) =>
          Effect.suspend(() => {
            let of: string | undefined;
            return host.ledger
              .transaction((tx) => {
                of = undefined;
                return step({
                  ...tx,
                  append: (name, key, entry, ...rest) => {
                    if (name === "os/borrowed-lines") {
                      const { within } = entry.body as { readonly within?: string };
                      of = (within === undefined ? "" : "inside>") + key;
                      // Nothing of a write that a stop cuts short is saved.
                      if (stop?.at === "record" && stop.side === "before" && of.startsWith(stop.of))
                        throw cut;
                    }
                    return tx.append(name, key, entry, ...rest);
                  },
                });
              })
              .pipe(
                Effect.catchDefect((defect) =>
                  defect === cut
                    ? Effect.andThen(pass("record", "before", of!), Effect.die(cut))
                    : Effect.die(defect),
                ),
                Effect.tap(() => (of === undefined ? Effect.void : pass("record", "after", of))),
              );
          }),
      },
      // `of` is the room. A turn that stops here has just read whether somebody may use it. A look asks the same, and passes.
      verify: (metadata, room, job) =>
        Effect.tap(host.verify(metadata, room, job), () =>
          Effect.flatMap(Looking, (looking) =>
            looking ? Effect.void : pass("right", "after", room),
          ),
        ),
      watch: (to, activation, wait) =>
        host.watch(
          to,
          activation,
          wait && { ...wait, look: Effect.provideService(wait.look, Looking, true) },
        ),
      dispatch: (issuer, action, ...rest) =>
        around("send", issuer + ">" + action.to.id, host.dispatch(issuer, action, ...rest)),
    }),
    registry: (runner) => ({
      ...runner,
      transaction: (step) =>
        Effect.suspend(() => {
          let line = false;
          let names: string[] = [];
          return runner
            .transaction((tx) => {
              [line, names] = [false, []];
              return step({
                ...tx,
                read: (name, ...rest) => {
                  names.push(name);
                  const page = tx.read(name, ...rest);
                  if (
                    ![...garbled].some(
                      (id) => name.startsWith("journal/") && name.endsWith("#" + id),
                    )
                  )
                    return page;
                  const entries = page.entries.map((row) => ({ ...row, body: garble(row.body) }));
                  return { ...page, entries };
                },
                get: (name, key) => {
                  names.push(name);
                  line ||= name.startsWith("os/connections/");
                  return tx.get(name, key);
                },
              });
            })
            .pipe(
              Effect.tap(() => {
                if (!line) return Effect.void;
                surveyed.push(names);
                return pass("survey", "after", "");
              }),
            );
        }),
      append: (name: string, key: EntryId, entry: NewEntry, options) =>
        Effect.suspend(() => {
          const shut =
            closing && name === "processes/" + closing.name && entry.type === "closing"
              ? Deferred.await(closing.opened)
              : Effect.void;
          return Effect.andThen(shut, runner.append(name, key, entry, options));
        }),
    }),
    remote: (runner) => ({
      ...runner,
      append: (name: string, key: EntryId, entry: NewEntry, options) => {
        if (asleep && name.startsWith("journal/rooms/"))
          return Effect.andThen(Deferred.await(asleep), Effect.interrupt);
        const about = JSON.stringify(entry.body);
        const nobody =
          name.startsWith("journal/") &&
          [...unsigned].some((n) =>
            [`"update":${n}`, `"due":${n}`].some((part) => about.includes(part)),
          );
        const old = [...nameless].some((n) => about.includes(`"due":${n}`));
        const named = old
          ? reasked({ body: entry.body } as Entry, () => "nobody").body
          : entry.body;
        const body = nobody ? byProject(named, f.project) : named;
        const saved = runner.append(name, key, { ...entry, body }, options);
        return name.startsWith("journal/") && JSON.stringify(entry.body).includes('"step_ok"')
          ? around("step", name.slice(name.indexOf("#") + 1), saved)
          : saved;
      },
    }),
  };
  const f = yield* lab(draw, undefined, { more, switches });
  // It runs before the host closes, so a law that fails does not hold its own host.
  yield* Effect.addFinalizer(() =>
    closing ? Deferred.succeed(closing.opened, undefined) : Effect.void,
  );
  const { ledger } = f;
  const owner: Chain = [f.second];
  const guest: Chain = [f.guest];
  let count = 0;
  let jobs = 0;
  /** Send one input as somebody. The door must take it, unless the law says otherwise. */
  const tell = Effect.fnUntraced(function* (
    to: To,
    name: string,
    update = 0,
    by: Chain = guest,
    key = "tell" + count++,
  ) {
    return yield* (yield* f.as(by)).send(to, key, name, { update });
  });
  const holder = (name: string) =>
    ledger.transaction(
      (tx) => Result.getOrThrow(ProcessLedger.registration(tx, Process.Name.make(name))).holder,
    );
  const child = Effect.fnUntraced(function* (owner: string, slot: number, room = "public") {
    const name = Script.childName(Process.Id.make(owner), slot);
    const { id } = yield* comes(
      "the step " + name,
      Effect.map(holder(name), Option.fromUndefinedOr),
      round,
    );
    return { name, id, room, computer: f.computer };
  });
  /** Type one start line, and say what the prompt answered. */
  const type = Effect.fnUntraced(function* (
    line: string,
    actors: Readonly<Record<string, Effect.Success<ReturnType<typeof f.serve>>>>,
    { by = guest, path = "/public" }: { readonly by?: Chain; readonly path?: string } = {},
  ) {
    const prompt = yield* (yield* f.as(by)).prompt(actors, path);
    if (line.startsWith("own_provider"))
      yield* prompt.line("from /packs/sample/tickets use own_provider");
    const reply = yield* prompt.line(line);
    // A line between two steps starts no job, and neither does taking one out.
    if (reply._tag === "accepted" && !/^(?:@|disconnect )/u.test(line)) jobs++;
    return reply;
  });
  /** The process the room started for the last accepted line. */
  const last = Effect.suspend(() => f.job(jobs));
  /** Type one start line that the prompt must take, and answer the job. */
  const start = Effect.fnUntraced(function* (...asked: Parameters<typeof type>) {
    const reply = yield* type(...asked);
    if (reply._tag !== "accepted") return yield* Effect.die(new Error(JSON.stringify(reply)));
    return yield* last;
  });
  /** Start the decided script on a provider, and name its ends as its lines do. */
  const tracker = Effect.fnUntraced(function* (
    board: Effect.Success<ReturnType<typeof f.serve>>,
    as = "tracker",
    options?: Parameters<typeof type>[2],
  ) {
    const job = yield* start(`sync_tickets with { provider: @board } as ${as}`, { board }, options);
    return yield* endsOf(job, board.to);
  });
  const endsOf = Effect.fnUntraced(function* (job: To, provider: To) {
    const [updates, log, answers] = yield* Effect.all([
      child(job.id, 0, job.room),
      child(job.id, 1, job.room),
      child(job.id, 2, job.room),
    ]);
    return { job, provider, updates, log, answers };
  });
  /** Every word a process saved, oldest first. */
  const said = (to: To) =>
    Effect.map(read(ledger, stream(to)), (rows) =>
      published(rows).flatMap((row) =>
        eventsOf(row).map(({ name, data }) => ({
          position: row.position,
          event: name,
          update: data.update,
        })),
      ),
    );
  /** Every input a process was sent by `issuer`, oldest first. */
  const told = (to: To, issuer: Pick<To, "id">) => mail(ledger, to, issuer);
  /** The place of the last accepted line of a prompt in its room's inbox. */
  const typed = Effect.map(read(ledger), (rows) => {
    const Line = Schema.Struct({
      to: Schema.Struct({ name: Schema.String }),
      decision: Schema.Struct({ position: Schema.Int }),
    });
    return rows
      .flatMap(({ body }) => Option.toArray(Schema.decodeUnknownOption(Line)(body)))
      .filter(({ to }) => to.name.startsWith("rooms/"))
      .at(-1)!.decision.position;
  });
  /** Look again and again until nothing is saved any more. */
  const still = Effect.gen(function* () {
    let before = yield* sizes(ledger);
    for (let same = 0, tries = 0; same < 3; tries++) {
      if (tries > 80) return yield* Effect.die(new Error("the ledger never came to rest"));
      yield* round;
      const now = yield* sizes(ledger);
      same = Equal.equals(now, before) ? same + 1 : 0;
      before = now;
    }
  });
  /** The names of a process's words, whatever data they carry. */
  const emitted = (to: To) =>
    Effect.map(read(ledger, stream(to)), (rows) =>
      published(rows).flatMap((row) =>
        [...JSON.stringify(row.body).matchAll(/"_tag":"(?:event|ending)","name":"(\w+)"/gu)].map(
          ([, name]) => name!,
        ),
      ),
    );
  /** Why each refused send of a process was refused. */
  const refusals = (issuer: To) =>
    Effect.map(read(ledger), (rows) => {
      const Refused = Schema.Struct({
        send: Schema.Struct({ issuer: Schema.Literal(issuer.id) }),
        decision: Schema.Struct({ _tag: Schema.Literal("refused"), reason: Schema.String }),
      });
      return rows.flatMap(({ body }) =>
        Option.toArray(Schema.decodeUnknownOption(Refused)(body)).map((r) => r.decision.reason),
      );
    });
  /** What a room answered to each typed line, with the number of its row. */
  const wires = Effect.fnUntraced(function* (room = "public") {
    const found = yield* holder(roomName(room));
    const Row = Schema.Struct({
      result: Schema.Struct({ _tag: Schema.String, reason: Schema.optionalKey(Schema.String) }),
    });
    return (yield* read(ledger, "os/connections/" + found!.id)).flatMap(({ body, revision }) =>
      Option.toArray(Schema.decodeUnknownOption(Row)(body)).map(({ result }) => ({
        ...result,
        number: revision,
      })),
    );
  });
  const inbox = (to: To, issuer: To) => Effect.map(told(to, issuer), words);
  const over = (to: To) =>
    Effect.map(read(ledger, ProcessLedger.streamOf(to.name)), (rows) =>
      rows.some(({ type, body }) => type === "released" && (body as { id?: string }).id === to.id),
    );
  return {
    ...f,
    made,
    unsigned,
    nameless,
    garbled,
    surveyed,
    /** Who the inputs of `tell` come from. */
    asker: { id: f.root },
    owner,
    guest,
    tell,
    child,
    type,
    last,
    start,
    tracker,
    endsOf,
    said,
    told,
    inbox,
    typed,
    still,
    over,
    emitted,
    refusals,
    wires,
    /** Take a typed line away, with the row its room will save for that. */
    unwire: Effect.fnUntraced(function* (number: number, room = "public") {
      const { process: name, id } = (yield* holder(roomName(room)))!;
      const send = { issuer: f.root, local: Program.DeliveryId.make("unwire" + count++) };
      yield* f.saving.append("os/connections/" + id, keyOf(send), {
        type: "removed",
        body: {
          send,
          to: { name, id, room, computer: f.computer },
          entry: EntryId.make(send.local),
          contributors: owner,
          connection: number,
        },
      });
    }),
    /** Every choice a script saved. */
    saves: (to: To) =>
      Effect.map(read(ledger, stream(to)), (rows) =>
        saves(rows).flatMap(({ value }) =>
          Option.toArray(Schema.decodeUnknownOption(Chosen)(value.writes.script)).map(
            ({ choice }) => choice,
          ),
        ),
      ),
    /** The last place a script saved for one it listens to. */
    places: (to: To, source: To) =>
      Effect.map(read(ledger, stream(to)), (rows) =>
        Schema.decodeUnknownSync(Placed)(saves(rows).at(-1)!.value.writes.script).progress.flatMap(
          (p) => (p.source === source.id ? [p.position] : []),
        ),
      ),
    /** Wait until a script has had this many words accepted by others. */
    sent: (by: To, words: number) =>
      comes(
        words + " words sent by " + by.name,
        Effect.map(read(ledger), (rows) => {
          const all = Schema.Struct({
            send: Schema.Struct({ issuer: Schema.Literal(by.id) }),
            to: Schema.Struct({ id: Schema.String }),
            decision: Schema.Struct({ _tag: Schema.Literal("accepted") }),
          });
          const found = rows.filter(({ body }) =>
            Option.exists(Schema.decodeUnknownOption(all)(body), ({ to }) => to.id !== by.id),
          );
          return found.length >= words ? Option.some(true) : Option.none();
        }),
      ),
    /** How many questions a script has open. */
    asks: (to: To) =>
      Effect.map(read(ledger, stream(to)), (rows) => saves(rows).at(-1)?.state.questions?.length),
    /** The names of the steps a script started. */
    children: (to: To) =>
      Effect.map(Stream.runCollect(ledger.streams("processes/flow/" + to.id + "/")), (all) => [
        ...all,
      ]),
    /** What its journal and its facts say of a process's end. */
    reasons: (to: To) =>
      Effect.map(
        Effect.all([read(ledger, stream(to)), read(ledger, ProcessLedger.streamOf(to.name))]),
        (rows) => JSON.stringify(rows.flat().map(({ body }) => body)),
      ),
    /** From here on the host takes its time to close this process. The answer lets it go on. */
    holdClosing: (to: To) =>
      Effect.sync(() => {
        const opened = Deferred.makeUnsafe<void>();
        closing = { name: to.name, opened };
        return Deferred.succeed(opened, undefined);
      }),
    /** Give a provider that ran out of restarts one more life, with the rows a member's yes saves. */
    restart: (to: To) =>
      f.saving.transaction((tx) => {
        const { holder, life } = Result.getOrThrow(ProcessLedger.registration(tx, to.name, to.id));
        if (!holder || !ProcessLedger.isHeld(life)) throw new Error("the provider is not held");
        const row = {
          id: to.id,
          failed: life.started!.pid,
          next: Process.Pid.make(crypto.randomUUID()),
          by: {
            _tag: "member",
            human: f.second.actsFor,
            request: EntryId.make("yes"),
            proof: null,
          },
        } as const;
        save(tx, holder, row);
        approve(tx, holder, row);
      }),
    /** Save that the life of a process ended by a crash, as its host does. No life comes after it here. */
    away: (to: To) =>
      f.saving.transaction((tx) => {
        const { life } = Result.getOrThrow(ProcessLedger.registration(tx, to.name, to.id));
        const reason = { _tag: "defect", class: "Crash" };
        const body = { _tag: "exited", pid: life.started!.pid, reason, down: true };
        const key = EntryId.make("away-" + to.id);
        Result.getOrThrow(
          tx.append(ProcessLedger.streamOf(to.name), key, { type: "exited", body }),
        );
      }),
    /** Break a provider, and wait until it is away. */
    crash: Effect.fnUntraced(function* (to: To, by?: Chain) {
      made.crashing.on = true;
      yield* tell(to, "crash", 0, by);
      yield* comes(
        "the crash of " + to.name,
        ledger
          .transaction(
            (tx) => Result.getOrThrow(ProcessLedger.registration(tx, to.name)).life.fate._tag,
          )
          .pipe(Effect.map((fate) => (fate === "live" ? Option.none() : Option.some(true)))),
      );
    }),
    /** Stop a script, as the host does. */
    end: Effect.fnUntraced(function* (to: To) {
      // Its room started it, so the word comes from the room's own process.
      const fate = yield* ledger.transaction((tx) => {
        const room = Result.getOrThrow(ProcessLedger.registration(tx, roomName(to.room)));
        return { name: roomName(to.room), ...room.life.fate };
      });
      if (fate._tag !== "live") return yield* Effect.die(new Error("the room is away"));
      yield* f.registry.terminateChild(to.name, {
        id: "end-" + to.id,
        caller: { name: fate.name, pid: fate.pid },
      });
    }),
    /** Wait for the end of a process, with the clock standing still. */
    /** Wait until a process has said this many words. */
    spoke: (to: To, words: number) =>
      comes(
        words + " words of " + to.name,
        Effect.map(said(to), (all) => (all.length >= words ? Option.some(true) : Option.none())),
      ),
    /** The room's own program, which starts the jobs. It is there from the first line on. */
    room: Effect.map(holder(roomName("public")), (found) => found!.id),
    flowIn: (room: string) => Effect.map(holder(roomName(room)), (found) => found!.id),
    /** Wait for an end that waits for nothing. A script looks around every ten seconds, so the clock moves by a few looks and no deadline. */
    ended: Effect.fnUntraced(function* (to: To) {
      for (let looks = 0; looks < 4 && !(yield* over(to)); looks++) yield* round;
      yield* comes(
        "the end of " + to.name,
        Effect.map(over(to), (done) => (done ? Option.some(true) : Option.none())),
      );
    }),
    /** From here on no room takes a word, until the host opens again. */
    sleep: Effect.sync(() => {
      asleep = Deferred.makeUnsafe<void>();
    }),
    /** From here on the host stops at this point. The answer waits until it is there. */
    stopAt: (point: Point) =>
      Effect.suspend(() => {
        const reached = Deferred.makeUnsafe<void>();
        const last = stop;
        stop = { ...point, reached, go: Deferred.makeUnsafe<void>() };
        // A host that stands at the last point goes on to this one.
        const on = last ? Deferred.succeed(last.go, undefined) : Effect.void;
        const there = comes(
          "the host at " + JSON.stringify(point),
          Effect.map(Deferred.isDone(reached), (done) =>
            done ? Option.some(true) : Option.none(),
          ),
          round,
        );
        return Effect.as(on, there);
      }),
    /** Let a stopped host go on as if nothing was. */
    go: Effect.suspend(() => {
      const held = stop;
      stop = undefined;
      return held ? Deferred.succeed(held.go, undefined) : Effect.void;
    }),
    /** Open the host again after a stop. */
    revive: Effect.suspend(() => {
      const held = stop ? stop.go : asleep;
      stop = undefined;
      asleep = undefined;
      // What waits at a stop breaks off once the host is closing. Otherwise the host gives it five real seconds to end first.
      return f.reopen(
        undefined,
        held &&
          Effect.andThen(Effect.repeat(Effect.yieldNow, { times: 200 }), Deferred.interrupt(held)),
      );
    }),
  };
});
export type World = Effect.Success<ReturnType<typeof world>>;
/** A room that these people may read, write and use. The project's owner may do nothing in it before they are named here. */
export const roomFor = Effect.fnUntraced(function* (
  f: World,
  id: string,
  ...people: readonly string[]
) {
  yield* f.add("public", id, id, "own");
  for (const who of people)
    for (const relation of ["reader", "writer", "user"]) yield* f.grant(id, relation, who);
  return { room: id, path: "/public/" + id };
});
/** The room's own process that started this one. */
export const flowIn = (f: World, job: To) =>
  f.ledger.transaction(
    (tx) =>
      Result.getOrThrow(ProcessLedger.registration(tx, job.name, job.id)).original!.parent!.id!,
  );
/** Save one more typed line in the room of this flow, made from its first one, without any check. An older build could have saved it. */
export const saveLine = Effect.fnUntraced(function* (
  f: World,
  flow: string,
  key: string,
  change: (first: Edge) => Edge,
) {
  const stream = "os/connections/" + flow;
  const [row] = yield* read(f.ledger, stream);
  const body = row!.body as never as { send: { issuer: string }; result: { edge: Edge } };
  const send = { ...body.send, local: Program.DeliveryId.make(key) };
  const result = { ...body.result, edge: change(body.result.edge) };
  yield* f.saving.append(stream, keyOf(send as never), {
    type: row!.type,
    body: { ...body, send, entry: key, contributors: f.owner, result } as never,
  });
});
/** The same for a line that is a loop by itself, which no build of today accepts. */
export const spoil = (f: World, flow: string) =>
  saveLine(f, flow, "bad", ({ to, ...edge }) => {
    const { id, actor } = to as Pick<Edge["from"], "id" | "actor">;
    return { ...edge, to, from: { ...edge.from, id, actor, event: "synced" } };
  });
export type Ends = Effect.Success<ReturnType<World["endsOf"]>>;

/**
 * What the lines of one script must have delivered: every word saved after `since` by an end, oldest first, through the table. Each receiver has
 * its own list.
 */
export const owed = Effect.fnUntraced(function* (
  f: World,
  ends: Readonly<Record<string, To>>,
  since: number,
  table: readonly Line[] = lines,
) {
  const words = [];
  for (const from of new Set(table.map(([from]) => from)))
    for (const word of yield* f.said(ends[from]!))
      if (word.position > since) words.push({ from, ...word });
  words.sort((a, b) => a.position - b.position);
  const lists: Record<string, (readonly [string, number])[]> = {};
  for (const [, , to] of table) lists[to] = [];
  for (const { from, event, update } of words)
    for (const line of table)
      if (line[0] === from && line[1] === event) lists[line[2]]!.push([line[3], update]);
  return lists;
});
/** What the lines of one script did deliver. */
export const delivered = Effect.fnUntraced(function* (
  f: World,
  job: To,
  ends: Readonly<Record<string, To>>,
  table: readonly Line[] = lines,
) {
  const lists: Record<string, (readonly [string, number])[]> = {};
  for (const [, , to] of table) lists[to] = yield* f.inbox(ends[to]!, job);
  return lists;
});
export const minutes = (n: number) => Duration.toMillis(Duration.minutes(n));
