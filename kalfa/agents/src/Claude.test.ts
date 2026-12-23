import { readFileSync } from "node:fs";
import { setImmediate } from "node:timers/promises";

import type { SessionConfigOption } from "@agentclientprotocol/sdk";
import { expect, expectTypeOf, it } from "@effect/vitest";
import * as Claude from "@kalfa/agents/claude";
import * as Test from "@kalfa/agents/test";
import { Deferred, Duration, Effect, Fiber, PlatformError, Schema, Sink, Stream } from "effect";
import { ChildProcess } from "effect/process";

import { scripted } from "./Claude.test-support.ts";
import { Agents, type Harness } from "./index.ts";
import * as Memory from "./memory.ts";
import { draw as base, handshake, options, peer, reports, type Wire } from "./Peer.test-support.ts";

/** Any program with any arguments, as a setting may name one. */
const draw = { ...base, start: Schema.NonEmptyArray(Schema.String) };
interface Value {
  readonly n: number;
  readonly text: string;
  readonly start: typeof draw.start.Type | undefined;
}
/** The law holds for the row as it ships, and for the drawn command. */
const both =
  <E>(body: (value: Value) => Effect.Effect<void, E>) =>
  (value: Value) =>
    Effect.forEach([undefined, value.start], (start) => body({ ...value, start }), {
      discard: true,
    });

const VERSION = "0.109.1";
const FOLDER = `/opt/claude-agent-acp/${VERSION}`;
const SHIPPED = `${FOLDER}/node_modules/.bin/claude-agent-acp`;

it("C5 the row starts what the image ships, and the image is made of exact versions alone", () => {
  expect(Claude.command).toStrictEqual([SHIPPED]);
  const read = (name: string) =>
    readFileSync(new URL(`../claude/${name}`, import.meta.url), "utf8");
  // One instruction on one line, and no comment.
  const steps = read("Containerfile")
    .replaceAll(/\\\n\s*/g, "")
    .split("\n")
    .filter((line) => line !== "" && !line.startsWith("#"));
  const node =
    /^FROM docker\.io\/library\/node:\d+\.\d+\.\d+-trixie-slim@sha256:[0-9a-f]{64} AS (\w+)$/;
  const stages = steps.filter((line) => line.startsWith("FROM "));
  const name = node.exec(stages[0] ?? "")?.[1];
  expect(name).toBeDefined();
  // The last stage is the base the caller gives. Its digest is checked when a container is made.
  expect(stages.slice(1)).toStrictEqual(["FROM ${BASE}"]);
  expect(steps).toContain(`WORKDIR ${FOLDER}`);
  expect(steps.filter((line) => /\bnpm\b/.test(line))).toStrictEqual([
    "RUN npm ci --ignore-scripts --no-audit --no-fund",
  ]);
  expect(steps).toContain(`COPY --from=${name} ${FOLDER} ${FOLDER}`);

  // The page that says how to build it names this version and no other.
  const versions = read("README.md").match(/\b\d+\.\d+\.\d+\b/g);
  expect([...new Set(versions)]).toStrictEqual([VERSION]);

  const { dependencies } = JSON.parse(read("package.json"));
  expect(dependencies).toStrictEqual({ "@agentclientprotocol/claude-agent-acp": VERSION });
  const { packages } = JSON.parse(read("package-lock.json"));
  expect(packages["node_modules/@agentclientprotocol/claude-agent-acp"].version).toBe(VERSION);
  for (const [path, one] of Object.entries<{ version?: string; integrity?: string }>(packages)) {
    if (path === "") continue;
    expect(one.version, path).toMatch(/^\d+\.\d+\.\d+/);
    expect(one.integrity, path).toMatch(/^sha512-/);
  }
});

it.effect.prop(
  "C1 The public row is lazy and each open gets the pinned command and a dedicated scope",
  draw,
  both(({ n, text, start }) =>
    Effect.gen(function* () {
      expectTypeOf(Claude.row).toEqualTypeOf<(start?: readonly [string, ...string[]]) => Harness>();
      const [program, ...args] = start ?? [SHIPPED];
      const a = peer(n, [...handshake(n), { stopReason: "refusal" }]);
      const b = peer(n + 1, [...handshake(n + 1), { stopReason: "end_turn" }]);
      const first = { ...options(n, "claude"), folder: `/雪 '$(echo) & ${n}` };
      const second = options(n + 1, "claude");
      const { layer, commands } = scripted(start, (i) => [a, b][i]?.row);
      yield* Effect.gen(function* () {
        const agents = yield* Agents;
        expect(commands).toStrictEqual([]);
        const one = yield* agents.open(first);
        const two = yield* agents.open(second);
        expect(commands).toStrictEqual(
          [first, second].map(({ folder }) =>
            ChildProcess.make(program, args, {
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
  ),
);

const failed = (operation: string) => ({ _tag: "HarnessFailed", operation });
it.effect.prop(
  "C2 Failures end promptly, safely and with the right tag",
  draw,
  both(({ n, text, start }) => {
    const rejected = (code: number) =>
      peer(n, [{ protocolVersion: 1 }, (wire) => wire.reject(code)]);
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
    const { layer } = scripted(start, (i) =>
      i === cases.length ? broken.row : cases[i]?.[0]?.row,
    );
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
  }),
);

it.effect.prop(
  "C2 A buffered stdin error fails a pending prompt even while stdout stays open",
  draw,
  both(({ n, text, start }) => {
    const p = peer(n, [...handshake(n), "wait"]);
    const broken = Deferred.makeUnsafe<never, PlatformError.PlatformError>();
    // Like Node's drain loop, observe pipe errors even between accepted writes.
    const { layer } = scripted(
      start,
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
  }),
);

it.effect.prop(
  "C1 Closing a session interrupts its blocked write and releases the child",
  draw,
  both(({ n, text, start }) => {
    const p = peer(n, handshake(n));
    const writing = Deferred.makeUnsafe<void>();
    let block = false;
    let interrupted = false;
    const { layer } = scripted(
      start,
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
  }),
);

it.effect.prop(
  "C3 Prompt response counts survive the process boundary",
  draw,
  both(({ n, text, start }) => {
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
    }).pipe(Effect.provide(scripted(start, () => p.row).layer));
  }),
);

it.effect.prop(
  "C4 The shared suite runs through this row",
  draw,
  both(({ n, text, start }) => {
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
    }).pipe(Effect.provide(scripted(start, () => memory).layer));
  }),
);
