/**
 * The runner: a Durable Object that hosts processes, one place per object, and sleeps between wakes. `RunnerObject(options)` is the class an
 * app extends, exports and binds as a SQLite Durable Object; `start` is the typed way to start a process in one.
 */
import type * as cf from "@cloudflare/workers-types";
import { BadRow, RemoteLedger, Unreachable } from "@kalfa/ledger";
import { ParkedWaits, Reader, stub } from "@kalfa/ledger/cloudflare";
import { Context, Effect, Exit, Layer, Option, Redacted, Result, Schema, Scope } from "effect";

import type { Policy } from "../internal/facts.ts";
import { partsOf, runnableOf, type Parts } from "../internal/parts.ts";
import { notStarted } from "../internal/registry.ts";
import {
  Id,
  Name,
  Place,
  StartAnswer as RegisteredAnswer,
  HostedAnswer as StartAnswer,
} from "../internal/schemas.ts";
import type { Journal } from "../Journal.ts";
import type { Process, RequirementsOf } from "../Process.ts";
import type * as Program from "../Program.ts";
import type { Supervisor } from "../Supervisor.ts";
import * as SupervisorLedger from "../SupervisorLedger.ts";
import type { Alarm } from "./internal/hosted.ts";
import { objectClass } from "./internal/object.ts";
import { Reference, type Project } from "./internal/registered.ts";
import { makeRunner } from "./internal/runner.ts";
import { defaults, Settings } from "./internal/settings.ts";
import { installedProgram, type Hosted, type Original } from "./internal/supervision.ts";

export { defaults, Settings };

export type { Cause } from "./internal/runner.ts";

/** Any program, whatever its types. A supervised program is not one. */
type AnyProgram = Program.Plain;

/**
 * What the runner reaches of one Ledger object: the platform's namespace of the app's `LedgerObject` class, and the object's name.
 *
 * @category models
 */
export interface LedgerOf {
  readonly namespace: Parameters<typeof stub>[0];
  readonly name: string;
}

/** The services the programs need beyond what the runner gives. */
type Needs<Programs extends ReadonlyArray<AnyProgram>> = Exclude<
  RequirementsOf<Programs[number]>,
  Process | Journal
>;

/**
 * What a runner class is made with: its programs, which Ledger each place keeps its processes on, its settings, and the app's services: asked
 * for exactly when the programs need services beyond `Process`, and taken anyway for a tracer or an `ErrorReporter`.
 *
 * @category models
 */
export type RunnerOptions<Programs extends ReadonlyArray<AnyProgram>, Env> = {
  readonly programs: Programs;
  /** Which Ledger this place keeps its processes on: one runner, one Ledger; an app may run several. */
  readonly ledger: (env: Env, place: Place) => LedgerOf;
  readonly settings?: Partial<typeof Settings.Encoded>;
} & ([Needs<Programs>] extends [never]
  ? { readonly services?: (env: Env) => Layer.Layer<never> }
  : { readonly services: (env: Env) => Layer.Layer<Needs<Programs>> });

/** A start as it crosses to a runner object: the process name, the program's name, and the args in their JSON form. */
const StartCallSchema = Schema.Struct({
  process: Name,
  program: Schema.String,
  args: Schema.optionalKey(Schema.Json),
});

/**
 * A start as it crosses to a runner object, in its JSON form: the process name, the program's name, and the args.
 *
 * @category models
 */
export type StartCall = typeof StartCallSchema.Encoded;

/**
 * What a runner object answers over the platform's call: data in, data out. `start` answers an encoded `StartAnswer`, and rejects when the
 * Ledger could not be reached; `woken` is the Ledger's wake, and never rejects; `alarm` is the platform's, and rejects only when the alarm
 * could not be set, so the platform delivers it again.
 *
 * @category models
 */
export interface Calls<Call = StartCall> {
  start(call: Call): Promise<unknown>;
  woken(call: unknown): Promise<void>;
  alarm(): Promise<void>;
}

/**
 * A Durable Object class whose objects answer the three calls and have no other public member.
 *
 * @category models
 */
export type RunnerClass<Env = unknown, Call = StartCall> = new (
  ctx: cf.DurableObjectState,
  env: Env,
) => cf.CloudflareWorkersModule.DurableObject<Env> & Calls<Call>;

/** The options as the build reads them, their types erased. */
interface Erased<Env> {
  readonly programs: ReadonlyArray<object>;
  readonly ledger: (env: Env, place: Place) => LedgerOf;
  readonly settings?: Partial<typeof Settings.Encoded> | undefined;
  readonly services?: ((env: Env) => Layer.Layer<never>) | undefined;
}

const decodePlace = Schema.decodeUnknownOption(Place);

/** An empty context, typed as one that holds what an erased schema needs: merged onto the caller's, it says so. */
const erased: Context.Context<unknown> = Context.makeUnsafe<unknown>(new Map());

const decodeSettings = Schema.decodeUnknownOption(Settings);

/** The programs by name. Two of one name, or a supervised program, throw, naming it. */
const programsOf = (programs: ReadonlyArray<object>): ReadonlyMap<string, Parts> => {
  const byName = new Map<string, Parts>();

  for (const program of programs) {
    const runnable = runnableOf(program);

    if (runnable.policy !== undefined) {
      throw new Error(
        `RunnerObject: program ${runnable.parts.name} is supervised, and supervised programs do not run on the Cloudflare runner yet (https://github.com/kamp-us/tea-fabrika/issues/3343)`,
      );
    }

    const parts = partsOf(program);

    if (byName.has(parts.name)) {
      throw new Error(`RunnerObject: two programs are named ${parts.name}`);
    }

    byName.set(parts.name, parts);
  }

  return byName;
};

/** The platform's alarm of the object's storage. A call that rejects is a defect. */
const alarmOf = (storage: cf.DurableObjectStorage): Alarm => ({
  set: (at) => Effect.promise(() => storage.setAlarm(at)),
  get: Effect.map(
    Effect.promise(() => storage.getAlarm()),
    (at: number | null) => Option.fromNullishOr(at),
  ),
  clear: Effect.promise(() => storage.deleteAlarm()),
});

const decodeStart = Schema.decodeUnknownEffect(StartCallSchema);

const encodeAnswer = Schema.encodeEffect(StartAnswer);

/**
 * The three calls over `ctx`, built at once: the place is the object's name, the programs by name, the settings read, and the stub of the
 * Ledger, this object's reader and the app's services built for the object's life. A name that is no place, two programs of one name, a
 * supervised program and settings that do not read throw, naming it, so the object refuses to start and nothing is written.
 */
const buildRunner = <Env>(
  options: Erased<Env>,
  ctx: cf.DurableObjectState,
  env: Env,
  project?: {
    place: Place;
    installed: readonly Installed[];
    runners?: Project["runners"] | undefined;
  },
) => {
  const place =
    project?.place ??
    Option.getOrThrowWith(
      decodePlace(ctx.id.name),
      () =>
        new Error(
          `RunnerObject: the object's name ${JSON.stringify(ctx.id.name)} is no place: 1 to 255 letters, digits, _, ., : or -`,
        ),
    );
  const byName = programsOf(project ? [] : options.programs);
  const policies = new Map<string, Policy>();
  const selections = new Map<object, string>();
  const declarations = new Set<string>();
  const programs = new Map<string, Parts>();
  const versions = new Map<string, string>();
  for (const item of project?.installed ?? []) {
    const selected = installedProgram(item.program);
    if (!selected) throw new Error("a registered supervisor needs bounded waits");
    const { parts, restart } = selected;
    if (declarations.has(parts.name)) throw new Error("duplicate program name");
    declarations.add(parts.name);
    const name = item.selection ?? parts.name;
    if (!name || !item.version || programs.has(name))
      throw new Error("ambiguous or missing program selection");
    programs.set(name, parts);
    selections.set(item.program, name);
    if (restart) policies.set(name, restart);
    versions.set(name, item.version);
  }
  const id = project ? Schema.decodeUnknownSync(Id)(ctx.id.name) : undefined;
  const settings = Option.getOrThrowWith(
    decodeSettings({ ...defaults, ...options.settings }),
    () => new Error(`RunnerObject: the settings do not read: ${JSON.stringify(options.settings)}`),
  );
  const target = options.ledger(env, place);
  const ledgerLayer = stub(target.namespace, target.name).pipe(
    Layer.provideMerge(Reader.layer(id ?? place)),
  );
  const context = Effect.runSync(
    Layer.buildWithScope(
      Layer.merge(
        project ? SupervisorLedger.layer.pipe(Layer.provideMerge(ledgerLayer)) : ledgerLayer,
        options.services?.(env) ?? Layer.empty,
      ),
      Scope.makeUnsafe(),
    ),
  );
  return makeRunner(project ? programs : byName, settings, {
    ...(id === undefined
      ? {}
      : { installed: { id, versions, policies, selections, runners: project?.runners } }),
    place,
    kv: ctx.storage.kv,
    alarm: alarmOf(ctx.storage),
    ledger: Context.get(context, RemoteLedger),
    parked: Context.get(context, ParkedWaits),
    reader: Context.get(context, Reader.Reader),
    services: context,
  });
};
const built = <Env>(options: Erased<Env>, ctx: cf.DurableObjectState, env: Env): Calls => {
  const runner = buildRunner(options, ctx, env);
  return {
    start: (call) =>
      Effect.runPromise(
        decodeStart(call).pipe(
          Effect.mapError(() => new Error("start: the call is not a start")),
          Effect.orDie,
          Effect.flatMap(runner.start),
          Effect.flatMap((answer) => Effect.orDie(encodeAnswer(answer))),
        ),
      ),
    woken: (call) => Effect.runPromise(runner.woken(call)),
    alarm: () => Effect.runPromise(runner.alarm),
  };
};

/**
 * The class an app extends, exports and binds as a SQLite Durable Object: `export class Runner extends RunnerObject({ programs: [counter],
 * ledger: (env) => ({ namespace: env.LEDGER, name: "workspace" }) }) {}`. Each object is one place, named by its object name, and builds its
 * stub of the Ledger, its reader and the app's services in its constructor, for its life. It runs every call in one wake under one lock and
 * keeps nothing in memory a later wake reads. A name that is no place, two programs of one name, a supervised program and settings that do not
 * read throw from the constructor, so the object refuses to start.
 *
 * @category constructors
 */
export const RunnerObject = <const Programs extends ReadonlyArray<AnyProgram>, Env = unknown>(
  options: RunnerOptions<Programs, Env>,
): RunnerClass<Env> => objectClass<Env, StartCall>((ctx, env) => built(options, ctx, env));

/** The args a program declares, or `never`. */
type ArgsOf<P> =
  P extends Program.Program<infer _N, infer A, infer _I, infer _O, infer _E, infer _R, infer _In>
    ? A
    : never;

/**
 * A start's spec: the process name, the program, and its args only and exactly when the program declares them.
 *
 * @category models
 */
export type StartSpec<P extends AnyProgram> = { readonly name: Name; readonly program: P } & ([
  ArgsOf<P>,
] extends [never]
  ? { readonly args?: never }
  : { readonly args: ArgsOf<P> });

/**
 * Starts a process in a runner object: encodes the args with the program's own schema, calls the object's `start`, and decodes its answer. A
 * call that did not get through fails `Unreachable`. An answer that does not decode fails `BadRow`. A declared program with invalid args
 * answers `not_started` before the runner is called.
 *
 * @category constructors
 */
export const start = <P extends AnyProgram>(
  runner: { readonly start: (call: StartCall) => PromiseLike<unknown> },
  spec: StartSpec<P>,
): Effect.Effect<StartAnswer, Unreachable | BadRow> =>
  Effect.gen(function* () {
    const parts = partsOf(spec.program);
    const supplied =
      parts.args === undefined && parts.checkArgs === undefined ? undefined : spec.args;
    const checked = parts.checkArgs?.(supplied, "args" in spec ? 1 : 0);
    if (checked !== undefined && Result.isFailure(checked)) {
      return { _tag: "not_started", reason: notStarted(Exit.fail(checked.failure)) };
    }
    const args =
      parts.args === undefined
        ? undefined
        : yield* Effect.orDie(
            Schema.encodeUnknownEffect(Schema.toCodecJson(parts.args))(supplied),
          ).pipe(
            // A program's args schema is erased in its parts; one that needs services is the app's to give, and none here does.
            Effect.updateContext((given: Context.Context<never>) => Context.merge(erased, given)),
          );
    const answer = yield* Effect.tryPromise({
      try: () =>
        runner.start({
          process: spec.name,
          program: parts.name,
          ...(args === undefined ? {} : { args }),
        }),
      catch: (error) => new Unreachable({ cause: Redacted.make(error) }),
    });

    return yield* Schema.decodeUnknownEffect(StartAnswer)(answer).pipe(
      Effect.mapError((error) => new BadRow({ cause: Redacted.make(error) })),
    );
  });

type RegisteredServices<R, Env> = [R] extends [never]
  ? { readonly services?: (env: Env) => Layer.Layer<never> }
  : { readonly services: (env: Env) => Layer.Layer<R> };

interface Installed {
  readonly program: Hosted;
  readonly version: string;
  readonly selection?: string;
}

/**
 * A project runner named by one saved process id. The installation and the project Ledger
 * come from the trusted host. Only a reference to an existing claim crosses the start call.
 *
 * @category constructors
 */
export const RegisteredRunnerObject = <const Items extends readonly Installed[], Env = unknown>(
  options: RegisteredServices<
    Exclude<RequirementsOf<Original<Items[number]["program"]>>, Process | Journal | Supervisor>,
    Env
  > & {
    readonly settings?: Partial<typeof Settings.Encoded>;
    readonly programs: Items;
    readonly runners?: (env: Env) => Project["runners"];
    readonly place: Place;
    readonly ledger: (env: Env) => LedgerOf;
  },
): RunnerClass<Env, typeof Reference.Encoded> =>
  objectClass<Env, typeof Reference.Encoded>((ctx, env) => {
    const runner = buildRunner(
      { ...options, programs: options.programs.map((item) => item.program) },
      ctx,
      env,
      { place: options.place, installed: options.programs, runners: options.runners?.(env) },
    );
    return {
      start: (call) =>
        Effect.runPromise(
          Schema.decodeUnknownEffect(Reference, { onExcessProperty: "error" })(call).pipe(
            Effect.flatMap(runner.register),
            Effect.flatMap(Schema.encodeEffect(RegisteredAnswer)),
          ),
        ),
      woken: (call) => Effect.runPromise(runner.woken(call)),
      alarm: () => Effect.runPromise(runner.alarm),
    };
  });
