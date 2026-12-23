import { expect } from "@effect/vitest";
import { Change, type Sender } from "@kalfa/identity";
import { EntryId, Ledger, RemoteLedger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import {
  type Array,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Result,
  Schema,
  Scope,
} from "effect";
import { TestClock } from "effect/testing";

import { controls } from "./Control.ts";
import type { ControlAuthority } from "./ControlAdmission.ts";
import { type Fabsh, Script, SendDoor, Tree } from "./index.ts";
import { delivery, started } from "./node.test-support.ts";
import { build, native, root, script, version } from "./Pack.test-support.ts";
import { memoryContent } from "./PostContent.ts";
import { projectPosts } from "./Posts.ts";
import { roomHost, shared } from "./RoomFlow.ts";
import { saves, stream } from "./ScriptOrder.test-support.ts";
import { lab, read } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { stamped } from "./Writers.ts";

const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);
/** The digests that are out now. Each comes back from another thread, after a time that no number of turns can count. */
const hashing = new Set<Promise<unknown>>();
let returned = 0;
const digest = crypto.subtle.digest.bind(crypto.subtle);
crypto.subtle.digest = (...input) => {
  const out = digest(...input);
  const back = () => {
    returned++;
    hashing.delete(out);
  };
  hashing.add(out);
  out.then(back, back);
  return out;
};
const notes = Schema.Struct({ notes: Schema.String });
const commit = Schema.Struct({ commit: Schema.String });
const Report = Schema.Struct({
  event: Schema.String,
  commit: Schema.String,
  notes: Schema.String,
}).annotate({ actions: [] });
const blank = { args: {}, outputs: {}, startup: { actions: [] }, needs: [] };
const Said = Schema.Struct({ data: notes });
/** When a message of a job is saved, when the job has begun it, and when the job has decided what to send on and sent nothing of it. */
type Moment = "saved" | "taken" | "decided";
const isDecided = Schema.is(
  Schema.Struct({
    record: Schema.Struct({
      msg: Schema.Struct({
        _tag: Schema.Literal("step_ok"),
        cmd: Schema.Struct({ message: Said }),
      }),
    }),
  }),
);
const address = Schema.decodeUnknownSync(
  Schema.Struct({ to: Schema.Struct({ name: Schema.String, id: Schema.String }) }),
);
const By = Schema.Struct({ id: Schema.String });
const verdict = Schema.Struct({ ...commit.fields, ...notes.fields });

/** What the builder's `fix` declares. Another test can say that it pays, or leave the sentence out. */
interface Work {
  readonly actions?: readonly string[];
  readonly description?: string;
}

/**
 * Three small programs. `verify` says the event it is told to, `build` keeps what it is sent and `deliver` acts outside.
 * No script here learns anything from them but their events, so a test can work out by hand what a line should send.
 */
const steps = (calls: string[], work: Work = {}) => {
  const verify = Program.make("verify", {
    ...blank,
    inputs: { report: Report },
    events: { failed: verdict, changes: verdict, landed: verdict },
  });
  const make = Program.make("build", {
    ...blank,
    inputs: {
      fix: notes.annotate({
        actions: work.actions ?? ["push"],
        ...(work.description === "" ? {} : { description: work.description ?? "Push a commit." }),
      }),
      end: Schema.Struct({}).annotate({ actions: [] }),
      crash: Schema.Struct({}).annotate({ actions: [] }),
    },
    events: { pushed: commit },
  });
  const deliver = Program.make("deliver", {
    ...blank,
    inputs: {
      ready: commit.annotate({
        actions: ["ready"],
        description: "Queue this commit for merge.",
      }),
    },
    events: { landed: commit },
  });
  return [
    native("verify", {
      declaration: verify,
      implementation: Program.implement(verify, {
        inputs: {
          report: ({ event, commit, notes }) =>
            Program.emit(
              verify,
              event === "changes" ? event : event === "landed" ? event : "failed",
              {
                commit,
                notes,
              },
            ),
        },
      }),
    }),
    native(
      "build",
      {
        declaration: make,
        implementation: Program.implement(make, {
          inputs: {
            fix: ({ notes }) =>
              Effect.sync(() => {
                calls.push(notes);
              }),
            end: () => Process.finish,
            crash: () => Effect.die(new Error("a fault of its own code")),
          },
        }),
      },
      version(2),
    ),
    native(
      "deliver",
      {
        declaration: deliver,
        implementation: Program.implement(deliver, {
          inputs: {
            ready: ({ commit }) =>
              commit === "land" ? Program.emit(deliver, "landed", { commit }) : Effect.void,
          },
        }),
      },
      version(3),
    ),
  ];
};

const watches = {
  role: "changes",
  path: ["watch"],
  operation: "watch_reviews",
  version: "1",
  input: Schema.Int,
  answer: Schema.Int,
  events: {},
} as const;
class Watch extends Context.Service<Watch, Program.Provider<typeof watches>>()(
  "answer-test/watch",
) {}
/** A service of the project, and the step that borrows it. A script that names the step takes nothing while the service is away. */
const borrowed = () => {
  const idle = {
    ...blank,
    inputs: { go: Schema.Struct({}).annotate({ actions: [] }) },
    events: {},
  };
  const pair = (declaration: Program.Declaration) => ({
    declaration,
    implementation: Program.implement(
      declaration as never,
      { inputs: { go: () => Effect.void } } as never,
    ),
  });
  const service = pair(Program.make("listener", { ...idle, provides: [watches] }));
  return {
    step: native(
      "watch",
      pair(Program.make("watch", { ...idle, needs: [{ service: Watch, contract: watches }] })),
      version(9),
    ),
    declaration: service.declaration,
    version: version(10),
    program: Program.supervise(Result.getOrThrow(Program.bind(service as never)), {
      restart: ProcessLedger.restartAfter([]),
    }) as unknown as Program.Any,
  };
};
/** The same script with one more step, which borrows the project's service. */
export const borrows = (text: string) =>
  text
    .replace("use build, verify, deliver", "use build, verify, deliver, watch")
    .replace("deliver as deliver", "deliver as deliver\nwatch as watch");

type CostOf = NonNullable<ControlAuthority["cost"]>;
export type Cost = ReturnType<CostOf>;
/** The host's facts about money, which a test can change under a person who reads them: one for every step, or worked out for each. */
export const costs = (start: Cost | CostOf) => {
  let now = start;
  return {
    set: (next?: Cost | CostOf) => {
      now = next;
    },
    authority: (): ControlAuthority => ({
      verify: () => Result.fail("denied"),
      policy: () => ({}),
      cost: (...asked) => (typeof now === "function" ? now(...asked) : now),
    }),
  };
};

/** `land`'s own lines from the guideline page, with the steps of this file. */
export const land = `from . use build, verify, deliver
inputs fix builder.fix
       report checks.report
       end builder.end
outputs done { commit }
build as builder
verify as checks
deliver as deliver
@builder: pushed -> @deliver.ready
@checks: failed -> @builder.fix { notes: notes } max 3 per @checks: changes then -> stuck
@checks: changes -> @builder.fix { notes: notes } max 2 then -> ? -> @builder.fix
@checks: landed -> seen
@deliver: landed -> done!`;
/** Every failed check asks. */
export const asks = land
  .replace(
    "@builder.fix { notes: notes } max 3 per @checks: changes then -> stuck",
    "? -> @builder.fix",
  )
  .replace("@builder.fix { notes: notes } max 2 then -> ? -> @builder.fix", "changed");
/**
 * Another script around one of the above: `repair` goes on to its `fix`, `report` to its checks, and `again` is this script's
 * own check, whose line can send to the same input.
 */
export const around = (file: string, line = "changed", [name, input] = ["land", "fix"]) => {
  const said = file === land ? ["stuck", "seen"] : ["changed", "seen"];
  const events = name === "land" ? said : [...new Set([...said, "changed", "looked"])];
  return `from . use ${name}, verify
inputs repair child.${input}
       report child.report
       again checks.report
outputs done { commit }
${name} as child
verify as checks
${events.map((event) => `@child: ${event} -> ${event}`).join("\n")}
@child: done -> done!
@checks: failed -> ${line}
@checks: changes -> changed
@checks: landed -> looked`;
};

type Draw = Parameters<typeof lab>[0];
type To = typeof ProcessLedger.Addressed.fields.to.Type;
interface Options {
  /** More steps a script of this test names. */
  readonly extra?: Parameters<typeof build>[0];
  readonly files?: Readonly<Record<string, string>>;
  readonly start?: string;
  readonly work?: Work;
  readonly authority?: () => ControlAuthority;
  /** A program whose version this host does not have, for the people who read here. */
  readonly absent?: { program?: string };
  /** A version that this host has, under the name of another one. */
  readonly known?: ReadonlyMap<string, string>;
  /** The room of the project's service, for scripts that borrow it. */
  readonly service?: string;
  /**
   * The running process for each role that the script names itself: a program of these files. It is a step of the job's room, or with a room
   * of its own a service of the project there. The job gets the ones that its script names.
   */
  readonly lend?: Readonly<Record<string, { readonly program: string; readonly room?: string }>>;
  /** The room of a computer of its own, which the job and every prompt here stand in instead of `/public`. It can have access of its own. */
  readonly home?: boolean | "own";
}

/** One project in memory with a started script, and a prompt for each person or chain that asks for one. */
export const answers = Effect.fnUntraced(function* (draw: Draw, options: Options = {}) {
  const files = options.files ?? { land: asks };
  const start = options.start ?? "land";
  const calls: string[] = [];
  const listener = borrowed();
  const lend = Object.entries(options.lend ?? {});
  const filled = lend.filter(([role]) => files[start]?.includes("@" + role));
  const catalog = "from . use " + [...new Set(lend.map(([, { program }]) => program))].join(", ");
  const pack = yield* build([
    ...steps(calls, options.work),
    ...(options.service ? [listener.step] : []),
    ...(options.extra ?? []),
    ...Object.entries(files).map(([name, text]) => script(name, text)),
    ...(lend.length ? [script("lent", catalog)] : []),
  ]);
  const view = yield* lab(draw);
  for (const change of pack.changes) yield* view.change(change);
  const browser = yield* view.browser();
  const prepared = (name: string) =>
    Script.prepare(pack, root, name).pipe(Effect.provideService(Tree, browser));
  // A script knows no program for its roles, so what the job is given is loaded from a file of its own.
  const lent = lend.length ? yield* prepared("lent") : undefined;
  const plan = yield* prepared(start);
  const named = new Set(plan.programs.map((program) => Program.binding(program).name));
  const others = (lent?.programs ?? []).filter((one) => !named.has(Program.binding(one).name));
  const programs = [...plan.programs, ...others, ...(options.service ? [listener.program] : [])];
  const versions = new Map([...(lent?.versions ?? []), ...plan.versions]).set(
    listener.program,
    listener.version,
  );
  const base = yield* lab(draw, [...programs, shared.program]);
  // Between two rows that belong together, a test can change the project. The job that they are for waits for that.
  let strike: { job: Pick<To, "name" | "id">; at: Moment } | undefined;
  let busy: { id: string; over: Deferred.Deferred<void> } | undefined;
  const noted = (stream: string, { body }: { readonly body: Schema.Json }) => {
    if (!strike) return;
    const { job, at } = strike;
    const here =
      at === "decided"
        ? stream === "journal/" + job.name + "#" + job.id && isDecided(body)
        : stream === (at === "saved" ? "inbox/" + job.name : "os/takes") &&
          address(body).to.id === job.id;
    if (!here) return;
    strike = undefined;
    busy = { id: job.id, over: Deferred.makeUnsafe() };
  };
  /** A job saves its own takes and decisions, so it stops right behind them. */
  const pass = Effect.gen(function* () {
    if (busy && busy.id === (yield* ProcessLedger.Recipient)) yield* Deferred.await(busy.over);
  });
  const ledger = Ledger.of({
    ...base.ledger,
    append: (stream, id, entry, ...rest) =>
      base.ledger.append(stream, id, entry, ...rest).pipe(
        Effect.tap(() => {
          const before = busy;
          noted(stream, entry);
          return before === busy ? Effect.void : pass;
        }),
      ),
    transaction: (step) =>
      pass.pipe(
        Effect.andThen(
          base.ledger.transaction((tx) =>
            step({
              ...tx,
              append: (stream, id, entry, ...rest) => {
                noted(stream, entry);
                return tx.append(stream, id, entry, ...rest);
              },
            }),
          ),
        ),
        Effect.tap(() => pass),
      ),
  });
  const { runner } = yield* stamped(Context.make(Ledger, ledger), [base.guest]);
  const f = { ...base, runner };
  for (const change of pack.changes) yield* f.change(change);
  const agent = yield* f.summon;
  const at = options.home ? `/users/${f.owner}/computers/home` : "/public";
  const room = options.home ? "home" : "public";
  if (options.home) {
    yield* f.add("users", "person", f.owner, "own");
    yield* f.add("person", "computers", "computers");
    const own = options.home === "own";
    yield* f.add("computers", room, room, ...(own ? (["own"] as const) : []));
    yield* f.setup("person");
    if (own) yield* f.setup(room);
  }
  const raw = Context.make(Ledger, ledger);
  const computer = { project: f.project, place: f.computer };
  const rooms = roomHost({ build: undefined, programs, versions, computer }, f.runner, f.root, raw);
  const authority = options.authority?.();
  const services = new Map<string, NonNullable<ReturnType<NonNullable<Fabsh["top"]>>>>();
  const shell: Fabsh = {
    top: (name) => services.get(name),
    packs: new Map([["sample", pack]]),
    script: ({ name }) =>
      Effect.succeed(
        name === start
          ? { declaration: plan.declaration, paths: plan.paths }
          : (plan.imports.get(root + "/" + name) ?? lent!.imports.get(root + "/" + name))!
              .declaration,
      ),
  };
  const content = memoryContent();
  /** What each line about a question came to, as a program would read it, before it was put in words. */
  const verdicts: unknown[] = [];
  const noting = (installed: Effect.Success<ReturnType<typeof controls>>): typeof installed => ({
    ...installed,
    answer: (ask) => {
      const verdict = installed.answer(ask);
      verdicts.push(verdict);
      return verdict;
    },
    look: (ask) => {
      const verdict = installed.look(ask);
      verdicts.push(verdict);
      return verdict;
    },
  });
  const as = Effect.fnUntraced(function* (
    chain: Array.NonEmptyReadonlyArray<Sender>,
    source: Ledger["Service"] = ledger,
  ) {
    const raw = Context.make(Ledger, source);
    const { runner } = yield* stamped(raw, chain);
    const { sendDoor } = yield* f.bind(chain);
    const installed = noting(yield* controls(computer, chain, authority));
    const readable = (start: ProcessLedger.Starting) => {
      const version = options.known?.get(start.version ?? "") ?? start.version;
      return start.program === options.absent?.program
        ? undefined
        : rooms.executable(version === undefined ? start : { ...start, version });
    };
    const executable = Object.assign(readable, {
      given: rooms.executable.given,
      lacksHelper: rooms.executable.lacksHelper,
    });
    const p = commands(
      runner,
      computer,
      chain,
      rooms.programs,
      f.root,
      raw,
      rooms,
      executable,
      (shell) =>
        projectPosts(
          runner,
          f.computer,
          { _tag: "project", project: f.project, root: f.root },
          chain,
          content,
          shell,
          rooms,
        ).client,
      installed,
    );
    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.provideService(SendDoor, sendDoor));
    const client = p.fabsh(shell);
    /** Ask what an answer would do. Nothing is sent while a question waits. */
    const ask = Effect.fnUntraced(function* (line: string) {
      return yield* (yield* run(client.prompt(at))).line(line);
    });
    const question = Effect.fnUntraced(function* (line: string) {
      const reply = yield* ask(line);
      if (reply._tag === "confirmationRequired" && reply.question) return reply.question;
      return yield* Effect.die("not asked: " + JSON.stringify(reply));
    });
    const answer = Effect.fnUntraced(function* (line: string, question: string) {
      const prompt = yield* run(client.prompt(at));
      return yield* prompt.submit({ source: line, question, kind: "script" });
    });
    /** Read what waits at a line, as the prompt does before it answers. */
    const look = Effect.fnUntraced(function* (line: string, question?: string) {
      const prompt = yield* run(client.prompt(at));
      return yield* prompt.look({ source: line, ...(question ? { question } : {}) });
    });
    return {
      p,
      run,
      ask,
      question,
      answer,
      look,
      client,
      prompt: run(client.prompt(at)),
      exec: (line: string) => run(client.exec(at, line)),
      /** What becomes of a line that reaches the job at this moment, whatever its prompt saw before. Its message is refused, as one that the job cannot take. */
      arrives: (
        to: To,
        input: { readonly _tag: string; readonly data: Schema.Json },
        asked: { readonly question?: string; readonly look?: boolean },
      ) =>
        source.transaction((tx) => {
          const { question, look = false } = asked;
          const request = {
            _tag: "answer",
            name: Process.Name.make("t7"),
            to,
            local: delivery("arrives"),
            input,
            ...(question ? { question } : {}),
          } as const;
          const place = () => Result.succeed({ _tag: "refused", reason: "invalid" } as const);
          const ask = { tx, root: f.root, reading: p.scripts.reading, request };
          return {
            verdict: look
              ? installed.look(ask)
              : installed.answer({ ...ask, issuer: to.id, place }),
          };
        }),
      submit: (to: To, key: string, message: Schema.Json) =>
        run(p.submit(to, delivery(key), message)),
      /** Every private line this person can read now. */
      told: Effect.gen(function* () {
        const { pin } = yield* (yield* run(client.prompt(at))).display;
        return (yield* run(p.notices(pin))).map(({ text }) => text);
      }),
    };
  });
  const ada = yield* as([f.host]);
  const noor = yield* as([f.guest]);
  /** Run the project's jobs from a ledger, until the scope closes. */
  const runs = Effect.fnUntraced(function* (source: Ledger["Service"], open?: typeof rooms) {
    const raw = Context.make(Ledger, source);
    const { runner } = yield* stamped(raw, [f.guest]);
    const own =
      open ?? roomHost({ build: undefined, programs, versions, computer }, runner, f.root, raw);
    const { p } = yield* as([f.guest], source);
    const installer = Context.make(Tree, yield* f.browser()).pipe(
      Context.add(Watch, { contract: watches, call: Effect.succeed }),
    );
    return yield* own
      .recover(p.sendFrom, p.scripts, { installer, host: Context.empty() })
      .pipe(
        Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
        Effect.provideService(RemoteLedger, runner),
      );
  });
  const recover = runs(ledger, rooms);
  const parent = yield* Effect.scope;
  let scope = yield* Scope.fork(parent);
  let registry = yield* recover.pipe(Scope.provide(scope));
  let served = 0;
  const own = () => ({
    root: f.root,
    caller: { name: "root", pid: Process.Pid.make("root") },
    id: "service" + served++,
  });
  const svc = Process.Name.make("svc");
  /** Open the project's service, or end it. A script that borrows it takes nothing until it is back. */
  const serve = Effect.gen(function* () {
    const { program, declaration, version } = listener;
    const room = options.service!;
    const child = { name: svc, program, version, room, role: "root" as const };
    const { id } = started(yield* registry.start(child, own()));
    const to = { name: svc, id: id!, room, computer: f.computer };
    const registration = Program.binding(program).name;
    services.set("svc", { to, declaration, version, registration } as never);
  });
  const unserve = Effect.suspend(() => registry.terminateChild(svc, own()));
  if (options.service && options.service !== "public") {
    yield* f.add("public", options.service, options.service, "own");
    yield* f.setup(options.service);
  }
  if (options.service) yield* serve;
  /** Wait until nothing can move before the clock does: a whole round of turns went by, and in it no digest was out or came back. */
  const rest = Effect.gen(function* () {
    for (;;) {
      const before = returned;
      yield* Effect.repeat(Effect.yieldNow, { times: 300 });
      if (!hashing.size && returned === before) return;
      yield* Effect.promise(() => Promise.allSettled(hashing));
    }
  });
  const tick = Effect.gen(function* () {
    yield* rest;
    yield* TestClock.adjust(recheck);
    yield* rest;
  });
  /** Look only at rest, so what was seen is still so when the law does its next thing. */
  const settle = Effect.fnUntraced(function* <A, E, R>(
    look: Effect.Effect<A, E, R>,
    done: (value: A) => boolean,
    what: string,
  ) {
    yield* rest;
    for (let turn = 0; turn < 60; turn++) {
      const value = yield* look;
      if (done(value)) return value;
      yield* tick;
    }
    return yield* Effect.die("never settled: " + what);
  });
  /** Start one program in a room, as one person at its prompt, and give the job. */
  const begin = Effect.fnUntraced(function* (
    program: string,
    alias: string,
    { given = "", room: there = room }: { readonly given?: string; readonly room?: string } = {},
  ) {
    const prompt = yield* ada.run(ada.client.prompt(there === room ? at : "/public/" + there));
    expect((yield* prompt.line("from /packs/sample use " + program))._tag).toBe("local");
    const reply = yield* prompt.line(program + given + " as " + alias);
    expect(reply, JSON.stringify(reply)).toMatchObject({ _tag: "accepted" });
    // A job has its name before it has started, and a look in between is refused. That is not started yet, so it waits on.
    const live = Effect.orElseSucceed(rooms.local(there, alias), () => undefined);
    return (yield* settle(live, Boolean, "the start of " + alias))!.to;
  });
  const lending = new Map<string, To>();
  for (const one of lend) {
    const [role, { program: asked, room }] = one;
    if (!room) {
      lending.set(role, yield* begin(asked, "my_" + role));
      continue;
    }
    const registration = root + "/" + asked;
    const program = programs.find((p) => Program.binding(p).name === registration)!;
    const { declaration } = Program.binding(program);
    const version = versions.get(program)!;
    yield* f.add("public", room, room, "own");
    yield* f.setup(room);
    const name = Process.Name.make("my_" + role);
    const child = { name, program, version, room, role: "root" as const };
    const { id } = started(yield* registry.start(child, own()));
    const to = { name, id: id!, room, computer: f.computer };
    lending.set(role, to);
    services.set(name, { to, declaration, version, registration } as never);
  }
  const given = [
    ...(options.service ? ["changes: @svc"] : []),
    ...filled.map(([role]) => `${role}: @my_${role}`),
  ].join(", ");
  const to = yield* begin(start, "t7", { given: given && ` with { ${given} }` });
  const child = (owner: Pick<To, "id">, slot: number) =>
    settle(
      f.ledger.transaction((tx) => {
        const name = Script.childName(owner.id, slot);
        const read = ProcessLedger.registration(tx, name);
        const holder = Result.isSuccess(read) ? read.success.holder : undefined;
        const live = Result.isSuccess(read) && read.success.life.fate._tag === "live";
        return live && holder ? { ...to, name, id: holder.id } : undefined;
      }),
      (found) => !!found,
      "a step",
    ).pipe(Effect.map((found) => found!));
  /** The saved script states of a job, oldest first. */
  const states = (job: To) => Effect.map(read(f.ledger, stream(job)), saves);
  const latest = (job: To) => Effect.map(states(job), (all) => all.at(-1)!.state);
  let said = 0;
  /** One check says its verdict, and the script that owns it has decided what to do. */
  const report = Effect.fnUntraced(function* (
    owner: To,
    slot: number,
    event: string,
    commit: string,
    notes?: string,
    by?: typeof noor,
  ) {
    const source = yield* child(owner, slot);
    const key = "say" + ++said;
    const data = { event, commit, notes: notes ?? "" };
    const reply = yield* (by ?? noor).submit(source, key, { _tag: "report", data });
    expect(reply._tag).toBe("accepted");
    yield* settle(
      states(owner),
      (all) =>
        all.some(({ state }) => {
          const cause = state.choice?.trigger;
          return cause?.turn === key && cause.source === source.id;
        }),
      event + " " + commit,
    );
  });
  /** The builder's own inbox: who is behind each message, and what it says. */
  const inbox = (owner: To, slot = 0) =>
    Effect.flatMap(child(owner, slot), ({ name }) => mail(name));
  /** The same of a step that may be over. */
  const mail = Effect.fnUntraced(function* (name: string) {
    return (yield* read(f.ledger, "inbox/" + name)).map((row) => {
      const { senders, message } = Schema.decodeUnknownSync(ProcessLedger.Addressed)(row.body);
      return [
        Schema.decodeUnknownSync(By)(senders[0]).id,
        Schema.decodeUnknownSync(Said)(message).data.notes,
      ] as const;
    });
  });
  const rows = read(f.ledger, "os/question-answers");
  /** Hold a job at one moment of the next message that `send` leads to, until `run` is done. */
  const between = Effect.fnUntraced(function* <A, E, R, R2>(
    job: To,
    send: Effect.Effect<unknown, unknown, R>,
    run: Effect.Effect<A, E, R2>,
    at: Moment = "saved",
  ) {
    strike = { job, at };
    const sending = yield* Effect.forkScoped(send);
    yield* settle(
      Effect.sync(() => busy),
      Boolean,
      "a message to hold " + job.name + " at",
    );
    const answer = yield* run;
    const { over } = busy!;
    busy = undefined;
    yield* Deferred.succeed(over, undefined);
    yield* Fiber.join(sending);
    return answer;
  });
  let devices = 0;
  /** One more device of the member, which can be taken away again. */
  const device = Effect.gen(function* () {
    const sender = yield* f.login(yield* f.key("device" + devices++), f.other);
    const { key, project } = { key: sender.key, project: f.project };
    return {
      ...(yield* as([sender])),
      revoke: f.submit(Change.Revoked.make({ project, key }), f.other),
    };
  });
  const released = ({ name }: To) =>
    Effect.map(read(f.ledger, ProcessLedger.streamOf(name)), (all) =>
      all.some((row) => row.type === "released"),
    );
  /** Save that the job's life ended and that its next one has not begun. */
  const crash = Effect.fnUntraced(function* ({ name }: To) {
    const pid = yield* f.ledger.transaction((tx) => {
      const { life } = Result.getOrThrow(ProcessLedger.registration(tx, name));
      if (life.fate._tag !== "live") throw new Error("not live");
      return life.fate.pid;
    });
    const body = { _tag: "exited", pid, down: true, reason: { _tag: "defect", class: "Stop" } };
    yield* f.runner.append(ProcessLedger.streamOf(name), EntryId.make("crash:" + pid), {
      type: "exited",
      body,
    });
  });
  /** Wait until every message in an inbox had its step, so nothing more can still be on its way. */
  const quiet = Effect.gen(function* () {
    let before = -1;
    for (let still = 0; still < 2;) {
      const now = yield* f.ledger.transaction((tx) => tx.head("os/sends").position + calls.length);
      still = now === before ? still + 1 : 0;
      before = now;
      yield* tick;
    }
  });
  /** The room beside the job, as one person types into it. Each line waits for the room's answer to it. */
  const beside = Effect.fnUntraced(function* (programs: string) {
    const prompt = yield* ada.prompt;
    yield* prompt.line("from /packs/sample use " + programs);
    const [, flow] = to.name.split("/");
    const line = Effect.fnUntraced(function* (text: string) {
      const stream = text.startsWith("@") ? "os/connections/" + flow : "os/steps";
      const count = Effect.map(read(f.ledger, stream), (rows) => rows.length);
      const before = yield* count;
      expect(yield* prompt.line(text), text).toMatchObject({ _tag: "accepted" });
      yield* settle(count, (now) => now > before, text);
    });
    const end = Effect.fnUntraced(function* (alias: string) {
      const job = yield* rooms.local(room, alias);
      expect((yield* prompt.line(`@${alias} end`))._tag).toBe("accepted");
      yield* settle(released(job!.to), Boolean, "the end of " + alias);
    });
    /** Remove the connection of this line, and wait until the room took that. */
    const cut = Effect.fnUntraced(function* (text: string) {
      const count = Effect.map(read(f.ledger, "os/connections/" + flow), (rows) => rows.length);
      const before = yield* count;
      expect(yield* prompt.line("disconnect " + text), text).toMatchObject({ _tag: "accepted" });
      yield* settle(count, (now) => now > before, "no " + text);
    });
    return { line, end, cut };
  });
  return {
    ...f,
    ada,
    noor,
    agent,
    as,
    plan,
    begin,
    /** The process behind a role that `lend` names. */
    lent: (role: string) => lending.get(role)!,
    /** A prompt of a joined computer in the same room. */
    joined: (remote: Partial<NonNullable<Fabsh["remote"]>>) =>
      ada.run(ada.p.fabsh({ ...shell, remote: remote as NonNullable<Fabsh["remote"]> }).prompt(at)),
    rooms,
    calls,
    verdicts,
    to,
    child,
    states,
    latest,
    report,
    settle,
    quiet,
    inbox,
    mail,
    rows,
    released,
    crash,
    rest,
    tick,
    runs,
    serve,
    unserve,
    between,
    beside,
    device,
    /** Stop every job, as a host that goes away does. */
    close: Effect.suspend(() => Scope.close(scope, Exit.void)),
    reopen: Effect.gen(function* () {
      yield* Scope.close(scope, Exit.void);
      scope = yield* Scope.fork(parent);
      registry = yield* recover.pipe(Scope.provide(scope));
    }),
  };
});
