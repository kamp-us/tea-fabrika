// Runs scripts of the pack on a real project file, on the test clock. The project can be closed and opened again. What stands behind the
// scripts' steps is each law's own.
import { NodeServices } from "@effect/platform-node";
import { Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { type Answers, type ControlAuthority, Script, SendDoor, Tree } from "@kalfa/os";
import * as Node from "@kalfa/os/node";
import type { prepareStartup } from "@kalfa/os/startup";
import type { ProgramVersion } from "@kalfa/os/version";
import { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Clock, Context, Duration, Effect, Layer, Result, Schema, type Scope } from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import {
  computer,
  database,
  mounted,
  place,
  project,
  publicationsOf,
  read as rowsOf,
  Target,
} from "./CI.test-support.ts";
import type { buildPacks } from "./Packs.ts";
import { nameScribe, questionOn, type Scribe } from "./Published.test-support.ts";
import { versionsFrom } from "./Tickets.test-support.ts";

type Pack = Effect.Success<ReturnType<typeof buildPacks>>;

/** The test clock, which wakes a sleeper on a whole millisecond as a computer's clock does. A saved row takes no part of one. */
const wholeMillis = <A, E, R>(law: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Clock.Clock, (clock) =>
    Effect.provideService(law, Clock.Clock, {
      ...clock,
      sleep: (duration) => clock.sleep(Duration.millis(Math.ceil(Duration.toMillis(duration)))),
    }),
  );
/** Runs one law on that clock, with the services of Node. */
export const run = <A, E>(
  law: Effect.Effect<A, E, Layer.Success<typeof NodeServices.layer> | Digest.Digest | Scope.Scope>,
) =>
  law.pipe(
    Effect.scoped,
    Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
    wholeMillis,
  );

/** Waits in real time until the clock may go on. A law whose hosts run programs keeps it still for those, or their time limits would be over at once. */
export const Rest = Context.Reference<Effect.Effect<void>>("@kampus/fabrikalfa/test/Rest", {
  defaultValue: () => Effect.void,
});
/** Moves the test clock on, a second at a time, with a moment for real work after each. A script looks for its steps' news every ten seconds. */
export const passes = (seconds: number) =>
  Effect.gen(function* () {
    const rest = yield* Rest;
    for (let n = 0; n < seconds; n++) {
      yield* rest;
      yield* TestClock.adjust("1 second");
      yield* TestClock.withLive(Effect.sleep("2 millis"));
    }
  });
/** Moves the clock until there is something to see. */
export const until = Effect.fnUntraced(function* <A, E, R>(
  what: string,
  look: Effect.Effect<A | undefined, E, R>,
) {
  for (let n = 0; n < 1000; n++) {
    const found = yield* look;
    if (found !== undefined) return found;
    yield* passes(1);
  }
  return yield* Effect.die(what + " never came");
});

/** An event and its fields. */
export type Said = readonly [event: string, data: unknown];
/**
 * A program with the arguments, inputs and events of the real one, so a script cannot tell them apart. It passes on every request it gets, with
 * the request's own id and the program's arguments, and says at once what it gets back for it. It also says an event when a law sends it `say_`
 * and the event's name.
 */
export const standIn = (
  { name, args, inputs, events }: Program.Declaration,
  asked: (id: Program.DeliveryId, input: string, body: unknown, args: unknown) => Said | undefined,
) => {
  const asks = Object.entries(inputs).filter(([input]) => !input.startsWith("@"));
  const says = Object.entries(events).map(([event, data]) => ({
    event,
    input: "say_" + event,
    data: data.annotate({ actions: [] }),
  }));
  const declaration: Program.Declaration = Program.make(name, {
    args,
    inputs: {
      ...Object.fromEntries(asks),
      ...Object.fromEntries(says.map(({ input, data }) => [input, data])),
    },
    events,
    outputs: {},
    startup: { actions: [] },
    needs: [],
  });
  const implementation = Program.implement(declaration, {
    inputs: {
      ...Object.fromEntries(
        asks.map(([input]) => [
          input,
          (body: unknown, given: { readonly args?: unknown }) =>
            Effect.flatMap(Program.Step, ({ id }) => {
              const says = asked(id, input, body, given.args);
              return says ? Program.emit(declaration, ...says) : Effect.void;
            }),
        ]),
      ),
      ...Object.fromEntries(
        says.map(({ event, input }) => [
          input,
          (data: unknown) => Program.emit(declaration, event, data),
        ]),
      ),
    },
    outputs: () => Effect.succeed({}),
  });
  return { declaration, implementation };
};

/** What a law's hosts bring to a stage: more programs than the scripts name, and the services of all of them. */
export interface Installed {
  readonly programs: ReadonlyMap<Program.Any, string>;
  readonly admissions?: Parameters<typeof Node.openWith>[0]["admissions"];
  /** Who pays for a turn, and how much. Without it, nobody can answer a question that leads to a paid turn. */
  readonly cost?: ControlAuthority["cost"];
  readonly services: (
    host: Node.PayingHost,
    versionOf: (name: string) => ProgramVersion,
  ) => Effect.Effect<Context.Context<never>, never, Scope.Scope>;
}

/** A start file as `kalfa up` hands it over: what is installed for it, its text and the answers it is accepted with. */
export interface StartFile {
  readonly installation: Effect.Success<ReturnType<typeof prepareStartup>>;
  readonly source: string;
  readonly answers: Answers;
}

/** One project file with these scripts of the pack ready to start. A person types the first one. */
export const stage = Effect.fnUntraced(function* <E, R>(
  file: string,
  pack: Pack,
  scripts: readonly [typed: string, ...beside: string[]],
  install: (by: Effect.Success<ReturnType<typeof mounted>>) => Effect.Effect<Installed, E, R>,
  /** Who stands behind the name `@scribe`. */
  scribe?: Scribe,
  /** The project's own start file, for a script that borrows a process of it. */
  startFile?: StartFile,
) {
  const [typed] = scripts;
  const by = yield* mounted(file, pack, true);
  const { caller } = by;
  const senders = [caller] as const;
  // A prepared script keeps its tree, and the host alone holds the file while it is open. So one tree reads through whoever has the file.
  let source: Tree["Service"];
  const readBy = Tree.pipe(
    Effect.provide(Tree.layer({ project, computer: place, senders })),
    Effect.map((built) => void (source = built)),
  );
  const tree = Tree.of({
    open: (path) => Effect.suspend(() => source.open(path)),
    resume: (from) => Effect.suspend(() => source.resume(from)),
    check: (...args) => Effect.suspend(() => source.check(...args)),
  });
  const { installed, prepared } = yield* Effect.gen(function* () {
    const db = Sqlite.fromNodeSqlite(yield* database(file));
    yield* readBy.pipe(Effect.provide(Sqlite.layer(db)));
    const prepared = new Map<string, Effect.Success<ReturnType<typeof Script.prepare>>>();
    for (const path of scripts) {
      const at = path.lastIndexOf("/");
      prepared.set(path, yield* Script.prepare(pack, path.slice(0, at), path.slice(at + 1)));
    }
    return { installed: yield* install(by), prepared };
  }).pipe(Effect.provideService(Tree, tree), Effect.scoped);
  const known = new Map<string, readonly [Program.Any, string]>();
  for (const from of [installed.programs, ...[...prepared.values()].map((each) => each.versions)])
    for (const [program, version] of from) {
      const { name } = Program.binding(program);
      if (!known.has(name)) known.set(name, [program, version]);
    }
  const versionOf = versionsFrom(known.values());

  let isNamed = false;
  /** One life of the project, from here to the end of the scope. */
  const open = Effect.gen(function* () {
    let trusted: Node.PayingHost | undefined;
    const runner = yield* Node.openWith(
      {
        file,
        computer,
        programs: [...known.values()].map(([program]) => program),
        versions: new Map(known.values()),
        senders,
        ...(installed.admissions ? { admissions: installed.admissions } : {}),
        ...(installed.cost
          ? {
              authority: {
                verify: () => Result.fail("denied"),
                policy: () => ({}),
                cost: installed.cost,
              },
            }
          : {}),
        ...(startFile
          ? { startup: { installation: startFile.installation, grants: () => true } }
          : {}),
      },
      (host) => {
        trusted = host;
        return Effect.andThen(
          readBy.pipe(Effect.provideService(Ledger, host.ledger)),
          Effect.map(installed.services(host, versionOf), Context.add(Tree, tree)),
        );
      },
    ).pipe(Effect.provideService(Tree, tree));
    const host = trusted!;
    const { ledger } = host;
    const door = SendDoor.bound(project, place, senders);
    const live = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.provideService(SendDoor, door), Effect.provideService(Tree, tree));
    const prompt = yield* live(
      runner
        .fabsh({
          packs: new Map([["fabrika", pack]]),
          script: ({ name }) =>
            Effect.succeed(
              // One that is prepared here and is a step of another is one program with that step.
              Program.binding([...known].find(([path]) => path.endsWith("/" + name))![1][0])
                .declaration!,
            ),
        })
        .prompt("/public"),
    );
    /** Types one line, as the answer to a waiting question when it is given. */
    const type = (line: string, id: string, question?: string) =>
      live(
        prompt.submit(
          { source: line, ...(question && { question, kind: "script" as const }) },
          Program.DeliveryId.make(id),
        ),
      );
    /** What a person reads of the question that waits for this line, before they answer it. */
    const asks = questionOn((line) => live(prompt.look({ source: line })));
    /** Every private line this person can read now, about what they sent before. */
    const notices = live(
      Effect.flatMap(prompt.display, ({ notices }) =>
        Effect.map(notices, (all) => all.map(({ text }) => text)),
      ),
    );
    // Before anything else starts, since the helper waits for the first process there is.
    if (!isNamed) yield* nameScribe(type, ledger, scribe);
    isNamed = true;
    if (startFile) {
      const reports = yield* runner.startup!.deploySource(startFile.source, startFile.answers);
      if (reports.some(({ actual }) => !actual)) return yield* Effect.die(reports);
    }
    /** Types the one line that starts a program, and gives the process it started. */
    const start = Effect.fnUntraced(function* (path: string, line: string, id: string) {
      const at = path.lastIndexOf("/");
      yield* type(`from ${path.slice(0, at)} use ${path.slice(at + 1)}`, "from-" + id);
      const reply = yield* type(line, id);
      if (reply._tag !== "accepted") return yield* Effect.die(reply);
      const { send } = (yield* live(runner.find())).find(
        ({ decision }) => decision._tag === "accepted" && decision.entry === reply.entry,
      )!;
      const step = yield* until("the start of " + path, live(runner.step(send)));
      if (step.result._tag !== "started") return yield* Effect.die(step.result);
      const { to } = step.result;
      return Target.make({ name: to.name, id: to.id, owner: step.to.id });
    });
    const send = Effect.fnUntraced(function* (
      { name, id }: typeof Target.Type,
      key: string,
      message: { readonly _tag: string; readonly data: Schema.Json },
    ) {
      const to = { name, id, room: "public", computer: place };
      const { _tag } = yield* live(runner.submit(to, Program.DeliveryId.make(key), message));
      if (_tag !== "accepted") return yield* Effect.die(`${key}: ${_tag}`);
    });
    /** Everything one process said, its end included. */
    const said = (path: string, target: typeof Target.Type) =>
      Effect.map(publicationsOf(ledger, ...known.get(path)!).events(target), (rows) =>
        rows.map(({ event }) => event),
      );
    /** The n-th step of a script, once it has started. */
    const stepOf = (owner: typeof Target.Type, slot: number) => {
      const name = Script.childName(owner.id, slot);
      return until(
        "step " + slot,
        Effect.map(rowsOf(ledger, ProcessLedger.streamOf(name)), (rows) => {
          // A process that is still starting takes no message, so its `starting` row is not enough.
          const id = rows.map(({ body }) => body).find(Schema.is(ProcessLedger.Started))?.id;
          return id && Target.make({ name, id, owner: owner.id });
        }),
      );
    };
    return {
      host,
      ledger,
      type,
      asks,
      notices,
      /** The job list as it is opened on one job: what it and its steps wait for is in it. */
      waits: (name: string) =>
        // It says no when a job writes something in the middle of the read, so it is asked again.
        live(Effect.flatMap(prompt.display, (screen) => screen.inspect!(name))).pipe(
          Effect.retry({ times: 50 }),
        ),
      start,
      send,
      stepOf,
      said,
      /** Everything the typed script itself said so far. */
      told: (target: typeof Target.Type) => said(typed, target),
      /** The same once it has ended, with a while after it in which anything too much would show. */
      ends: Effect.fnUntraced(function* (target: typeof Target.Type) {
        yield* until(
          "the ending",
          Effect.map(said(typed, target), (all) =>
            all.some(({ _tag }) => _tag !== "event") ? all : undefined,
          ),
        );
        yield* passes(12);
        return yield* said(typed, target);
      }),
    };
  });
  return { open, caller, prepared };
});
export type Life = Effect.Success<Effect.Success<ReturnType<typeof stage>>["open"]>;
