import { fileURLToPath } from "node:url";

import type { SessionConfigOption } from "@agentclientprotocol/sdk";
import { expect, it } from "@effect/vitest";
import { type Containers, type Guest, Refused } from "@kalfa/container";
import { Deferred, Effect, Fiber, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { scripted } from "./Claude.test-support.ts";
import { check, EFFORT, type Given, MODEL, NAME, TURNS } from "./ClaudeCheck.run.test-support.ts";
import { Agents, type Harness } from "./index.ts";
import * as Memory from "./memory.ts";
import { draw } from "./Peer.test-support.ts";
import * as Test from "./Test.ts";

const image = "kalfa-test:1@sha256:" + "a".repeat(64);
const ID = "claude-haiku-5-5";
const OTHER = "claude-opus-5-5";
const answers = `turn \\d+ of ${TURNS}: `;

/** What goes wrong, and at which prompt, counted over all sessions. */
interface Faults {
  readonly at?: number;
  readonly how?: "dies" | "refuses" | "changes" | "waits" | "says no model";
  /** Text that stands in every place the harness can put some, and that nobody may ever print. */
  readonly secret?: string;
  readonly code?: number;
  /** The one word the adapter may add to an error. */
  readonly kind?: string;
  readonly model?: "not offered" | "refused" | "ignored";
  readonly effort?: "not offered" | "refused";
  readonly mode?: { readonly option?: string; readonly current?: string };
}
type Frame = Record<string, any>;

/** The memory row as Claude Code's adapter: it names a mode, its version and the model that answers. */
const adapter = (n: number, faults: Faults = {}) => {
  const { at, how, secret = "", code = -32603, mode = { option: "default" } } = faults;
  const select = (id: string, category: string, currentValue: string, values: string[]) =>
    ({
      type: "select",
      id,
      category,
      name: secret + id,
      currentValue,
      options: values.map((value) => ({ value, name: secret + value })),
    }) satisfies SessionConfigOption;
  const ends = { reason: "end_turn", tokens: { input: n, output: n + 1, cached: 7 } } as const;
  const text = { type: "text", text: secret } as const;
  const row = Memory.row(
    [
      {
        ...ends,
        request: {
          toolCall: { toolCallId: "call" + secret, title: secret, rawInput: { secret } },
          options: [
            { kind: "allow_always", name: secret, optionId: "allow-with-updates" },
            { kind: "allow_once", name: secret, optionId: "allow-once" },
            { kind: "reject_once", name: secret, optionId: "reject" },
          ],
        },
        updates: [{ sessionUpdate: "agent_message_chunk", content: text }],
      },
      ...Array.from({ length: 20 }, () => ends),
    ],
    {
      offers: [
        ...(mode.option === undefined ? [] : [select("mode", "mode", mode.option, ["default"])]),
        select("model", "model", "opus", [
          "opus",
          ...(faults.model === "not offered" ? [] : [MODEL]),
        ]),
        select("effort", "thought_level", "high", [
          "high",
          ...(faults.effort === "not offered" ? [] : [EFFORT]),
        ]),
      ],
    },
  );
  const waiting = Deferred.makeUnsafe<void>();
  let prompts = 0;
  const start: Harness["start"] = Effect.fnUntraced(function* (folder) {
    const { input, output } = yield* row.start(folder);
    const writer = output.getWriter();
    const asked = new Map<unknown, string>();
    let reader!: ReadableStreamDefaultController<Uint8Array>;
    let ended = false;
    const send = (frame: Frame) => {
      if (!ended) reader.enqueue(new TextEncoder().encode(JSON.stringify(frame) + "\n"));
    };
    const alter = (frame: Frame): Frame => {
      const method = asked.get(frame["id"]);
      if (frame["method"] !== undefined || !method) return frame;
      const { result } = frame;
      if (method === "initialize")
        return {
          ...frame,
          result: {
            ...result,
            agentCapabilities: { ...result.agentCapabilities, auth: { status: {} } },
            agentInfo: { name: secret + "agent", version: secret ? secret + " 1" : "0.109.1" },
          },
        };
      if (method === "session/new" && mode.current !== undefined)
        return { ...frame, result: { ...result, modes: { currentModeId: mode.current } } };
      if (method === "session/set_config_option" && faults.model === "ignored")
        for (const option of result.configOptions)
          if (option.id === "model") option.currentValue = "opus";
      if (method === "session/prompt" && result?.usage) {
        result.usage.cachedWriteTokens = n + 2;
        result.usage.note = secret;
      }
      return frame;
    };
    // One line of JSON for each chunk, as the memory row writes them.
    const pump = async () => {
      for await (const bytes of input) send(alter(JSON.parse(new TextDecoder().decode(bytes))));
      if (!ended) reader.close();
      ended = true;
    };
    return {
      input: new ReadableStream<Uint8Array>({
        start: (controller) => {
          reader = controller;
          void pump().catch(() => {});
        },
      }),
      output: new WritableStream<Uint8Array>({
        write: async (bytes) => {
          const frame: Frame = JSON.parse(new TextDecoder().decode(bytes));
          const { id, method, params } = frame;
          const answer = (more: Frame) => send({ jsonrpc: "2.0", id, ...more });
          const error = {
            code,
            message: secret + "message",
            data: { errorKind: faults.kind ?? "overloaded", details: secret },
          };
          if (id !== undefined && method !== undefined) asked.set(id, method);
          if (method === "auth/status")
            return answer({
              result: { state: "authenticated", accounts: [{ label: secret, email: secret }] },
            });
          if (method === "session/set_config_option") {
            const fault = params.configId === "model" ? faults.model : faults.effort;
            if (fault === "refused") return answer({ error });
          }
          if (method === "session/prompt") {
            const here = ++prompts === at ? how : undefined;
            const { sessionId } = params;
            const model = here === "changes" ? OTHER : ID;
            // A name that cannot be printed ends the run at once, so a refused turn has to keep a real one.
            const _meta = { "_claude/model": secret && !how ? secret + " x" : model };
            if (here !== "says no model")
              send({
                jsonrpc: "2.0",
                method: "session/update",
                params: {
                  sessionId,
                  update: { sessionUpdate: "usage_update", used: n, size: n, _meta },
                },
              });
            if (here === "refuses") return answer({ error });
            if (here === "waits") {
              Deferred.doneUnsafe(waiting, Effect.void);
              return;
            }
            if (here === "dies") {
              ended = true;
              return reader.close();
            }
          }
          await writer.write(bytes);
        },
        close: () => writer.close(),
      }),
    };
  });
  return {
    row: { start },
    waiting: Deferred.await(waiting),
    get prompts() {
      return prompts;
    },
  };
};

/** What goes wrong with the container tool. */
interface Box {
  readonly stays?: boolean | "from the start";
  /** Why it cannot be removed. */
  readonly trouble?: Refused;
  /** When the tool finds neither a thing of ours nor the image, so an old container may be where it does not look. */
  readonly unsure?: "at the start" | "at the end" | undefined;
  /** Why it cannot be made. */
  readonly refuses?: Refused | undefined;
}
const failure = (detail: string) => new Refused({ reason: "failed", detail });
/** One name on a computer, where an earlier run left its container. */
const computer = (
  row: Harness,
  { stays = false, trouble = failure("volume ended with 1: no"), refuses, unsure }: Box = {},
) => {
  const { spawner, commands } = scripted(undefined, () => row);
  let there = true;
  /** It is there, in a folder where the tool does not look. */
  let hidden = false;
  let removals = 0;
  let open = 0;
  const reads: { readonly args: ReadonlyArray<string>; readonly stdin: string | undefined }[] = [];
  const containers = {
    find: () => Effect.sync(() => (there && !hidden ? [{ name: NAME, labels: {} }] : [])),
    make: ({ name }) =>
      Effect.suspend(() => {
        expect(name).toBe(NAME);
        expect(there, "what an earlier run left is still there").toBe(false);
        if (refuses) return refuses;
        there = true;
        return Effect.void;
      }),
    open: () =>
      Effect.acquireRelease(
        Effect.sync(() => {
          expect(there).toBe(true);
          open++;
          const read: Guest["read"] = (args, _limit, stdin) =>
            Effect.gen(function* () {
              const given = stdin
                ? new TextDecoder().decode(yield* Stream.mkUint8Array(stdin))
                : undefined;
              reads.push({ args, stdin: given });
              return new TextEncoder().encode("v26.15.1\n");
            });
          return { spawner, read } as Guest;
        }),
        () => Effect.sync(() => void open--),
      ),
    remove: () =>
      Effect.suspend(() => {
        expect(open, "removed while it is open").toBe(0);
        if (stays === "from the start" || (stays && removals > 0)) return trouble;
        removals++;
        hidden = unsure === (removals === 1 ? "at the start" : "at the end");
        if (hidden) return Effect.succeed("unsure" as const);
        there = false;
        return Effect.succeed("gone" as const);
      }),
    stop: () => Effect.die("nobody stops a container"),
    keep: () => Effect.die("nobody keeps a container"),
    kept: () => {
      throw new Error("nobody keeps a container");
    },
  } satisfies Containers;
  return { containers, commands, reads, left: () => there, removals: () => removals };
};

const LOGIN = '{"claudeAiOauth":{"some":"login"}}';
const start = (n: number, faults: Faults = {}, more: Partial<Given> & Box = {}) => {
  const harness = adapter(n, faults);
  const {
    stays = false,
    trouble = failure("volume ended with 1: no"),
    refuses,
    unsure,
    ...given
  } = more;
  const box = computer(harness.row, { stays, trouble, refuses, unsure });
  const lines: string[] = [];
  const run = check({
    containers: box.containers,
    image,
    login: LOGIN,
    say: (line) => void lines.push(line),
    ...given,
  });
  return {
    harness,
    box,
    run,
    said: () => lines.join("\n"),
    /** What was written of each turn, in order. */
    turns: () =>
      lines.filter((line) => new RegExp("^" + answers).test(line)).map((line) => line.slice(5)),
    last: () => lines.at(-1),
  };
};
type Run = ReturnType<typeof start>;
/** Every failed run says so last, counts its turns there, and leaves nothing. */
const failed = (run: Run, passed: boolean, turns: number) => {
  expect(passed, run.said()).toBe(false);
  expect(run.last()).toMatch(/^FAILED/);
  expect(run.last()).toContain(`${turns} of ${TURNS} turns`);
  expect(run.said()).not.toMatch(/^PASSED/m);
  expect(run.harness.prompts).toBe(turns);
  expect(run.box.left()).toBe(false);
};
const inputs = { ...draw, at: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: TURNS })) };

it.effect.prop("R0 a run that passes writes every turn and leaves nothing", inputs, ({ n }) =>
  Effect.gen(function* () {
    const run = start(n);
    expect(yield* run.run, run.said()).toBe(true);
    expect(run.last()).toMatch(/^PASSED/);
    expect(run.harness.prompts).toBe(TURNS);
    expect(run.said()).toContain("0.109.1");
    const turns = run.turns();
    expect(turns).toHaveLength(TURNS);
    for (const [index, line] of turns.entries()) {
      expect(line).toContain(`${index + 1} of ${TURNS}`);
      expect(line).toContain(ID);
      // The two follow-ups are the second and the third turn, and nothing else is asked without a permission request.
      expect(line).toContain(`${index === 1 || index === 2 ? 0 : 1} permission request`);
      expect(line).toContain(index === 0 ? "cancelled" : "end_turn");
      expect(line).toContain(`input ${n}, output ${n + 1}, cached read 7, cached write ${n + 2}`);
    }
    expect(run.box.left()).toBe(false);
    expect(run.box.removals()).toBe(2);
    // The login goes in over standard input alone, and nothing is written into the harness's settings.
    const { reads, commands } = run.box;
    expect(
      reads.filter(({ stdin }) => stdin !== undefined).map(({ stdin }) => stdin),
    ).toStrictEqual([LOGIN]);
    expect(JSON.stringify([reads.map(({ args }) => args), commands])).not.toContain("some");
    expect(JSON.stringify(reads)).not.toContain("settings");
  }),
);

/** Asks for more turns than there are, whatever becomes of each. */
const greedy =
  (sessions: number, extra: number, together: boolean): typeof Test.suite =>
  (subject) =>
    Effect.gen(function* () {
      const agents = yield* Agents;
      const concurrency = together ? "unbounded" : 1;
      const each = Math.ceil((TURNS + 1) / sessions) + extra;
      const times = (count: number) => Array.from({ length: count }, (_, i) => i);
      yield* Effect.forEach(
        times(sessions),
        () =>
          Effect.scoped(
            Effect.gen(function* () {
              const { id } = yield* agents.open({
                ...subject.open,
                ...subject.choose,
                permissions: { _tag: "reject" },
              });
              yield* Effect.forEach(
                times(each),
                (i) => Effect.exit(agents.prompt(id, { text: `${i}` })),
                { concurrency },
              );
            }),
          ).pipe(Effect.exit),
        { concurrency },
      );
      return [];
    });
it.effect.prop(
  "R1 the ninth turn never reaches the harness, and the run ends and says so",
  {
    ...inputs,
    sessions: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: TURNS + 1 })),
    extra: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })),
    together: Schema.Boolean,
  },
  ({ n, sessions, extra, together }) =>
    Effect.gen(function* () {
      const run = start(n, {}, { suite: greedy(sessions, extra, together) });
      failed(run, yield* run.run, TURNS);
      expect(run.said()).toContain("ninth turn");
    }),
);
it.effect.prop("R1 fewer turns than eight are no pass either", inputs, ({ n }) =>
  Effect.gen(function* () {
    const run = start(n, {}, { suite: () => Effect.succeed([]) });
    failed(run, yield* run.run, 0);
  }),
);

it.effect.prop("R2 a turn that never ends is no pass", inputs, ({ n, at }) =>
  Effect.gen(function* () {
    // It does not wait for its last prompt.
    const drops: typeof Test.suite = ({ open, choose }) =>
      Effect.gen(function* () {
        const agents = yield* Agents;
        const { id } = yield* agents.open({ ...open, ...choose, permissions: { _tag: "reject" } });
        for (let turn = 1; turn < at; turn++) yield* Effect.exit(agents.prompt(id, { text: "on" }));
        yield* Effect.forkDetach(agents.prompt(id, { text: "last" }));
        yield* run.harness.waiting;
        return [];
      }).pipe(Effect.orDie);
    const run: Run = start(n, { at, how: "waits" }, { suite: drops });
    failed(run, yield* run.run, at);
    expect(run.last()).toContain("a turn did not end");
    expect(run.turns()[at - 1]).toContain("not ended");
  }),
);
for (const how of ["dies", "refuses", "changes", "says no model"] as const) {
  it.effect.prop(
    "R2 a run that goes wrong half way has written every turn before, sends no later one and leaves nothing: " +
      how,
    { ...inputs, code: Schema.Int },
    ({ n, at, code }) =>
      Effect.gen(function* () {
        const run = start(n, { at, how, code });
        const passed = yield* run.run;
        failed(run, passed, how === "says no model" ? TURNS : at);
        const turns = run.turns();
        expect(turns).toHaveLength(how === "says no model" ? TURNS : at);
        for (const line of turns.slice(0, at - 1)) expect(line).toMatch(/cancelled|end_turn/);
        const wrong = turns[at - 1];
        if (how === "changes") {
          expect(wrong).toContain(OTHER);
          expect(run.last()).toContain(OTHER);
        }
        if (how === "refuses") {
          expect(wrong).toContain(`${code}`);
          expect(wrong).toContain("overloaded");
        }
        if (how === "dies" || how === "refuses") {
          expect(wrong).toContain(ID);
          // Which law it was, and the kind of its error.
          expect(run.said()).toMatch(/H[2-6] /);
          expect(run.said()).toContain(
            code === -32000 && how === "refuses" ? "SignedOut" : "HarnessFailed",
          );
        }
        if (how === "says no model") return expect(run.last()).toContain(`turn ${at}`);
        // The same where the suite passes over every failure and goes on.
        const stubborn = start(n, { at, how, code }, { suite: greedy(3, 0, false) });
        failed(stubborn, yield* stubborn.run, at);
        expect(stubborn.turns()).toHaveLength(at);
      }),
  );
}
it.effect.prop(
  "R2 an interrupted run leaves nothing and says how far it came",
  inputs,
  ({ n, at }) =>
    Effect.gen(function* () {
      const run = start(n, { at, how: "waits" });
      const running = yield* Effect.forkChild(run.run);
      yield* run.harness.waiting;
      yield* Fiber.interrupt(running);
      expect(run.turns()).toHaveLength(at);
      failed(run, false, at);
    }),
);
it.effect.prop(
  "R2 a container that stays fails the run, and the way to remove it is said",
  inputs,
  ({ n }) =>
    Effect.gen(function* () {
      const run = start(n, {}, { stays: true });
      expect(yield* run.run).toBe(false);
      expect(run.last()).toMatch(/^FAILED/);
      expect(run.said()).toContain(`delete --force ${NAME}`);

      // What an earlier run left may have a login on its volume too.
      const early = start(n, {}, { stays: "from the start" });
      expect(yield* early.run).toBe(false);
      expect(early.last()).toMatch(/^FAILED/);
      expect(early.said()).toContain("may hold a login");
      for (const kind of ["delete --force", "volume delete", "network delete"])
        expect(early.said()).toContain(`${kind} ${NAME}`);
      expect(early.harness.prompts).toBe(0);
    }),
);

it.effect.prop(
  "R3 nothing that anyone wrote, and nothing of the account, is printed",
  inputs,
  ({ n, at }) =>
    Effect.gen(function* () {
      const secret = `leaked${n}`;
      const login = JSON.stringify({ claudeAiOauth: { accessToken: secret, [secret]: secret } });
      const root = fileURLToPath(new URL("../../..", import.meta.url));
      const throws: typeof Test.suite = () => Effect.die(new Error(secret));
      const fails: typeof Test.suite = ({ open: { harness } }) =>
        Effect.fail(
          new Test.LawFailed({ harness, law: "H2", message: secret, cause: new Error(secret) }),
        );
      const foreign: typeof Test.suite = ({ open: { harness } }) =>
        Effect.fail(new Test.LawFailed({ harness, law: secret, message: secret }));
      let subject: Test.Subject | undefined;
      const reads: typeof Test.suite = (given) => {
        subject = given;
        return Test.suite(given);
      };
      for (const run of [
        start(n, { secret }, { login, suite: reads }),
        start(n, { secret, at, how: "refuses" }, { login }),
        start(n, { secret, at, how: "refuses", kind: secret + " x" }, { login }),
        start(n, { secret, model: "refused" }, { login }),
        start(n, { secret, model: "not offered" }, { login }),
        start(n, { secret, mode: { option: secret + " x" } }, { login }),
        start(n, {}, { login: secret }),
        start(n, {}, { login: "{" + secret }),
        start(n, {}, { login: JSON.stringify({ claudeAiOauth: secret }) }),
        start(n, {}, { login: JSON.stringify({ [secret]: { claudeAiOauth: {} } }) }),
        start(n, {}, { login: JSON.stringify({ claudeAiOauth: { [secret]: 1, expiresAt: n } }) }),
        start(n, {}, { login, suite: throws }),
        start(n, {}, { login, suite: fails }),
        start(n, {}, { login, suite: foreign }),
      ]) {
        expect(yield* run.run).toBe(false);
        expect(run.said()).not.toContain(secret);
        expect(run.said()).not.toContain(root);
        for (const text of [subject!.permission, ...subject!.next])
          expect(run.said()).not.toContain(text);
        // A run that was refused before it began has touched nothing.
        if (run.box.removals() === 0) expect(run.box.left()).toBe(true);
      }
    }),
);

/** Each way a refusal can hold words that are not the check's own, and what may be said of it. */
const refusals = (word: string): ReadonlyArray<readonly [Refused["reason"], string, string]> => [
  ["failed", `create ended with 1: ${word}`, "create ended with 1"],
  ["failed", `container list ended with 64: ${word}`, "container list ended with 64"],
  ["failed", "stop: took too long", "stop: took too long"],
  ["failed", "did not start", "did not start"],
  ["failed", word, ""],
  ["failed", `${word} ended with 1`, ""],
  ["failed", `${word}: took too long`, ""],
  ["failed", `its service is ${word}`, ""],
  ["failed", `ps: ${word}`, ""],
  ["missing", `/home/${word}/container: NotFound`, "did not start"],
  ["service", `the start ended with 1: ${word}`, "Run: container system start"],
  ["image", `${word}:1@sha256:${"a".repeat(64)}`, "image is not on this computer"],
  ["rules", `not loaded: ${word}`, "rules are not in place"],
  ["rights", `the agent's user may write to /${word}`, "rights in the container"],
  ["unproven", `listen EACCES: ${word}`, "would prove nothing"],
];
it.effect.prop(
  "R3 a refusal of the container is said in our own words alone, whatever it holds",
  { ...inputs, word: Schema.Literals(["leaked", "leaked by ada", "leaked ümit"]) },
  ({ n, word }) =>
    Effect.gen(function* () {
      for (const [reason, detail, said] of refusals(word)) {
        const error = new Refused({ reason, detail });
        for (const run of [
          start(n, {}, { refuses: error }),
          start(n, {}, { stays: true, trouble: error }),
          start(n, {}, { stays: "from the start", trouble: error }),
        ]) {
          expect(yield* run.run).toBe(false);
          expect(run.last()).toMatch(/^FAILED: .* turns were taken$/);
          expect(run.said()).not.toContain("leaked");
          expect(run.said()).toContain(said);
          expect(run.said()).not.toContain("..");
        }
      }
    }),
);
it.effect.prop(
  "R2 where nobody knows what an earlier run left, the check says so and names no way to remove it",
  { ...inputs, word: Schema.String },
  ({ n, word }) =>
    Effect.gen(function* () {
      for (const [reason, detail] of [
        ["missing", "container: NotFound"],
        ["service", "its data folder is not there"],
        ["failed", `container list ended with 1: ${word}`],
        ["failed", `its service is ${word}`],
        // Something else has the name, and nobody may be told to remove that.
        ["foreign", "a volume without our labels"],
      ] as const) {
        const trouble = new Refused({ reason, detail });
        const run = start(n, {}, { stays: "from the start", trouble });
        expect(yield* run.run).toBe(false);
        expect(run.last()).toMatch(/^FAILED/);
        expect(run.said()).toContain("not known whether an earlier run left something");
        expect(run.said()).not.toContain("delete");
      }
    }),
);

it.effect.prop(
  "R2 where the tool cannot tell whether the container is gone, the check never says that it is, and never passes",
  { ...inputs, how: Schema.Literals(["passes", "dies", "refuses", "changes", "says no model"]) },
  ({ n, at, how }) =>
    Effect.gen(function* () {
      const faults = how === "passes" ? {} : { at, how };
      const ends = [];
      for (const unsure of ["at the start", "at the end"] as const) {
        const run = start(n, faults, { unsure });
        expect(yield* run.run).toBe(false);
        expect(run.last()).toMatch(/^FAILED: .* of 8 turns were taken$/);
        expect(run.said()).toContain("not known");
        expect(run.said()).toContain("may hold a login");
        expect(run.said()).toContain("the container service runs over its usual data folder");
        expect(run.said()).not.toMatch(/^PASSED|removed, with/m);
        expect(run.said()).not.toContain("delete");
        ends.push(run);
      }
      const [early, late] = ends;
      // Nothing was made, and the image is what a person can do something about.
      expect(early!.last()).toContain("image is not on this computer");
      expect(early!.harness.prompts).toBe(0);
      expect(early!.box.reads).toStrictEqual([]);
      expect(early!.box.removals()).toBe(1);
      // What went wrong before that is still said.
      const usual = start(n, faults);
      expect(yield* usual.run).toBe(how === "passes");
      expect(late!.turns()).toStrictEqual(usual.turns());
      if (how !== "passes") {
        const why = usual.last()!.replace(/\. \d of 8.*$/, "");
        expect(late!.last()).toContain(why);
      }
    }),
);

it.effect.prop(
  "R4 a model that is missing, refused or another is three different ends",
  inputs,
  ({ n }) =>
    Effect.gen(function* () {
      const ends = new Set<string | undefined>();
      for (const [faults, words] of [
        [{ model: "not offered" }, `the account is not offered the model "${MODEL}"`],
        [{ model: "refused" }, `the harness did not take the model "${MODEL}"`],
        [{ effort: "not offered" }, `the effort "${EFFORT}"`],
        [{ effort: "refused" }, `the harness did not take the effort "${EFFORT}"`],
      ] as const) {
        const run = start(n, faults);
        failed(run, yield* run.run, 0);
        expect(run.last()).toContain(words);
        ends.add(run.last());
      }
      const ignored = start(n, { model: "ignored" });
      failed(ignored, yield* ignored.run, 0);
      expect(ignored.last()).toContain(`the harness did not take the model "${MODEL}"`);
      const other = start(n, { at: 1, how: "changes" });
      failed(other, yield* other.run, 1);
      ends.add(other.last());
      expect(ends.size).toBe(5);
    }),
);

it.effect.prop(
  "R5 a session that does not start in Manual ends the run before a turn",
  { ...inputs, mode: Schema.String },
  ({ n, mode }) =>
    Effect.gen(function* () {
      for (const said of ["option", "current"] as const) {
        const right = start(n, { mode: { [said]: "default" } });
        expect(yield* right.run, right.said()).toBe(true);
        expect(right.said()).toContain("mode default");
        for (const other of ["auto", "acceptEdits", "plan", "Default", mode]) {
          if (other === "default") continue;
          const run = start(n, { mode: { [said]: other } });
          failed(run, yield* run.run, 0);
          expect(run.last()).toContain("mode");
          if (other === "auto") expect(run.last()).toContain('"auto"');
        }
      }
      const silent = start(n, { mode: {} });
      failed(silent, yield* silent.run, 0);
      expect(silent.last()).toContain("mode");
    }),
);

const minutes = Schema.Int.check(Schema.isBetween({ minimum: -100_000, maximum: 100_000 }));
const values = Schema.Record(
  Schema.String,
  Schema.Union([
    Schema.String,
    Schema.Int,
    Schema.Boolean,
    Schema.Null,
    Schema.Array(Schema.String),
  ]),
);
it.effect.prop(
  "R6 the container gets only the part of the login that a turn needs",
  { ...inputs, values, others: values, refreshToken: Schema.String },
  ({ n, values, others, refreshToken }) =>
    Effect.gen(function* () {
      const { expiresAt: _, refreshToken: __, ...kept } = values;
      for (const end of [{}, { expiresAt: null }, { expiresAt: 30 * 60_000 }]) {
        const claudeAiOauth = { ...kept, ...end };
        const login = JSON.stringify({
          ...others,
          claudeAiOauth: { refreshToken, ...claudeAiOauth },
        });
        const run = start(n, {}, { login: ` ${login}\n`, suite: () => Effect.succeed([]) });
        failed(run, yield* run.run, 0);
        expect(run.said()).toContain("login: given, without its refresh token");
        const files = run.box.reads.filter(({ stdin }) => stdin !== undefined);
        expect(files.map(({ stdin }) => JSON.parse(stdin!))).toStrictEqual([
          JSON.parse(JSON.stringify({ claudeAiOauth })),
        ]);
      }
    }),
);
it.effect.prop(
  "R6 a login that ends within half an hour, or has another shape, starts nothing",
  { ...inputs, minutes, word: Schema.String },
  ({ n, minutes, word }) =>
    Effect.gen(function* () {
      const now = 1_700_000_000_000 + n;
      yield* TestClock.setTime(now);
      const suite: typeof Test.suite = () => Effect.succeed([]);
      const ending = (after: number) =>
        start(
          n,
          {},
          { login: JSON.stringify({ claudeAiOauth: { expiresAt: now + after } }), suite },
        );
      const half = 30 * 60_000;
      for (const after of [half - 1, half, minutes * 60_000]) {
        const run = ending(after);
        expect(yield* run.run).toBe(false);
        expect(run.box.removals() > 0).toBe(after >= half);
        if (after < half) expect(run.last()).toMatch(/^FAILED: .*30 minutes.* 0 of 8 turns/);
      }
      for (const other of [
        {},
        [],
        { claudeAiOauth: null },
        { claudeAiOauth: [] },
        { claudeAiOauth: word },
        { claudeAiOauth: { expiresAt: word } },
        { claudeAiOauth: { expiresAt: `${now * 2}` } },
        { claudeaioauth: {} },
      ]) {
        const run = start(n, {}, { login: JSON.stringify(other), suite });
        expect(yield* run.run).toBe(false);
        expect(run.last()).toMatch(/^FAILED: the login/);
        expect(run.box.removals(), JSON.stringify(other)).toBe(0);
      }
    }),
);

it.effect("R6 scenario: an image or a login that is not one starts nothing", () =>
  Effect.gen(function* () {
    for (const [given, word] of [
      [{ image: "kalfa-test:1" }, "image"],
      [{ login: "not json" }, "login"],
      [{ login: "7" }, "login"],
    ] as const) {
      const run = start(1, {}, given);
      expect(yield* run.run).toBe(false);
      expect(run.last()).toContain(word);
      expect(run.box.removals()).toBe(0);
    }
  }),
);
