import { setImmediate } from "node:timers/promises";

import type { SessionConfigOption } from "@agentclientprotocol/sdk";
import { expect, expectTypeOf, it } from "@effect/vitest";
import * as Claude from "@kalfa/agents/claude";
import * as Test from "@kalfa/agents/test";
import { Deferred, Duration, Effect, Fiber, Layer, PlatformError, Sink, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { Agents, type Harness } from "./index.ts";
import * as Memory from "./memory.ts";
import { draw, handshake, options, peer, reports, type Wire } from "./Peer.test-support.ts";

type Stdin = ChildProcessSpawner.ChildProcessHandle["stdin"];

// Each spawn starts a fresh scripted peer in the scope the child would receive.
const scripted = (
  next: (index: number) => Harness | undefined,
  wrap: (sink: Stdin) => Stdin = (sink) => sink,
) => {
  const commands: ChildProcess.Command[] = [];
  const spawner = ChildProcessSpawner.make(
    Effect.fnUntraced(function* (command) {
      commands.push(command);
      const row = next(commands.length - 1);
      const failure = (cause: unknown) =>
        PlatformError.badArgument({ module: "child", method: "spawn", cause });
      if (!row || !ChildProcess.isStandardCommand(command)) return yield* failure(command);
      const { input, output } = yield* row.start(command.options.cwd ?? "").pipe(
        Effect.provideService(
          ChildProcessSpawner.ChildProcessSpawner,
          ChildProcessSpawner.make(() => Effect.die("unexpected nested spawn")),
        ),
        Effect.orDie,
      );
      const stdout = Stream.fromReadableStream({ evaluate: () => input, onError: failure });
      const stdin = command.options.stdin;
      return ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(commands.length),
        exitCode: Effect.never,
        exitStatus: Effect.never,
        isRunning: Effect.succeed(true),
        kill: () => Effect.void,
        stdin: wrap(
          Sink.fromWritableStream({
            evaluate: () => output,
            onError: failure,
            closeOnDone:
              typeof stdin !== "object" || !("endOnDone" in stdin) || stdin.endOnDone !== false,
          }),
        ),
        stdout,
        stderr: Stream.empty,
        all: stdout,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: Effect.succeed(Effect.void),
      });
    }),
  );
  const layer = Agents.layer({ claude: Claude.row() }).pipe(
    Layer.provide(Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner)),
  );
  return { commands, layer };
};

it.effect.prop(
  "C1 The public row is lazy and each open gets the pinned command and a dedicated scope",
  draw,
  ({ n, text }) =>
    Effect.gen(function* () {
      expectTypeOf(Claude.row).toEqualTypeOf<() => Harness>();
      const a = peer(n, [...handshake(n), { stopReason: "refusal" }]);
      const b = peer(n + 1, [...handshake(n + 1), { stopReason: "end_turn" }]);
      const first = { ...options(n, "claude"), folder: `/雪 '$(echo) & ${n}` };
      const second = options(n + 1, "claude");
      const { layer, commands } = scripted((i) => [a, b][i]?.row);
      yield* Effect.gen(function* () {
        const agents = yield* Agents;
        expect(commands).toStrictEqual([]);
        const one = yield* agents.open(first);
        const two = yield* agents.open(second);
        expect(commands).toStrictEqual(
          [first, second].map(({ folder }) =>
            ChildProcess.make("npx", ["--yes", "@agentclientprotocol/claude-agent-acp@0.109.1"], {
              cwd: folder,
              stdin: { stream: "pipe", endOnDone: false },
              stdout: "pipe",
              stderr: "ignore",
            }),
          ),
        );
        expect((yield* agents.prompt(one.id, { text })).reason).toBe("refusal");
        yield* agents.close(one.id);
        expect(a.released).toStrictEqual([first.folder]);
        expect(b.released).toStrictEqual([]);
        expect((yield* agents.prompt(two.id, { text: "b-" + text })).reason).toBe("end_turn");
      }).pipe(Effect.provide(layer));
      for (const [p, input, prompt] of [
        [a, first, text],
        [b, second, "b-" + text],
      ] as const) {
        expect(p.released).toStrictEqual([input.folder]);
        expect(p.calls).toStrictEqual([
          { method: "initialize", params: expect.objectContaining({ protocolVersion: 1 }) },
          { method: "session/new", params: { cwd: input.folder, mcpServers: input.servers } },
          {
            method: "session/prompt",
            params: { sessionId: p.remote, prompt: [{ type: "text", text: prompt }] },
          },
        ]);
      }
    }),
);

const failed = (operation: string) => ({ _tag: "HarnessFailed", operation });
it.effect.prop("C2 Failures end promptly, safely and with the right tag", draw, ({ n, text }) => {
  const rejected = (code: number) => peer(n, [{ protocolVersion: 1 }, (wire) => wire.reject(code)]);
  const cases = [
    [undefined, failed("start")],
    [peer(n, ["reject"]), failed("initialize")],
    [peer(n, ["eof"]), failed("initialize")],
    [rejected(-32000), { _tag: "SignedOut" }],
    [rejected(-32603), failed("open")],
  ] as const;
  const broken = peer(n, [
    ...handshake(n),
    () => {
      throw new Error(text);
    },
  ]);
  const { layer } = scripted((i) => (i === cases.length ? broken.row : cases[i]?.[0]?.row));
  const input = options(n, "claude");
  return Effect.gen(function* () {
    const agents = yield* Agents;
    for (const [p, expected] of cases) {
      const error = yield* Effect.flip(agents.open(input));
      expect({ ...error }).toStrictEqual(expected);
      expect(error.cause).toBeUndefined();
      if (p) expect(p.released).toStrictEqual([input.folder]);
    }
    const { id } = yield* agents.open(input);
    const error = yield* Effect.flip(agents.prompt(id, { text }));
    expect({ ...error }).toStrictEqual(failed("prompt"));
    expect(error.cause).toBeUndefined();
    expect(broken.calls.at(-1)?.method).toBe("session/prompt");
  }).pipe(Effect.provide(layer));
});

it.effect.prop(
  "C2 A buffered stdin error fails a pending prompt even while stdout stays open",
  draw,
  ({ n, text }) => {
    const p = peer(n, [...handshake(n), "wait"]);
    const broken = Deferred.makeUnsafe<never, PlatformError.PlatformError>();
    // Like Node's drain loop, observe pipe errors even between accepted writes.
    const { layer } = scripted(
      () => p.row,
      (sink) => Sink.make<Uint8Array>()(Stream.run(sink), Effect.raceFirst(Deferred.await(broken))),
    );
    return Effect.gen(function* () {
      const agents = yield* Agents;
      const { id } = yield* agents.open(options(n, "claude"));
      const prompt = yield* agents.prompt(id, { text }).pipe(Effect.flip, Effect.forkChild);
      yield* p.waiting;
      yield* Effect.promise(() => setImmediate());
      yield* Deferred.fail(
        broken,
        PlatformError.systemError({
          _tag: "Unknown",
          module: "child",
          method: "stdin",
          cause: new Error("EPIPE"),
        }),
      );
      expect({ ...(yield* Fiber.join(prompt)) }).toStrictEqual(failed("prompt"));
    }).pipe(Effect.provide(layer));
  },
);

it.effect.prop(
  "C1 Closing a session interrupts its blocked write and releases the child",
  draw,
  ({ n, text }) => {
    const p = peer(n, handshake(n));
    const writing = Deferred.makeUnsafe<void>();
    let block = false;
    let interrupted = false;
    const { layer } = scripted(
      () => p.row,
      (sink) =>
        Sink.mapInputEffect(sink, (bytes: Uint8Array) =>
          block
            ? Deferred.succeed(writing, undefined).pipe(
                Effect.andThen(Effect.never),
                Effect.onInterrupt(() =>
                  Effect.sync(() => {
                    interrupted = true;
                  }),
                ),
              )
            : Effect.succeed(bytes),
        ),
    );
    return Effect.gen(function* () {
      const agents = yield* Agents;
      const input = options(n, "claude");
      const { id } = yield* agents.open(input);
      block = true;
      const prompt = yield* agents.prompt(id, { text }).pipe(Effect.flip, Effect.forkChild);
      yield* Deferred.await(writing);
      expect(interrupted).toBe(false);
      yield* agents.close(id);
      expect(interrupted).toBe(true);
      expect(p.released).toStrictEqual([input.folder]);
      expect({ ...(yield* Fiber.join(prompt)) }).toStrictEqual(failed("prompt"));
    }).pipe(Effect.provide(layer));
  },
);

it.effect.prop("C3 Prompt response counts survive the process boundary", draw, ({ n, text }) => {
  const counts = { used: n + 3, size: n + 4 };
  const cases = [...reports(n), { fields: {}, tokens: null }];
  const p = peer(n, [
    ...handshake(n),
    ...cases.map(({ fields }) => (wire: Wire) => {
      wire.notify({ sessionUpdate: "usage_update", ...counts });
      wire.respond({ stopReason: "end_turn", ...fields });
    }),
    { stopReason: "end_turn", usage: { inputTokens: -n, outputTokens: n } },
  ]);
  return Effect.gen(function* () {
    const agents = yield* Agents;
    const { id } = yield* agents.open(options(n, "claude"));
    for (const { tokens } of cases) {
      const end = yield* agents.prompt(id, { text });
      expect(end.usage).toStrictEqual({ tokens });
      const session = yield* agents.session(id);
      expect(session.last).toStrictEqual(end);
      expect(session.usage).toStrictEqual({ ...counts, cost: null });
    }
    expect({ ...(yield* Effect.flip(agents.prompt(id, { text }))) }).toStrictEqual(
      failed("prompt"),
    );
  }).pipe(Effect.provide(scripted(() => p.row).layer));
});

it.effect.prop("C4 The shared suite runs through this row", draw, ({ n, text }) => {
  const choose = { model: "m-" + text, effort: "e-" + n };
  const subject: Test.Subject = {
    open: options(n, "claude"),
    choose,
    unavailable: { model: "missing-" + text, effort: "missing-" + n },
    permission: "ask-" + text,
    next: ["b-" + text, "c-" + text],
    within: Duration.millis(n + 1),
    timeout: Duration.millis(n),
  };
  const select = (category: string, value: string): SessionConfigOption => ({
    type: "select",
    category,
    id: category,
    name: category,
    currentValue: "initial-" + value,
    options: [value, "initial-" + value].map((value) => ({ value, name: value })),
  });
  const tokens = { input: n, output: n + 1, cached: 0 };
  const normal = { reason: "end_turn", tokens: null } as const;
  const memory = Memory.row(
    [
      {
        ...normal,
        request: {
          toolCall: { toolCallId: "call-" + n, title: text },
          options: [
            { kind: "allow_always", name: "Always", optionId: "always" },
            { kind: "allow_once", name: "Allow", optionId: "allow-once" },
            { kind: "reject_once", name: "Reject", optionId: "reject" },
          ],
        },
      },
      { ...normal, history: [subject.permission] },
      { ...normal, history: [subject.permission, subject.next[0]], tokens },
    ],
    { offers: [select("model", choose.model), select("thought_level", choose.effort)] },
  );
  return Effect.gen(function* () {
    const ends = yield* Test.suite(subject);
    expect(ends).toHaveLength(8);
    expect(ends[2]?.usage.tokens).toStrictEqual(tokens);
    expect(memory.prompts).toBe(8);
    expect(memory.outcomes).toStrictEqual([
      { outcome: "cancelled" },
      ...["allow-once", "reject", "allow-once", "reject", "reject"].map((optionId) => ({
        outcome: "selected",
        optionId,
      })),
    ]);
  }).pipe(Effect.provide(scripted(() => memory).layer));
});
