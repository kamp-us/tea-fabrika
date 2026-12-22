import { expect } from "@effect/vitest";
import { type Sender } from "@kalfa/identity";
import { Ledger, RemoteLedger } from "@kalfa/ledger";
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
const verdict = Schema.Struct({ ...commit.fields, ...notes.fields });

/** What the builder's `fix` declares. Another test can say that it pays, or leave the sentence out. */
export interface Work {
  readonly actions?: readonly string[];
  readonly description?: string;
}

/**
 * Three small programs. `verify` says the event it is told to, `build` keeps what it is sent and `deliver` acts outside.
 * No script here learns anything from them but their events, so a test can work out by hand what a line should send.
 */
export const steps = (calls: string[], work: Work = {}) => {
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
        implementation: Program.implement(deliver, { inputs: { ready: () => Effect.void } }),
      },
      version(3),
    ),
  ];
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
@checks: failed -> @builder.fix { notes } max 3 per @checks: changes then -> stuck
@checks: changes -> @builder.fix { notes } max 2 then -> ? -> @builder.fix
@checks: landed -> seen
@deliver: landed -> done!`;
/** Every failed check asks. */
export const asks = land
  .replace("@builder.fix { notes } max 3 per @checks: changes then -> stuck", "? -> @builder.fix")
  .replace("@builder.fix { notes } max 2 then -> ? -> @builder.fix", "changed");
/** Another script around one of the above. Its own line can send to the same input. */
export const around = (line = "changed") => `from . use land, verify
inputs repair child.fix
       report child.report
       again checks.report
outputs done { commit }
land as child
verify as checks
@child: stuck -> stuck
@child: seen -> seen
@child: changed -> changed
@child: done -> done!
@checks: failed -> ${line}
@checks: changes -> changed
@checks: landed -> looked`;

type Draw = Parameters<typeof lab>[0];
type To = typeof ProcessLedger.Addressed.fields.to.Type;
interface Options {
  readonly files?: Readonly<Record<string, string>>;
  readonly start?: string;
  readonly work?: Work;
  readonly authority?: (f: Effect.Success<ReturnType<typeof lab>>) => ControlAuthority;
}

/** One project in memory with a started script, and a prompt for each person or chain that asks for one. */
export const answers = Effect.fnUntraced(function* (draw: Draw, options: Options = {}) {
  const files = options.files ?? { land: asks };
  const start = options.start ?? "land";
  const calls: string[] = [];
  const pack = yield* build([
    ...steps(calls, options.work),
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
  const authority = options.authority?.(f);
  const shell: Fabsh = {
    packs: new Map([["sample", pack]]),
    script: () => Effect.succeed({ declaration: plan.declaration, paths: plan.paths }),
  };
  const content = memoryContent();
  const as = Effect.fnUntraced(function* (chain: Array.NonEmptyReadonlyArray<Sender>) {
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
      rooms.executable,
      (options) =>
        projectPosts(
          runner,
          f.computer,
          { _tag: "project", project: f.project, root: f.root },
          chain,
          content,
          options,
          rooms,
        ).client,
      yield* controls(computer, chain, authority),
    );
    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.provideService(SendDoor, sendDoor));
    const client = p.fabsh(shell);
    return {
      p,
      run,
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
  const recover = Effect.gen(function* () {
    return yield* rooms
      .recover(noor.p.sendFrom, noor.p.scripts)
      .pipe(
        Effect.provideService(ScriptHost, noor.p.scripts),
        Effect.provideService(Tree, yield* f.browser()),
        Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
        Effect.provideService(RemoteLedger, f.runner),
      );
  });
  const parent = yield* Effect.scope;
  let scope = yield* Scope.fork(parent);
  yield* recover.pipe(Scope.provide(scope));
  const tick = Effect.gen(function* () {
    yield* TestClock.adjust(recheck);
    yield* Effect.repeat(Effect.yieldNow, { times: 300 });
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
    notes = "",
    by = noor,
  ) {
    const source = yield* child(owner, slot);
    const key = "say" + ++said;
    const reply = yield* by.submit(source, key, { _tag: "report", data: { event, commit, notes } });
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
  /** Wait until every message in an inbox had its step, so nothing more can still be on its way. */
  const quiet = Effect.gen(function* () {
    let before = -1;
    for (;;) {
      const now = yield* f.ledger.transaction((tx) => tx.head("os/sends").position + calls.length);
      if (now === before) return;
      before = now;
      yield* tick;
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
    tick,
    reopen: Effect.gen(function* () {
      yield* Scope.close(scope, Exit.void);
      scope = yield* Scope.fork(parent);
      yield* recover.pipe(Scope.provide(scope));
    }),
  };
});
