// What a session is told before any prompt: the protocol's `systemPrompt`, at its opening and at each reopening (ticket 4442).
import { createHash } from "node:crypto";
import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import { Effect, Schema, Tracer } from "effect";

import { Agents, Session, TurnId, type Open } from "./index.ts";
import { memory, read, service } from "./Ledger.test-support.ts";
import * as Memory from "./memory.ts";
import { draw as base, handshake, layer, options, peer } from "./Peer.test-support.ts";

const draw = { ...base, brief: Schema.NonEmptyString };
const codec = Schema.fromJsonString(Session);
const end = { stopReason: "end_turn" };
/** What the protocol wants for a text that is put behind the harness's own instructions. */
const wire = (text: string) => ({ mode: "append", content: [{ type: "text", text }] });
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const init = (sessionCapabilities: object, more: object = {}) => ({
  protocolVersion: 1,
  agentCapabilities: { ...more, sessionCapabilities },
});
const takes = { systemPrompt: {} };
/** Each way to open a session again, and what a harness says to offer it. */
const ways = [
  ["session/resume", init({ ...takes, resume: {} })],
  ["session/load", init(takes, { loadSession: true })],
] as const;
const using = <A, E>(row: ReturnType<typeof peer>["row"], run: Effect.Effect<A, E, Agents>) =>
  run.pipe(Effect.provide(layer({ first: row })));
const told = (text: string | undefined) => (text === undefined ? {} : { systemPrompt: text });
/** A session as it is saved by a process that is gone now. */
const saved = (n: number, text: string | undefined) => {
  const p = peer(n, [init(takes), { sessionId: "remote-" + n }]);
  return using(
    p.row,
    Agents.use((a) => a.open({ ...options(n), ...told(text) })),
  ).pipe(Effect.map((session) => Schema.decodeSync(codec)(Schema.encodeSync(codec)(session))));
};

it.effect.prop(
  "B1 the harness gets the text with the session, before the first prompt, and the prompt does not hold it",
  draw,
  ({ n, text, brief }) =>
    Effect.gen(function* () {
      const input = options(n);
      const p = peer(n, [init(takes), { sessionId: "remote-" + n }, end]);
      const session = yield* using(
        p.row,
        Effect.gen(function* () {
          const a = yield* Agents;
          const { id } = yield* a.open({ ...input, systemPrompt: brief });
          yield* a.prompt(id, { text });
          return yield* a.session(id);
        }),
      );
      expect(p.calls.slice(1)).toStrictEqual([
        {
          method: "session/new",
          params: { cwd: input.folder, mcpServers: input.servers, systemPrompt: wire(brief) },
        },
        {
          method: "session/prompt",
          params: { sessionId: p.remote, prompt: [{ type: "text", text }] },
        },
      ]);
      expect(session.systemPromptHash).toBe(sha256(brief));
    }),
);

for (const [method, offers] of ways)
  it.effect.prop(
    "B2 a session that is opened again gets the same text again: " + method,
    draw,
    ({ n, brief }) =>
      Effect.gen(function* () {
        const { servers, folder } = options(n);
        const session = yield* saved(n, brief);
        const p = peer(n, [offers, {}]);
        const again = yield* using(
          p.row,
          Agents.use((a) => a.reopen(session, { servers, systemPrompt: brief })),
        );
        expect(again).toStrictEqual(session);
        expect(p.calls.slice(1)).toStrictEqual([
          {
            method,
            params: {
              cwd: folder,
              mcpServers: servers,
              systemPrompt: wire(brief),
              sessionId: session.remote,
            },
          },
        ]);
      }),
  );

/** What a harness says about the field, and whether the protocol counts that as taking a text. */
const offers = [
  [{}, false],
  [{ systemPrompt: null }, false],
  [{ systemPrompt: true }, false],
  [{ systemPrompt: {} }, true],
  [{ systemPrompt: { mode: null } }, true],
  [{ systemPrompt: { mode: { override: {} } } }, true],
] as const;
for (const [capabilities, can] of offers)
  it.effect.prop(
    "B3 a harness that does not say it takes a text is refused before any session, and only if there is one: " +
      JSON.stringify(capabilities),
    draw,
    ({ n, brief }) =>
      Effect.gen(function* () {
        for (const systemPrompt of [brief, undefined]) {
          const works = can || systemPrompt === undefined;
          const session = yield* saved(n, systemPrompt);
          for (const how of ["session/new", "session/resume"] as const) {
            const p = peer(n, [
              init({ resume: {}, ...capabilities }),
              { sessionId: session.remote },
            ]);
            const got = yield* using(
              p.row,
              Effect.gen(function* () {
                const a = yield* Agents;
                const given = { ...options(n), ...told(systemPrompt) };
                if (how === "session/new") return yield* a.open(given);
                return yield* a.reopen(session, given);
              }),
            ).pipe(Effect.result);
            if (works) expect(got._tag).toBe("Success");
            else
              expect(got).toMatchObject({
                _tag: "Failure",
                failure: { _tag: "SystemPromptUnsupported" },
              });
            expect(p.calls.map((call) => call.method)).toStrictEqual([
              "initialize",
              ...(works ? [how] : []),
            ]);
            expect(p.released).toHaveLength(1);
          }
        }
      }),
  );

it.effect.prop(
  "B4 a session is opened again only with the text it was opened with, or with none if it had none",
  draw,
  ({ n, brief }) =>
    Effect.gen(function* () {
      const other = brief + "!";
      for (const before of [brief, undefined]) {
        const session = yield* saved(n, before);
        for (const now of [brief, other, undefined]) {
          const p = peer(n, [init({ ...takes, resume: {} }), {}]);
          // The servers are the same, so nothing else can refuse it.
          const again: Pick<Open, "servers" | "systemPrompt"> = {
            servers: options(n).servers,
            ...told(now),
          };
          const got = yield* using(
            p.row,
            Agents.use((a) => a.reopen(session, again)),
          ).pipe(Effect.result);
          if (now === before) expect(got._tag).toBe("Success");
          else {
            expect(got).toMatchObject({
              _tag: "Failure",
              failure: { _tag: "SystemPromptDiffers" },
            });
            expect(p.started).toStrictEqual([]);
          }
        }
      }
    }),
);

it.effect.prop("B4 an empty text is refused before a harness starts", draw, ({ n }) =>
  Effect.gen(function* () {
    // A harness may open a session on it without a word, and the session would have no text.
    const p = peer(n, [init({ ...takes, resume: {} }), {}]);
    const session = yield* saved(n, undefined);
    const refused = yield* using(
      p.row,
      Agents.use((a) =>
        Effect.all([
          Effect.flip(a.open({ ...options(n), systemPrompt: "" })),
          Effect.flip(a.reopen(session, { ...options(n), systemPrompt: "" })),
        ]),
      ),
    );
    for (const error of refused)
      expect(error).toMatchObject({ _tag: "HarnessFailed", operation: "start" });
    expect(p.started).toStrictEqual([]);
  }),
);

it.effect.prop("B1 B2 the shipped scripted row takes a text too", draw, ({ n, text, brief }) =>
  Effect.gen(function* () {
    const input = { ...options(n), systemPrompt: brief };
    const row = Memory.row([{ reason: "end_turn", tokens: null }]);
    const session = yield* Agents.use((a) => a.open(input)).pipe(
      Effect.provide(layer({ first: row })),
    );
    const end = yield* Agents.use((a) =>
      Effect.andThen(a.reopen(session, input), a.prompt(session.id, { text })),
    ).pipe(Effect.provide(layer({ first: row })));
    expect(end.reason).toBe("end_turn");
  }),
);

it.effect.prop(
  "B1 only the hash of the text is saved, and no span and no failure holds the text",
  draw,
  ({ n, text, brief }) =>
    Effect.gen(function* () {
      const secret = "brief-" + n + ":" + brief;
      const input = { ...options(n), systemPrompt: secret };
      const spans: Tracer.NativeSpan[] = [];
      const tracer = Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options);
          spans.push(span);
          return span;
        },
      });
      const book = yield* memory();
      const accepts = init({ ...takes, resume: {} });
      const run = Effect.gen(function* () {
        const first = peer(n, [accepts, { sessionId: "remote-" + n }, end]);
        const { id } = yield* Effect.scoped(
          Effect.gen(function* () {
            const history = yield* service(book, first.row);
            const session = yield* history.open(input);
            yield* history.prompt(session.id, { id: TurnId.make("turn-" + n), text });
            return session;
          }),
        );
        const next = peer(n, [accepts, {}]);
        yield* Effect.scoped(
          Effect.flatMap(service(book, next.row), (history) => history.reopen(id, input)),
        );
        expect(next.calls.at(-1)).toMatchObject({
          method: "session/resume",
          params: { systemPrompt: wire(secret) },
        });
        const refusals = [];
        for (const [reply, given] of [
          [{ protocolVersion: 1 }, secret],
          ["reject", secret],
          [accepts, secret + "!"],
        ] as const) {
          const direct = Agents.use((a) =>
            Effect.flatMap(service(book, peer(n, [reply]).row), (history) =>
              Effect.all([
                Effect.exit(history.open({ ...input, systemPrompt: given })),
                Effect.exit(history.reopen(id, { ...input, systemPrompt: given })),
                Effect.exit(a.open({ ...input, systemPrompt: given })),
              ]),
            ),
          );
          refusals.push(yield* using(peer(n, [reply]).row, Effect.scoped(direct)));
        }
        return { refusals, rows: yield* read(book, id) };
      });
      const { refusals, rows } = yield* run.pipe(
        Effect.withTracerEnabled(true),
        Effect.provideService(Tracer.Tracer, tracer),
      );
      const all = inspect(
        {
          rows,
          refusals,
          spans: spans.map(({ name, status, attributes, events, links }) => ({
            name,
            status,
            attributes,
            events,
            links,
          })),
        },
        {
          depth: null,
          customInspect: false,
          showHidden: true,
          maxArrayLength: null,
          maxStringLength: null,
        },
      );
      expect(spans.length).toBeGreaterThan(5);
      const mark = "brief-" + n + ":";
      for (const form of [mark, Buffer.from(mark).toString("hex")]) expect(all).not.toContain(form);
      expect(all).toContain(sha256(secret));
    }),
);
