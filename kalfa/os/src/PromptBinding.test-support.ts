import { expect } from "@effect/vitest";
import type { Sender } from "@kalfa/identity";
import { Ledger, RemoteLedger, EntryId } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import {
  type Array,
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Result,
  Schema,
  Scope,
} from "effect";

import { scriptsIn } from "./Bindings.test-support.ts";
import { boundCalls } from "./Capabilities.ts";
import { job as ending, line as typed } from "./Confirmation.test-support.ts";
import { controls } from "./Control.ts";
import { maxAge } from "./Defaults.test-support.ts";
import { guardFor } from "./Execution.ts";
import { none } from "./Given.test-support.ts";
import { Script, SendDoor, Tree } from "./index.ts";
import { ownAnswer } from "./NeedParts.ts";
import { copy, delivery, started } from "./node.test-support.ts";
import { install, native, root, script, version } from "./Pack.test-support.ts";
import { memoryContent } from "./PostContent.ts";
import { projectPosts } from "./Posts.ts";
import { Input } from "./programs/Flow.ts";
import { reader } from "./Read.ts";
import { decisions, mailOf } from "./RoomFlow.test-support.ts";
import { roomHost, shared } from "./RoomFlow.ts";
import type { Rooming } from "./RoomTurn.ts";
import { aliasOf } from "./ScriptDecision.ts";
import { id, read, wrap } from "./Send.test-support.ts";
import { commands, type ScriptHost } from "./Send.ts";
import { ended } from "./ServiceBinding.test-support.ts";
import { LineClaim } from "./Start.ts";
import { book } from "./StartLedger.ts";
import { joined } from "./Startup.test-support.ts";
import { fixture } from "./Tree.test-support.ts";
import { installation } from "./Versions.ts";
import { projectWriter, stamped, startup } from "./Writers.ts";

const blank = {
  args: {},
  inputs: { go: Schema.Struct({}).annotate({ actions: [] }) },
  outputs: {},
  events: {},
  startup: { actions: [] },
  needs: [],
};
export const watch = {
  role: "changes",
  path: ["watch"],
  operation: "watch_reviews",
  version: "1",
  input: Schema.Int,
  answer: Schema.Int,
  events: {},
} as const;
export class Watch extends Context.Service<Watch, Program.Provider<typeof watch>>()(
  "prompt-binding-test/watch",
) {}

/** A script whose caller supplies `role`: from its step's need, or from its own `use`. */
const text = (role: string) =>
  role === "changes"
    ? "from . use push\ninputs go p.go\npush as p"
    : `from . use push\nuse @${role}\ninputs go p.go\npush with { changes: @${role} } as p`;

interface Kind {
  readonly declaration: Program.Declaration;
  readonly program: Program.Any;
  readonly version: ReturnType<typeof version>;
}
/** Programs of a law's own, beside the ones below. */
export interface More {
  /** Scripts the prompt can start, by name. They share one plan, and so their steps' programs. */
  readonly scripts: Readonly<Record<string, string>>;
  /** Their native steps, by the path in the pack. */
  readonly steps: Readonly<Record<string, unknown>>;
  /** Services, by the kind `serve` starts them as. */
  readonly services: Readonly<Record<string, Kind>>;
  /** What stands between the jobs and their host, for a law that stops the host at a point. */
  readonly scriptHost?: (scripts: Rooming) => Rooming;
  /** The same for what the registry says of a process. */
  readonly registry?: (runner: Ledger["Service"]) => Ledger["Service"];
  readonly remote?: (runner: Ledger["Service"]) => Ledger["Service"];
}

/**
 * A room host with a script, its native step, a service that serves the step and one that does not. With `named`, a second
 * script of that source with a step named `pull`. `called` has the scripts it calls. With `switches`, its ledger is one the project's runner may switch a service on, as a project's host has one.
 * Without `supplies`, the project's own service is another version of what the steps need, so it cannot answer them. With `bound`, a step's
 * call goes to the process its script borrowed, or else to the project's own service. `bound` gets the id of that process, or `project`.
 * `push` and `pull` call once for each `go`. With `served` false, no service here serves what the steps need: each has another version of it.
 * `pull` calls the role it needs `asks`.
 */
export const lab = Effect.fnUntraced(function* (
  draw: { id: number; word: number; order: boolean },
  named?: {
    readonly source: string;
    readonly called?: Readonly<Record<string, string>>;
    /** `pull` takes an age, the serving service answers one too, as `/etc/config` would, and so does a third kind, `urgent`. */
    readonly ages?: boolean;
    /** The steps need updates that go on, or take `--every`, the oldest answer they accept. A service then takes `shortest`. */
    readonly wants?: "updates" | "freshness";
  },
  {
    role = draw.order ? "changes" : "own",
    switches = false,
    supplies = true,
    served = true,
    asks = watch.role,
    bound,
    services,
    hold = (host: ScriptHost["Service"]): ScriptHost["Service"] => host,
    more,
  }: {
    role?: string;
    switches?: boolean;
    supplies?: boolean;
    served?: boolean;
    asks?: string;
    bound?: string[];
    more?: More;
    /** The project's own services, beside its folders, in place of its `Watch`. */
    services?: Context.Context<never>;
    hold?: (host: ScriptHost["Service"]) => ScriptHost["Service"];
  } = {},
) {
  const ages = named?.ages ?? false;
  const fresh = named?.wants === "freshness";
  /** What a service offers, and what a step needs of it. The types are those of the plain operation. */
  const offered = {
    ...watch,
    ...(!served && { version: "2" }),
    ...(named?.wants === "updates" && { events: { moved: Schema.Struct({}) } }),
    ...(fresh && { minimum: { argument: "shortest" } }),
  } as typeof watch;
  // A project answers a step only with the very contract that step lists, so a plain need is that one and no copy.
  const needed = (
    fresh
      ? { ...watch, age: { _tag: "argument", name: "every" } }
      : named?.wants === "updates"
        ? { ...watch, events: { moved: Schema.Struct({}) } }
        : watch
  ) as typeof watch;
  // A step for each script, so the two plans share no program.
  const step = (name: string, aged = false, role: string = watch.role) => {
    // The project's own service is looked up by this very contract, so a step without a role of its own keeps it.
    const contract = role === watch.role ? needed : { ...needed, role: role as typeof watch.role };
    const declaration = Program.make(name, {
      ...blank,
      ...(aged
        ? { args: { age: Schema.Duration } }
        : {
            args: fresh ? { every: Schema.optionalKey(Schema.Duration) } : {},
            needs: [{ service: Watch, contract }] as const,
          }),
    });
    const go = Effect.gen(function* () {
      if (bound && !aged) yield* (yield* Watch).call(1);
    });
    const implementation = Program.implement(declaration, { inputs: { go: () => go } });
    return native(name, { declaration, implementation });
  };
  const { pack, tree } = yield* install(draw, [
    script("task", text(role)),
    ...(named ? [script("named", named.source), step("pull", ages, asks)] : []),
    ...Object.entries(named?.called ?? {}).map(([name, source]) => script(name, source)),
    ...Object.entries(more?.steps ?? {}).map(([path, pair]) => native(path, pair)),
    ...Object.entries(more?.scripts ?? {}).map(([name, source]) => script(name, source)),
    ...(more ? [script("catalog", "from . use " + Object.keys(more.scripts).join(", "))] : []),
    step("push"),
  ]);
  const service = (
    name: string,
    provides: NonNullable<Program.Declaration["provides"]>,
    go: Effect.Effect<void> = Effect.void,
    waits: Parameters<typeof ProcessLedger.restartAfter>[0] = [],
  ) => {
    const declaration = Program.make(name, {
      ...blank,
      args: fresh ? { shortest: Schema.optionalKey(Schema.Duration) } : {},
      events: { told: Schema.Struct({}) },
      provides,
    });
    const implementation = Program.implement(declaration, { inputs: { go: () => go } });
    return {
      declaration,
      program: Program.supervise(Result.getOrThrow(Program.bind({ declaration, implementation })), {
        restart: ProcessLedger.restartAfter(waits),
      }),
    };
  };
  const builds = {
    listener: { ...service("listener", ages ? [offered, maxAge] : [offered]), version: version(7) },
    // A later build of the listener.
    newer: { ...service("listener", ages ? [offered, maxAge] : [offered]), version: version(9) },
    other: { ...service("other", []), version: version(8) },
    urgent: { ...service("urgent", [maxAge]), version: version(9) },
    // Another program that serves the same, and three that offer the operation in another shape.
    rival: { ...service("rival", ages ? [offered, maxAge] : [offered]), version: version(11) },
    input: { ...service("input", [{ ...offered, input: Schema.String }]), version: version(12) },
    answer: { ...service("answer", [{ ...offered, answer: Schema.String }]), version: version(13) },
    events: { ...service("events", [{ ...offered, events: {} }]), version: version(14) },
    // It dies of an input and starts again an hour later.
    frail: {
      ...service("frail", [offered], Effect.die("frail"), [3_600_000]),
      version: version(10),
    },
  };
  const kinds: Readonly<Record<string, Kind>> = { ...builds, ...more?.services };
  const plans = new Map<string, Effect.Success<ReturnType<typeof Script.prepare>>>();
  for (const name of ["task", ...(named ? ["named"] : []), ...(more ? ["catalog"] : [])])
    plans.set(
      name,
      yield* Script.prepare(pack, root, name).pipe(Effect.provideService(Tree, tree)),
    );
  /** What the prompt reads of a script. Those of `more` are imported by one plan. */
  const declared = (name: string) =>
    (plans.get(name) ?? plans.get("catalog")!.imports.get(root + "/" + name)!).declaration;
  const programs = [
    ...[...plans.values()].flatMap((plan) => plan.programs),
    ...Object.values(kinds).map(({ program }) => program),
  ] as readonly Program.Any[];
  const versions = new Map<Program.Any, string>([
    ...[...plans.values()].flatMap((plan) => [...plan.versions]),
    ...Object.values(kinds).map(({ program, version }) => [program, version] as const),
  ]);
  const all = [...programs, shared.program];
  const known = installation(all, new Map(versions).set(shared.program, shared.version));
  let mayStop: ProcessLedger.MayStop = () => Result.fail("denied");
  const f = yield* fixture(draw, all, (...given) => mayStop(...given), known.resolve, ages);
  for (const change of pack.changes) yield* f.change(change);
  // The membership check on the members' ledger takes no write of the project's runner. A project's host holds a copy of it.
  const ledger = switches
    ? Context.get(yield* joined(all, f.ledger, known.resolve), Ledger)
    : f.ledger;
  /** Give or take a member's use of a room, also on that copy. */
  const use = Effect.fnUntraced(function* (room: string, type: "Write" | "Delete" = "Write") {
    yield* f.grant(room, "user", f.them, type);
    if (switches) yield* copy(f.ledger, ledger);
  });
  const place = { project: f.project, place: f.computer };
  const computer = { _tag: "project", ...place } as const;
  const top = id();
  const raw = Context.make(Ledger, ledger);
  const { runner } = yield* stamped(raw, [f.guest]);
  const writer = yield* projectWriter(ledger, f.project, {
    registration: "/bin/runner",
    version: version(1),
  });
  // Nobody stands behind a start file's line, so a service's start row is the project's, as on an installed project.
  const rooted: Ledger["Service"] = {
    ...runner,
    append: (stream, id, entry, options) =>
      Effect.flatMap(LineClaim, (claimed) =>
        (entry.type === "starting" && claimed === stream ? writer : runner).append(
          stream,
          id,
          entry,
          options,
        ),
      ),
  };
  const { sendDoor, tree: sources } = yield* f.bind([f.guest], ledger);
  const outer = yield* Effect.scope;
  const held = {
    room: false,
    starts: undefined as Deferred.Deferred<void> | undefined,
    /** Runs when a prompt has just looked for a room's step, before it hears what it found. */
    looked: Effect.void as Effect.Effect<void>,
    /** The asker's own agents by name, as the project would answer them. None unless a law says so. */
    agents: {} as Record<string, Binding | "missing">,
  };
  /** The kinds of services that the host does not have at its next open. */
  const absent = new Set<string>();
  const wired = more?.registry?.(rooted) ?? rooted;
  class Held extends Error {}
  const isStep = (stream: string) => stream.startsWith("processes/steps/");
  /**
   * The room's writer, which saves the start of a job only once nothing holds `held.starts`. Every line behind it is accepted and waits. A
   * ledger saves by `append` or in a transaction, so both are held. A transaction that is held back leaves nothing saved, and runs again.
   */
  const slow: typeof runner = {
    ...wired,
    append: (stream, ...rest) =>
      Effect.andThen(
        held.starts && isStep(stream) ? Deferred.await(held.starts) : Effect.void,
        wired.append(stream, ...rest),
      ),
    transaction: (body) =>
      Effect.suspend(() => {
        const { starts } = held;
        if (!starts) return wired.transaction(body);
        return wired
          .transaction((tx, prefix) => {
            const append: typeof tx.append = (stream, id, entry, ...rest) => {
              if (isStep(stream) && entry.type === "starting") throw new Held();
              return tx.append(stream, id, entry, ...rest);
            };
            return body({ ...tx, append }, prefix);
          })
          .pipe(
            Effect.catchDefect((cause) =>
              cause instanceof Held
                ? Effect.andThen(Deferred.await(starts), wired.transaction(body))
                : Effect.die(cause),
            ),
          );
      }),
  };
  const own = Context.make(Watch, {
    contract: supplies ? needed : { ...needed, version: "0" as "1" },
    call: (n) => Effect.sync(() => (bound?.push("project"), n)),
  });
  const shapes = new Map(
    [...plans.values()].flatMap(scriptsIn).map((plan) => [plan.registration, plan.shape]),
  );
  const base: Context.Context<never> = services ?? own;
  const given = !bound
    ? base
    : boundCalls({
        ledger: runner,
        guard: guardFor(runner, place, top),
        supply: ({ id }, contract) => ({
          contract,
          call: (n) => Effect.sync(() => (bound.push(id), n)),
        }),
        shapeOf: ({ program }) => shapes.get(program),
        declarations: (program, at) =>
          Object.values(kinds).find(
            (kind) => Program.binding(kind.program).name === program && kind.version === at,
          )?.declaration,
        needs: [{ service: Watch, contract: needed }],
        services: base,
        end: ProcessLedger.endFlow,
      });
  const open = Effect.fnUntraced(function* (without?: string) {
    const scope = yield* Scope.fork(outer);
    const lost = new Set<Program.Any>([...absent].map((kind) => kinds[kind]!.program));
    const gone = (program: Program.Any) =>
      lost.has(program) || Program.binding(program).name === `${root}/${without}`;
    const here = programs.filter((program) => !gone(program));
    const real = roomHost({ build: undefined, computer, programs: here, versions }, slow, top, raw);
    const rooms: typeof real = {
      ...real,
      local: (...of) => Effect.tap(real.local(...of), () => Effect.suspend(() => held.looked)),
      agent: (_, name) => Effect.sync(() => held.agents[name]),
      // `boundCalls` gives a step a service for every need, so the product would find one here even when the project itself has none.
      ...(bound && {
        answersItself: (needs: Program.Declaration["needs"]) =>
          ownAnswer({ services: base }, needs),
      }),
    };
    const p = commands(runner, place, [f.guest], rooms.programs, top, raw, rooms);
    /** The same commands on a host that checks no start, as one that saved it before the checks existed. */
    const unchecked = commands(runner, place, [f.guest], rooms.programs, top, raw, {
      ...rooms,
      canStart: () => true,
      summonedAs: () => Effect.succeed(undefined),
      hostless: () => undefined,
      matches: (...of) => {
        const found = rooms.matches(...of);
        if (!found?.script) return found;
        const { contract } = found.script;
        const { reading, ...paths } = contract.paths;
        // A host that reads no line of a script checks none.
        const bare = { ...paths, slots: [], reading: { ...reading, nodes: [] } };
        const script = { ...found.script, check: () => Result.void };
        return { ...found, script: { ...script, contract: { ...contract, paths: bare } } };
      },
    });
    /** The same commands, where the room waits for its own program for as long as `held` says so. */
    const down = commands(runner, place, [f.guest], rooms.programs, top, raw, {
      ...rooms,
      executable: Object.assign(
        (...of: Parameters<typeof rooms.executable>) =>
          held.room ? undefined : rooms.executable(...of),
        { given: rooms.executable.given, lacksHelper: rooms.executable.lacksHelper },
      ),
    });
    const some = programs.filter((program) => Program.binding(program).name !== root + "/push");
    /** The same commands on a host that lacks the step of the script. */
    const lacking = commands(runner, place, [f.guest], rooms.programs, top, raw, {
      ...rooms,
      canStart: roomHost({ build: undefined, computer, programs: some, versions }, runner, top, raw)
        .canStart,
    });
    /** What the room's flow and its jobs send with, which a law may hold. */
    const sending = more?.scriptHost?.(p.scripts) ?? p.scripts;
    const scripts = { ...sending, ...hold(sending) };
    const registry = yield* rooms
      .recover(p.sendFrom, scripts, {
        ...none,
        installer: Context.add(given, Tree, sources),
      })
      .pipe(
        Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
        Effect.provideService(RemoteLedger, more?.remote?.(runner) ?? runner),
        Scope.provide(scope),
      );
    return { p, unchecked, down, lacking, registry, rooms, scope };
  });
  let live = yield* open();
  /** Close the host and open it again, also one that no longer has the program of this name. `during` runs while it closes. */
  const reopen = Effect.fnUntraced(function* (
    without?: string,
    during: Effect.Effect<unknown> = Effect.void,
  ) {
    const closing = yield* Effect.forkIn(Scope.close(live.scope, Exit.void), outer);
    yield* during;
    yield* Fiber.join(closing);
    live = yield* open(without);
  });
  let count = 0;
  /**
   * A running service that the start file started, as the prompt's host offers it under a name. With another `parent`,
   * the history holds no start of the process above it, so it cannot say who started it.
   */
  const serve = Effect.fnUntraced(function* (
    name: string,
    kind: string = "listener",
    room = "public",
    parent = top,
    request = name + count++,
    /** How often it checks at most, in seconds. */
    shortest?: number,
  ) {
    const { program, declaration, version } = kinds[kind]!;
    const child = {
      name: Process.Name.make(name),
      program,
      version,
      room,
      role: "root" as const,
    };
    // Only a service that takes an interval has arguments.
    const args = shortest === undefined ? undefined : { shortest: Duration.seconds(shortest) };
    const timed = (args ? { ...child, args } : child) as typeof child;
    const caller = { name: "root", pid: Process.Pid.make("root") };
    const answer = started(
      yield* live.registry
        .start(timed, { root: parent, caller, id: request })
        .pipe(Effect.provideService(LineClaim, ProcessLedger.streamOf(child.name))),
    );
    const to = { name: child.name, id: answer.id!, room, computer: f.computer };
    return { to, declaration, version, registration: Program.binding(program).name };
  });
  /** What a start file's line calls one of these services. */
  const kindOf = (kind: string) => ({
    registration: Program.binding(kinds[kind]!.program).name,
    version: kinds[kind]!.version,
  });
  type Binding = Effect.Success<ReturnType<typeof serve>>;
  const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.provideService(SendDoor, sendDoor));
  type Actors = Readonly<Record<string, Binding>>;
  const options = (actors: Actors) => ({
    packs: new Map([["sample", pack]]),
    script: ({ name }: { readonly name: string }) => Effect.succeed(declared(name)),
    top: (name: string) => actors[name],
  });
  const host = (actors: Actors, by = live.p) =>
    run(
      Effect.flatMap(reader(ledger, f.project, f.computer, [f.guest]).open("/public"), ({ read }) =>
        by.prepare(options(actors), "/public", read),
      ),
    );
  const prompt = (actors: Actors, host = live.p) =>
    run(host.fabsh(options(actors)).prompt("/public"));
  /** The commands of somebody else, or of a person and an agent together, on the host that is open now. */
  const as = Effect.fnUntraced(function* (
    chain: Array.NonEmptyReadonlyArray<Sender>,
    /** What this person's commands read, for a law that changes a saved row. */
    alter: Parameters<typeof wrap>[1] = (tx) => tx,
  ) {
    const { runner } = yield* stamped(raw, chain);
    const { sendDoor, tree } = yield* f.bind(chain, ledger);
    const { rooms } = live;
    const p = commands(wrap(runner, alter), place, chain, rooms.programs, top, raw, rooms);
    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.provideService(SendDoor, sendDoor));
    return {
      prompt: (actors: Actors, path = "/public") => run(p.fabsh(options(actors)).prompt(path)),
      send: (to: Binding["to"], key: string, _tag: string, data: Schema.Json = {}) =>
        run(p.submit(to, delivery(key), { _tag, data })),
      follow: (request: typeof Program.FollowRequest.Type) => run(p.follow(request)),
      /** The jobs of a room, as this person sees them there. */
      jobs: (path = "/public") =>
        run(
          Effect.flatMap(tree.open(path), ({ read }) =>
            Effect.map(p.inspect({ read }), ({ jobs }) => jobs),
          ),
        ),
      /** What a room says of its jobs, as this person reads it there. */
      rows: (path = "/public") =>
        run(
          Effect.flatMap(tree.open(path), ({ read }) => {
            const follow = Program.DeliveryId.make("rows" + count++);
            const origin = { _tag: "project", project: f.project, root: top } as const;
            const stored = memoryContent();
            const posts = projectPosts(runner, f.computer, origin, chain, stored, {}, rooms);
            return Effect.map(posts.client.followJobs({ read, follow }), ({ rows }) => rows);
          }),
        ),
    };
  });
  /** Save that a service runs another build from here on, as the project runner does: also in the start history, when its line is there. */
  const select = Effect.fnUntraced(function* (service: Binding, kind: string) {
    const { to, registration, version: from } = service;
    const change = "change" + count++;
    const { version: next, declaration } = kinds[kind]!;
    yield* writer.transaction((tx) => {
      const saved = tx.head(startup).revision > 0 ? book(tx, { computer, root: top }) : undefined;
      Result.getOrThrow(
        tx.append(ProcessLedger.streamOf(to.name), EntryId.make("selected:" + change), {
          type: "selected",
          body: ProcessLedger.Selected.make({
            process: to.name,
            id: to.id,
            program: registration,
            change,
            from,
            version: next,
            waits: [],
            journalRevision: tx.head("journal/" + to.name + "#" + to.id).revision,
            inboxRevision: tx.head(InboxLedger.streamOf(to.name)).revision,
          }),
        }),
      );
      if (saved?.actual.has(to.name))
        saved.write({
          _tag: "changed",
          answer: {
            _tag: "selected",
            request: EntryId.make(change),
            name: to.name,
            id: to.id,
            registration,
            from,
            to: next,
          },
        });
    });
    return { ...service, declaration, version: next };
  });
  /** Switch a running service, and answer it as the prompt's host offers it from then on. */
  const change = Effect.fnUntraced(function* (service: Binding, kind: string) {
    const { name, id } = service.to;
    let next = service;
    const took = yield* live.registry.change({
      name,
      id,
      from: service.version,
      to: kinds[kind]!.version,
      program: kinds[kind]!.program,
      decide: ({ fits }) =>
        Effect.gen(function* () {
          expect(yield* fits([], 0)).toBe(true);
          next = yield* select(service, kind);
          return "selected" as const;
        }).pipe(Effect.orDie),
    });
    expect(took).toBe(true);
    return next;
  });
  /** The nth job the room started. */
  const job = Effect.fnUntraced(function* (n: number) {
    for (;;) {
      const after = yield* ledger.transaction((tx) => tx.head("os/steps").revision);
      if (after >= n) break;
      yield* ledger.wait("os/steps", after);
    }
    const all = (yield* decisions(ledger, n)) as { result: { to: Binding["to"] } }[];
    return all[n - 1]!.result.to;
  });
  /** What the nth accepted line saved for its room. */
  const accepted = Effect.fnUntraced(function* (n: number) {
    const saved = (yield* run(live.p.find()))[0]!;
    const mail = (yield* read(ledger, InboxLedger.streamOf(saved.to.name)))[n - 1]!;
    const { start } = Schema.decodeUnknownSync(Input.cases.start)(mailOf(mail).message);
    return { bindings: start.bindings, metadata: mail.metadata };
  });
  const journalOf = (to: Binding["to"]) => "journal/" + to.name + "#" + to.id;
  /** Give the job one input and say what it did with it: went on, waits or ended. */
  const asked = Effect.fnUntraced(function* (to: Binding["to"]) {
    const journal = journalOf(to);
    for (;;) {
      const sent = "ask" + count++;
      yield* run(live.p.submit(to, delivery(sent), { _tag: "go", data: {} }));
      for (;;) {
        const after = yield* ledger.transaction((tx) => tx.head(journal).revision);
        const rows = (yield* read(ledger, journal)).map(({ body }) => body);
        if (rows.some((body) => JSON.stringify(body).includes("BindingRefused"))) return "refused";
        const end = rows.filter(ended).find(({ record }) => record.msg.cmd.id === sent);
        const wait = end?.record.msg.value.writes["binding-wait"];
        // The service was still opening, which says nothing about its version.
        if (wait?.waiting && wait.opening) break;
        if (end) return wait?.waiting ? "waits" : "goes on";
        yield* ledger.wait(journal, after);
      }
    }
  });
  const deadlines = Effect.fnUntraced(function* (to: Binding["to"]) {
    const rows = (yield* read(ledger, journalOf(to))).map(({ body }) => body).filter(ended);
    const waits = rows.flatMap(({ record }) => record.msg.value.writes["binding-wait"] ?? []);
    const saved = (yield* read(ledger, "os/binding-deadlines")).map(
      ({ body }) => (body as { deadline: number }).deadline,
    );
    return new Set([...saved, ...waits.filter((w) => !w.opening).map((w) => w.deadline)]);
  });
  const sends = read(ledger);
  /** End a running service. */
  const stop = (name: typeof Process.Name.Type) =>
    live.registry.terminateChild(name, {
      root: top,
      caller: { name: "root", pid: Process.Pid.make("root") },
      id: "stop-" + name + count++,
    });
  const control = yield* controls(place, [f.host], {
    verify: () => Result.fail("denied"),
    policy: () => ({}),
  });
  mayStop = control.mayStop;
  const saving = (yield* stamped(raw, [f.host])).runner;
  /** End a service or a job as its owner does, with a saved stop or kill that the host reads. */
  const act = (
    { name, id, computer, room }: Binding["to"],
    action: Parameters<typeof ending>[1],
  ) => {
    const asked = ending({ name, id, computer, room }, action, action + count++);
    // A person names a job of the room by the name they gave it.
    const ask = { ...asked, name: Process.Name.make(aliasOf(name)) };
    return control.forRunner(saving, top)(typed(ask), "prompt", ask);
  };
  /** End a job of the room, as its flow does. */
  const end = Effect.fnUntraced(function* (name: typeof Process.Name.Type) {
    const caller = yield* ledger.transaction((tx) => {
      const flow = Result.getOrThrow(ProcessLedger.registration(tx, name)).holder!.parent!.process;
      const { life } = Result.getOrThrow(ProcessLedger.registration(tx, Process.Name.make(flow)));
      return { name: flow, pid: life.started!.pid };
    });
    return yield* live.registry.terminateChild(name, { caller, id: "end-" + name });
  });
  /** Wait for an entry of a stream, the first one or one that `is` it. */
  const appended = Effect.fnUntraced(function* (
    stream: string,
    is: (row: { readonly type: string; readonly body: Schema.Json }) => boolean = () => true,
  ) {
    for (;;) {
      const after = yield* ledger.transaction((tx) => tx.head(stream).revision);
      if ((yield* read(ledger, stream)).some(is)) return;
      yield* ledger.wait(stream, after);
    }
  });
  return {
    ...f,
    candidates: known.candidates,
    ledger,
    /** The project's owner, a second sender beside the guest who starts the jobs. */
    second: f.host,
    /** One change to the project's folders. */
    edit: f.change,
    role,
    use,
    run,
    // The commands of the host that is open now.
    get p() {
      return live.p;
    },
    get unchecked() {
      return live.unchecked;
    },
    held,
    absent,
    get down() {
      return live.down;
    },
    get lacking() {
      return live.lacking;
    },
    get registry() {
      return live.registry;
    },
    get rooms() {
      return live.rooms;
    },
    root: top,
    programs,
    options,
    host,
    prompt,
    as,
    serve,
    kindOf,
    select,
    change,
    reopen,
    job,
    accepted,
    asked,
    deadlines,
    scope: () => live.scope,
    /** The project's runner, for a row that its owner has it save. */
    saving,
    act,
    sends,
    appended,
    stop,
    end,
  };
});
export const line = (role: string, actor: string, program = "task") =>
  `${program} with { ${role}: @${actor} } as job`;
