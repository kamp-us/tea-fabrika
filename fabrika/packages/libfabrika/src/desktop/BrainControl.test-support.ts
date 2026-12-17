// P19 fabrika/. Only outside facts live here. Every policy decision stays in BrainServiceManaged.
import { applyCell } from "@demlik/tea";
import { Machine } from "@demlik/tea/effect";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { BrainControl, BrainControlError, Command, Status } from "./BrainControl.ts";
import {
  BrainProbe,
  BrainProbeError,
  Unreachable,
  Foreign,
  Readiness,
  Children,
  Cleanup,
} from "./BrainProbe.ts";
import { BrainSpec } from "./BrainSpec.ts";

/** The key of each Msg, Cmd and answer these laws write or expect, made by a schema.
 *  A law hands over only the fields it reads, so a case holds the key alone. */
const Tag = Schema.TaggedUnion({
  observe: {},
});

export const spec = Schema.decodeSync(BrainSpec)({
  home: "/test/p19/home",
  executable: "/test/p19/Electron",
  args: ["/test/p19/brain.mjs"],
  url: "http://127.0.0.1:18787",
  build: "p19-test-build",
});

export const absent = Status.cases.absent.make({});

export const loaded = (value: BrainSpec = spec, pid: number | null = 81) =>
  Status.cases.loaded.make({
    executable: value.executable,
    args: value.args,
    home: value.home,
    configuration: value.build,
    pid,
  });

export const foreign = loaded(
  Schema.decodeSync(BrainSpec)({ ...spec, args: [...spec.args, "foreign"] }),
);

const World = Schema.Struct({
  job: Status,
  file: Schema.Literals(["absent", "matching", "foreign"]),
  listener: Schema.Literals(["waiting", "ready", "foreign"]),
  children: Schema.Literals(["alive", "gone"]),
});

type World = typeof World.Type;

const Msg = Schema.TaggedStruct("observe", { world: World });

const facts = Machine.make({
  model: World,
  msg: Msg,
  cmds: [],
  init: (saved) => [
    saved ?? { job: absent, file: "absent", listener: "waiting", children: "gone" },
    [],
  ],
  update: { observe: (_state, msg) => [msg.world, []] },
});

type Action = "inspect" | "install" | "start" | "stop" | "remove" | "ready" | "cleanup";

type Call = {
  readonly action: Action;
  readonly release: Effect.Effect<void>;
  readonly fail: (secret: string) => Effect.Effect<void>;
};

export const make = Effect.fn("BrainControlTest.make")(function* (initial: Partial<World> = {}) {
  let [world] = facts.init(null, {});

  const observe = (next: Partial<World>) =>
    Effect.sync(() => {
      [world] = applyCell(facts, world, {
        ...Tag.cases.observe.make({}),
        world: { ...world, ...next },
      });
    });

  yield* observe(initial);
  const calls: Array<Action> = [];
  const pending: Array<Call> = [];

  const invoke = Effect.fnUntraced(function* (action: Action) {
    const gate = yield* Deferred.make<void, BrainControlError>();
    yield* Effect.sync(() => {
      calls.push(action);
      pending.push({
        action,
        release: Deferred.succeed(gate, undefined).pipe(Effect.asVoid),
        fail: (secret: string) =>
          Deferred.fail(
            gate,
            BrainControlError.make({ reason: Command.make({ cause: secret }) }),
          ).pipe(Effect.asVoid),
      });
    });
    yield* Deferred.await(gate);
  });

  const control = Layer.succeed(BrainControl, {
    inspect: invoke("inspect").pipe(Effect.map(() => world.job)),
    install: invoke("install").pipe(Effect.andThen(observe({ file: "matching" }))),
    start: invoke("start"),
    stop: invoke("stop"),
    remove: invoke("remove").pipe(Effect.andThen(observe({ file: "absent" }))),
  });

  const probe = Layer.succeed(BrainProbe, {
    ready: invoke("ready").pipe(
      Effect.mapError((cause) => BrainProbeError.make({ reason: Unreachable.make({ cause }) })),
      Effect.andThen(() =>
        world.listener === "foreign"
          ? Effect.fail(
              BrainProbeError.make({ reason: Foreign.make({ cause: "foreign-listener" }) }),
            )
          : Effect.void,
      ),
      Effect.map(() =>
        world.listener === "ready"
          ? Readiness.cases.ready.make({})
          : Readiness.cases.waiting.make({}),
      ),
    ),
    cleanup: invoke("cleanup").pipe(
      Effect.mapBoth({
        onFailure: (cause) => BrainProbeError.make({ reason: Cleanup.make({ cause }) }),
        onSuccess: () =>
          world.children === "gone" && world.listener === "waiting"
            ? Children.cases.gone.make({})
            : Children.cases.waiting.make({}),
      }),
    ),
  });

  return {
    control,
    probe,
    calls,
    pending,
    observe,
    read: Effect.sync(() => world),
    take: Effect.sync(() => pending.shift()),
  };
});
