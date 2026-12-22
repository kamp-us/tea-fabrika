import { expect } from "@effect/vitest";
import { type Sender } from "@kalfa/identity";
import { EntryId, Ledger, RemoteLedger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { type Array, Context, Effect, Exit, Layer, Result, Schema, Scope } from "effect";
import { TestClock } from "effect/testing";

import { controls } from "./Control.ts";
import type { ControlAuthority } from "./ControlAdmission.ts";
import { type Fabsh, Script, SendDoor, Tree } from "./index.ts";
import { delivery } from "./node.test-support.ts";
import { build, native, root, script, version } from "./Pack.test-support.ts";
import { memoryContent } from "./PostContent.ts";
import { projectPosts } from "./Posts.ts";
import { roomHost, shared } from "./RoomFlow.ts";
import { saves, stream } from "./ScriptOrder.test-support.ts";
import { lab, read } from "./Send.test-support.ts";
import { commands, ScriptHost } from "./Send.ts";
import { stamped } from "./Writers.ts";

const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);
const notes = Schema.Struct({ notes: Schema.String });
const commit = Schema.Struct({ commit: Schema.String });
const Report = Schema.Struct({
  event: Schema.String,
  commit: Schema.String,
  notes: Schema.String,
}).annotate({ actions: [] });
const blank = { args: {}, outputs: {}, startup: { actions: [] }, needs: [] };
const Said = Schema.Struct({ data: notes });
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

type Cost = ReturnType<NonNullable<ControlAuthority["cost"]>>;
/** The host's facts about money, which a test can change under a person who reads them. */
export const costs = (start: Cost) => {
  let now = start;
  return {
    set: (next: Cost) => {
      now = next;
    },
    authority: (): ControlAuthority => ({
      verify: () => Result.fail("denied"),
      policy: () => ({}),
      cost: () => now,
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
}

/** One project in memory with a started script, and a prompt for each person or chain that asks for one. */
export const answers = Effect.fnUntraced(function* (draw: Draw, options: Options = {}) {
  const files = options.files ?? { land: asks };
  const start = options.start ?? "land";
  const calls: string[] = [];
  const pack = yield* build([
    ...steps(calls, options.work),
    ...(options.extra ?? []),
    ...Object.entries(files).map(([name, text]) => script(name, text)),
  ]);
  const view = yield* lab(draw);
  for (const change of pack.changes) yield* view.change(change);
  const plan = yield* Script.prepare(pack, root, start).pipe(
    Effect.provideService(Tree, yield* view.browser()),
  );
  const f = yield* lab(draw, [...plan.programs, shared.program]);
  for (const change of pack.changes) yield* f.change(change);
  const agent = yield* f.summon;
  const raw = Context.make(Ledger, f.ledger);
  const computer = { project: f.project, place: f.computer };
  const rooms = roomHost(
    { programs: plan.programs, versions: plan.versions, computer },
    f.runner,
    f.root,
    raw,
  );
  const authority = options.authority?.();
  const shell: Fabsh = {
    packs: new Map([["sample", pack]]),
    script: () => Effect.succeed({ declaration: plan.declaration, paths: plan.paths }),
  };
  const content = memoryContent();
  const as = Effect.fnUntraced(function* (
    chain: Array.NonEmptyReadonlyArray<Sender>,
    source: Ledger["Service"] = f.ledger,
  ) {
    const raw = Context.make(Ledger, source);
    const { runner } = yield* stamped(raw, chain);
    const { sendDoor } = yield* f.bind(chain);
    const p = commands(
      runner,
      computer,
      chain,
      rooms.programs,
      f.root,
      raw,
      rooms,
      (start) => (start.program === options.absent?.program ? undefined : rooms.executable(start)),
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
      yield* controls(computer, chain, authority),
    );
    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.provideService(SendDoor, sendDoor));
    const client = p.fabsh(shell);
    /** Ask what an answer would do. Nothing is sent while a question waits. */
    const ask = Effect.fnUntraced(function* (line: string) {
      return yield* (yield* run(client.prompt("/public"))).line(line);
    });
    const question = Effect.fnUntraced(function* (line: string) {
      const reply = yield* ask(line);
      if (reply._tag === "confirmationRequired" && reply.question) return reply.question;
      return yield* Effect.die("not asked: " + JSON.stringify(reply));
    });
    const answer = Effect.fnUntraced(function* (line: string, question: string) {
      return yield* (yield* run(client.prompt("/public"))).submit({ source: line, question });
    });
    return {
      p,
      run,
      ask,
      question,
      answer,
      client,
      prompt: run(client.prompt("/public")),
      exec: (line: string) => run(client.exec("/public", line)),
      submit: (to: To, key: string, message: Schema.Json) =>
        run(p.submit(to, delivery(key), message)),
      /** Every private line this person can read now. */
      told: Effect.gen(function* () {
        const { pin } = yield* (yield* run(client.prompt("/public"))).display;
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
      open ??
      roomHost({ programs: plan.programs, versions: plan.versions, computer }, runner, f.root, raw);
    const { p } = yield* as([f.guest], source);
    return yield* own
      .recover(p.sendFrom, p.scripts)
      .pipe(
        Effect.provideService(ScriptHost, p.scripts),
        Effect.provideService(Tree, yield* f.browser()),
        Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
        Effect.provideService(RemoteLedger, runner),
      );
  });
  const recover = runs(f.ledger, rooms);
  const parent = yield* Effect.scope;
  let scope = yield* Scope.fork(parent);
  yield* recover.pipe(Scope.provide(scope));
  // A digest comes back from another thread, and no number of turns here waits for one. One that is asked for later comes back later,
  // so waiting for a few of our own lets the project's come back before the clock moves on without them.
  const rest = Effect.gen(function* () {
    yield* Effect.repeat(Effect.yieldNow, { times: 60 });
    yield* Effect.promise(() => crypto.subtle.digest("SHA-256", new Uint8Array(1)));
  });
  const tick = Effect.gen(function* () {
    yield* Effect.repeat(rest, { times: 4 });
    yield* TestClock.adjust(recheck);
    yield* Effect.repeat(rest, { times: 4 });
  });
  const settle = Effect.fnUntraced(function* <A, E, R>(
    look: Effect.Effect<A, E, R>,
    done: (value: A) => boolean,
    what: string,
  ) {
    for (let turn = 0; turn < 60; turn++) {
      const value = yield* look;
      if (done(value)) return value;
      yield* tick;
    }
    return yield* Effect.die("never settled: " + what);
  });
  const prompt = yield* ada.prompt;
  expect((yield* prompt.line("from /packs/sample use " + start))._tag).toBe("local");
  expect((yield* prompt.line(start + " as t7"))._tag).toBe("accepted");
  const { to } = (yield* settle(rooms.local("public", "t7"), Boolean, "the start"))!;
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
  const inbox = Effect.fnUntraced(function* (owner: To, slot = 0) {
    const { name } = yield* child(owner, slot);
    return (yield* read(f.ledger, "inbox/" + name)).map((row) => {
      const { senders, message } = Schema.decodeUnknownSync(ProcessLedger.Addressed)(row.body);
      return [
        Schema.decodeUnknownSync(By)(senders[0]).id,
        Schema.decodeUnknownSync(Said)(message).data.notes,
      ] as const;
    });
  });
  const rows = read(f.ledger, "os/question-answers");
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
  return {
    ...f,
    ada,
    noor,
    agent,
    as,
    plan,
    rooms,
    calls,
    to,
    child,
    states,
    latest,
    report,
    settle,
    quiet,
    inbox,
    rows,
    released,
    crash,
    tick,
    runs,
    /** Stop every job, as a host that goes away does. */
    close: Effect.suspend(() => Scope.close(scope, Exit.void)),
    reopen: Effect.gen(function* () {
      yield* Scope.close(scope, Exit.void);
      scope = yield* Scope.fork(parent);
      yield* recover.pipe(Scope.provide(scope));
    }),
  };
});
