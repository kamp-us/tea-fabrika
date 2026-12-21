import { RemoteLedger } from "@kalfa/ledger";
import { Journal, Program } from "@kalfa/program";
import {
  type Arbitrary,
  Array as Arr,
  Context,
  Effect,
  Layer,
  Match,
  Result,
  Schema,
  Stream,
} from "effect";

import { ID_CHARS, text, toCommit } from "./BuildHost.test-support.ts";
import { copyOf, sharedWorld } from "./CI.catchup.test-support.ts";
import { repeatSettings, repeatTexture, unlisted, watching } from "./CI.test-support.ts";
import { ask, withMicrotasks } from "./CI.world.test-support.ts";
import { CI } from "./index.ts";
import { MemoryBuildHost } from "./MemoryBuildHost.ts";
import { BuildRequests, layer, requestBuild, RequestBuild } from "./Program.ts";
import { startedValues } from "./Settings.test-support.ts";
import { toRequest } from "./Slots.test-support.ts";

type Params = typeof RequestBuild.parameters.Type;
export type Answer = typeof RequestBuild.answer.Type;
type Accepted = Parameters<Parameters<typeof layer>[0]>[0];
type Failure = typeof RequestBuild.error.Type;

// One read can see an empty ledger without losing the accepted build or changing other readers.
export const WithoutFacts = Context.Reference<boolean>("@kalfa/ci/test/WithoutFacts", {
  defaultValue: () => false,
});

export const draw = {
  texture: repeatTexture,
  delivery: text(ID_CHARS, 1, 220),
  long: text(ID_CHARS, 255, 255),
};

// Keep both a counted and an uncounted job, two valid classes, and a different commit the host lacks.
type Draw = {
  [K in keyof typeof draw]: (typeof draw)[K] extends Arbitrary.Arbitrary<infer A> ? A : never;
};

const setup = Effect.fnUntraced(function* ({ texture, long, delivery }: Draw) {
  const base = repeatSettings(texture);
  const raw = { ...base, slots: 2, jobs: base.jobs.map((job, i) => ({ ...job, counts: i === 0 })) };
  const values = yield* startedValues(raw);
  const commit = toCommit(texture.commits.slice(0, 40));
  const absent = toCommit((commit.startsWith("a") ? "b" : "a") + commit.slice(1));
  const klass = Arr.getUnsafe(raw.classes, 0);
  const names = raw.jobs.map((job) => job.name);
  const subset = ask(commit, klass, names.slice(0, 1));
  const first = { ask: ask(commit, klass), id: toRequest(texture.pool.slice(0, 1)) };
  const second = { ask: subset, id: toRequest(long) };
  const third = {
    ask: ask(commit, klass, names.toReversed()),
    id: toRequest("third:" + texture.pool),
  };
  const shared = yield* sharedWorld(values, [commit]);
  const ledger = Context.get(shared, RemoteLedger);
  const appends: string[] = [];
  const world = Context.add(
    shared,
    RemoteLedger,
    RemoteLedger.of({
      ...ledger,
      read: (...args) =>
        Stream.unwrap(
          Effect.map(WithoutFacts, (missing) => (missing ? Stream.empty : ledger.read(...args))),
        ),
      append: (stream, id, entry, options) =>
        Effect.gen(function* () {
          if (entry.type === "Requested")
            appends.push((yield* Effect.currentSpan.pipe(Effect.orDie)).traceId);
          return yield* ledger.append(stream, id, entry, options);
        }),
    }),
  );
  const answers: Answer[] = [];
  const requests: Params[] = [];
  const attempts: (typeof requestBuild.input.Type)[] = [];
  const accepted: Accepted[] = [];
  const finished: string[] = [];
  const trace = yield* watching;
  const journal = yield* Layer.build(Journal.layerMemory);
  const check = (data: Params) =>
    RequestBuild(data).pipe(
      Effect.andThen(
        Effect.sync(() => {
          finished.push(data.id);
        }),
      ),
    );
  let loseAnswer = false;
  const checked = (answer: Answer) =>
    Effect.sync(() => {
      if (loseAnswer) throw new Error("stop after admission");
      answers.push(answer);
    });
  const declaration = Program.make("landing", {
    args: {},
    outputs: {},
    events: {},
    startup: { actions: [] },
    inputs: {
      check: RequestBuild.parameters.annotate({ actions: ["request"] }),
      checked: RequestBuild.answer.annotate({ actions: [] }),
    },
    needs: [{ service: BuildRequests, contract: requestBuild }],
  });
  const description = Result.getOrThrow(Program.inspect(declaration));
  const implementation = Program.implement(declaration, { inputs: { check, checked } });
  const named = Result.getOrThrow(Program.bind({ declaration, implementation }));
  const Check = Schema.TaggedStruct("check", { data: RequestBuild.parameters });
  const callable = Program.make("callable").pipe(
    Program.inputs(Schema.Union([Check, RequestBuild.answer]), function* (input) {
      yield* Match.valueTags(input, { check: ({ data }) => check(data), tool_answer: checked });
    }),
  );

  // One new provider on every open. Only the journal and the CI facts carry the work over.
  const open = Effect.fnUntraced(function* (
    messages: ReadonlyArray<Params | Answer> = [],
    options: {
      readonly callable?: boolean;
      readonly cut?: boolean;
      readonly admitted?: boolean;
      readonly failure?: Failure;
    } = {},
  ) {
    loseAnswer = options.admitted === true;
    const ci = yield* CI.CI;
    const service = CI.CI.of({
      ...ci,
      request: (ask, id) => {
        requests.push({ ask, id });
        return options.failure === undefined ? ci.request(ask, id) : Effect.fail(options.failure);
      },
    });
    const provided = yield* Layer.build(
      layer((value) =>
        Effect.gen(function* () {
          accepted.push(value);
          if (options.cut) return yield* Effect.die("stop before registration returns");
        }),
      ),
    ).pipe(Effect.provideService(CI.CI, service));
    const provider = Context.get(provided, BuildRequests);
    const observed = BuildRequests.of({
      contract: provider.contract,
      call: (input) => {
        attempts.push(input);
        return provider.call(input);
      },
    });
    const offset = requests.length;
    const deliveryOf = (index: number) =>
      Program.DeliveryId.make("input:" + (offset + index) + ":" + delivery);
    const input = Stream.fromIterable(messages);
    const run = options.callable
      ? input.pipe(
          Stream.map((message) => ("ask" in message ? Check.make({ data: message }) : message)),
          callable(),
          Stream.runDrain,
        )
      : Stream.fromIterable(messages.entries()).pipe(
          Stream.map(([index, data]) =>
            "ask" in data
              ? Program.deliver({ _tag: "check", data } as const, { id: deliveryOf(index) })
              : ({ _tag: "checked", data } as const),
          ),
          named(),
          Stream.runDrain,
        );
    yield* run.pipe(
      Effect.provide(journal),
      Effect.provideService(BuildRequests, observed),
      Effect.withSpan("open", { root: true }),
      Effect.withTracer(trace.tracer),
    );
  });
  const live = <A, E, R>(work: Effect.Effect<A, E, R>) =>
    Effect.scoped(
      Effect.flatMap(copyOf(values, world), (context) => Effect.provide(work, context)),
    );
  return {
    first,
    second,
    third,
    names,
    absent,
    klass,
    other: Arr.getUnsafe(raw.classes, 1),
    unknown: unlisted(raw, texture),
    appends,
    answers,
    requests,
    attempts,
    accepted,
    finished,
    description,
    open,
    spans: trace.spans,
    memory: Context.get(shared, MemoryBuildHost),
    world,
    live,
  };
});

export const scene = <A, E, R>(
  data: Draw,
  law: (run: Effect.Success<ReturnType<typeof setup>>) => Effect.Effect<A, E, R>,
) =>
  Effect.scoped(
    Effect.flatMap(setup(data), (run) => law(run).pipe(Effect.provide(run.world))),
  ).pipe(withMicrotasks);
