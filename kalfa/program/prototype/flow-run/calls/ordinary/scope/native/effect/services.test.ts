// Research for #3764. Both listeners are real memory processes. No network, permission checks,
// production checker or Cloudflare runner. Capturing the host service here models a binding by name.
// It neither pins an actor id nor simulates an untrusted TypeScript sandbox.
import { expect, expectTypeOf, it } from "@effect/vitest";
import { Journal, Process, Program, Tool } from "@kalfa/program";
import { Context, Effect, Layer, Option, Ref, Schema, Stream } from "effect";

const Watch = Schema.TaggedStruct("watch", { request: Schema.Int });
type Watch = typeof Watch.Type;
type Name = typeof Process.Name.Type;
type NoProcess = typeof Process.NoProcess.Type;
const local = Process.Name.make("local");
const github = Process.Name.make("github");

class Changes extends Context.Service<
  Changes,
  {
    readonly watch: (body: Watch, key: Tool.Key) => Effect.Effect<void, NoProcess>;
  }
>()("research/Changes") {}

const watch = Tool.make("watch", {
  parameters: Watch,
  error: Process.NoProcess,
  execute: (body, key) => Effect.flatMap(Changes, (changes) => changes.watch(body, key)),
});

const regular = Program.make("regular").pipe(Program.inputs(Watch, (body) => watch(body)));

const direct = Program.make("direct").pipe(
  Program.inputs(Watch, (body) => Process.send(github, body)),
);

// serviceOption is a public Effect operation. The compiler sees no requirement for Process here.
const extra = Effect.fnUntraced(function* (body: Watch) {
  const available = yield* Effect.serviceOption(Process);
  if (Option.isSome(available)) {
    yield* available.value.send(github, body, { id: `extra-${body.request}` });
  }
});

const optional = Program.make("optional").pipe(Program.inputs(Watch, (body) => extra(body)));

const both = Program.make("both").pipe(
  Program.inputs(Watch, function* (body) {
    yield* watch(body);
    yield* extra(body);
  }),
);

it("the direct call needs Process, and optional lookup leaves the same R as omitting the call", () => {
  const one = regular()(Stream.empty);
  const two = both()(Stream.empty);
  const three = direct()(Stream.empty);
  const four = optional()(Stream.empty);
  expectTypeOf<Stream.Services<typeof one>>().toEqualTypeOf<Changes | Journal>();
  expectTypeOf<Stream.Services<typeof two>>().toEqualTypeOf<Changes | Journal>();
  expectTypeOf<Stream.Services<typeof three>>().toEqualTypeOf<Process | Journal>();
  expectTypeOf<Stream.Services<typeof four>>().toEqualTypeOf<Journal>();
  const start = Process.startChild({ name: Process.Name.make("child"), program: regular });
  expectTypeOf<Effect.Services<typeof start>>().toEqualTypeOf<Process | Journal | Changes>();
  const missing = Stream.runDrain(one).pipe(Effect.provide(Journal.layerMemory));
  expectTypeOf<Effect.Services<typeof missing>>().toEqualTypeOf<Changes>();
  expectTypeOf<typeof missing>().not.toMatchTypeOf<Effect.Effect<void>>();
});

it.effect(
  "one service per start routes the ordinary calls, ambient Process permits an extra send",
  () =>
    Effect.gen(function* () {
      const host = yield* Process;
      const received = yield* Ref.make<ReadonlyArray<string>>([]);
      const listener = (name: Name) =>
        Program.make("listener").pipe(
          Program.inputs(Watch, (body) =>
            Ref.update(received, (log) => [...log, `${name}-${body.request}`]),
          ),
        );
      for (const name of [github, local]) {
        const answer = yield* host.startChild(
          { name, program: listener(name) },
          { id: `start-${name}` },
        );
        expect(answer._tag).toBe("started");
      }

      const trial = Process.Name.make("trial");
      const normal = Process.Name.make("normal");
      const hardcoded = Process.Name.make("hardcoded");
      const doubled = Process.Name.make("doubled");
      const stripped = Process.Name.make("stripped");
      const undeclared = Process.Name.make("undeclared");
      const bind = (name: Name, program: typeof regular | typeof both, to: Name) =>
        host
          .startChild({ name, program }, { id: `start-${name}` })
          .pipe(
            Effect.provideService(
              Changes,
              Changes.of({ watch: (body, id) => host.send(to, body, { id }) }),
            ),
          );

      const starts = [
        yield* bind(trial, regular, local),
        yield* bind(normal, regular, github),
        yield* host.startChild({ name: hardcoded, program: direct }, { id: "start-hardcoded" }),
        yield* bind(doubled, both, local),
        // Keep the captured host inside the selected service. Hide it from optional lookup in the child.
        yield* bind(stripped, both, local).pipe(
          Effect.updateContext((ctx: Context.Context<Journal>) => Context.omit(Process)(ctx)),
        ),
        yield* host.startChild({ name: undeclared, program: optional }, { id: "start-undeclared" }),
      ];
      for (const answer of starts) expect(answer._tag).toBe("started");

      // Both ordinary callers are alive before either receives work.
      const requests = [
        [trial, 41],
        [normal, 42],
        [hardcoded, 43],
        [doubled, 44],
        [stripped, 45],
        [undeclared, 46],
      ] as const;
      for (const [name, request] of requests) {
        yield* host.send(name, Watch.make({ request }), { id: `send-${name}` });
      }
      // Drain the senders before ending either listener.
      for (const [name] of requests) yield* host.terminateChild(name, { id: `stop-${name}` });
      for (const name of [local, github]) yield* host.terminateChild(name, { id: `stop-${name}` });

      expect([...(yield* Ref.get(received))].sort()).toEqual([
        "github-42",
        "github-43",
        "github-44",
        "github-46",
        "local-41",
        "local-44",
        "local-45",
      ]);
    }).pipe(Effect.provide(Layer.merge(Process.layerMemory(), Journal.layerMemory))),
);
