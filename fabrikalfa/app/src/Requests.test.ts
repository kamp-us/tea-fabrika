// D1 to D9 and D12 of the plan for ticket 3912: a bot write's request id is spent by its first run. The same request again gets the first answer
// and sends nothing; a changed one is refused; and neither the contents nor the digest key shows anywhere. Each law sends through the Worker's
// real route, over a memory ledger with the real gate, and draws its own digest key. Every class the plan's Generators section names is drawn.
import { createHmac } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { type RemoteLedger, TooBig, Unreachable } from "@kalfa/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Deferred, Effect, Fiber, Predicate, Redacted, type Schema, Stream } from "effect";

import { TOKEN_ROUTE } from "./github-answers.test-support.ts";
import * as World from "./grant-world.test-support.ts";
import * as Law from "./laws.test-support.ts";
import {
  fileOf,
  HOLDING,
  type Input,
  inputOf,
  interrupted,
  type Kind,
  KINDS,
  privateOf,
  refusal,
  requestedOf,
  type Scene,
  scene,
  signed,
  stallAt,
  starts,
  world,
  writes,
} from "./Requests.test-support.ts";

const runs = (fast: number, full: number) => ({
  arbitrary: { runs: runsFor({ fast, full }), seed: Law.SEED },
});

/** Nothing left for GitHub: no token mint and no write, nor any read. */
const expectNothingSent = (run: World.Run, label: string) => {
  expect(run.seen, `${label}: nothing sent`).toEqual([]);
};

/** A stop as the route answers it: 503 and a body that reads, with no record in it. */
const expectStopped = (run: World.Run, label: string) => {
  expect(run.status, `${label}: ${run.body}`).toBe(503);
  expect(run.body, label).toBe(JSON.stringify({ records: [] }));
};

/** The types of the entries a later run added to a shared ledger. */
const added = (before: World.Run, after: World.Run) =>
  after.entries.slice(before.entries.length).map(({ type }) => type);

/** (b) Every way a first run answers, with its status. */
const FIRSTS = {
  applied: 200,
  denied: 403,
  "grant failed": 502,
  "no App key": 503,
  "refused by GitHub": 502,
  "lost reply": 502,
  held: 409,
  stopped: 503,
} as const;

type First = keyof typeof FIRSTS;

const firstsOf = (kind: Kind) =>
  (Object.keys(FIRSTS) as ReadonlyArray<First>).filter(
    (how) => how !== "held" || HOLDING.includes(kind),
  );

/** Sends `kind`'s ask for the first time over `ledger`, in a world that answers it `how`. */
const sendFirst = (
  drawn: Scene,
  kind: Kind,
  how: First,
  ledger: RemoteLedger["Service"],
): Effect.Effect<World.Run> =>
  Effect.gen(function* () {
    const request = signed(drawn, inputOf(drawn, kind));
    if (how === "held") {
      const earlier = yield* World.send(
        { ...world(drawn, kind, { write: "lost" }), ledger },
        signed(drawn, inputOf(drawn, kind, drawn.otherRequest)),
      );
      expect(earlier.status, `${kind}: the earlier write is lost`).toBe(502);
    }
    const setup = world(drawn, kind, {
      ...(how === "denied" ? { allowed: false } : {}),
      ...(how === "grant failed" ? { host: "token-403" } : {}),
      ...(how === "no App key" ? { appKey: "missing" } : {}),
      ...(how === "refused by GitHub" ? { write: "refused" } : {}),
      ...(how === "lost reply" ? { write: "lost" } : {}),
    });
    return yield* World.send(
      {
        ...setup,
        ledger,
        // The second append is the ask's first decision: the run stops there, after its request is kept.
        ...(how === "stopped" ? { breaks: { at: 2, as: "Unreachable" } } : {}),
      },
      request,
    );
  });

/** (c) The same JSON value with every object's keys in the reverse order; a list keeps its order. */
const reordered = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(reordered)
    : Predicate.isObject(value)
      ? Object.fromEntries(
          Object.entries(value)
            .toReversed()
            .map(([key, inner]) => [key, reordered(inner)]),
        )
      : value;

// Plants: treat `Same` as `First` (a second write leaves); leave `refused` out of `Answered` (held); digest the raw body text (the reordered
// body is refused); answer an empty 503 on a stop.
it.effect.prop(
  "D1 the same request again, its JSON keys in any order, answers the first run's status and body, whatever that was, sends nothing and keeps no second start",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      for (const kind of KINDS) {
        const input = inputOf(drawn, kind);
        for (const how of firstsOf(kind)) {
          const label = `${kind}, ${how}`;
          const ledger = yield* World.freshLedger;
          const first = yield* sendFirst(drawn, kind, how, ledger);
          expect(first.status, `${label}: ${first.body}`).toBe(FIRSTS[how]);
          expect(JSON.parse(first.body), label).toHaveProperty("records");
          for (const [order, body] of [
            ["same bytes", input],
            ["keys reordered", reordered(input)],
          ] as const) {
            // GitHub is well again and the asker holds every permission: only the kept answer explains what comes back.
            const again = yield* World.send({ ...world(drawn, kind), ledger }, signed(drawn, body));
            expect(again.status, `${label}, ${order}: ${again.body}`).toBe(first.status);
            expect(again.body, `${label}, ${order}`).toBe(first.body);
            expectNothingSent(again, `${label}, ${order}`);
            expect(starts(again), `${label}, ${order}`).toEqual(starts(first));
          }
        }
      }
    }),
  runs(3, 15),
);

/** (d) One field changed, each in turn, and (f) each written text swapped for one that looks the same. */
const changesOf = (drawn: Scene, kind: Kind): ReadonlyArray<readonly [string, Input]> => {
  const input = inputOf(drawn, kind);
  const elsewhere = drawn.repository === "o/r" ? "kamp-us/other" : "o/r";
  const on = { repository: drawn.repository, number: drawn.number };
  const alike = (field: string): ReadonlyArray<readonly [string, Input]> => {
    const text = String(input[field]);
    return [
      [`${field}: other words`, { ...input, [field]: `${text} and more` }],
      [
        `${field}: one accent as two code points`,
        { ...input, [field]: text.replace("\u00e9", "e\u0301") },
      ],
      [`${field}: a space at the end`, { ...input, [field]: `${text} ` }],
      [
        `${field}: a lone surrogate for U+FFFD`,
        { ...input, [field]: text.replace("\uFFFD", "\uD800") },
      ],
    ];
  };
  const target: ReadonlyArray<readonly [string, Input]> = [
    ["repository", { ...input, on: { ...on, repository: elsewhere } }],
    ["number", { ...input, on: { ...on, number: drawn.number + 1 } }],
  ];
  switch (kind) {
    case "comment":
      return [...target, ...alike("text")];
    case "close":
      return [...target, ...alike("note")];
    case "open": {
      const { description: _, ...bare } = input;
      return [
        ["repository", { ...input, repository: elsewhere }],
        ["source", { ...input, source: `Work/${drawn.word}-2` }],
        ["target", { ...input, target: `Main-${drawn.word}-2` }],
        ["description: absent", bare],
        ["description: empty", { ...input, description: "" }],
        ...alike("title"),
        ...alike("description"),
      ];
    }
    case "commit": {
      const branch = `fabrikalfa/try/${drawn.word}`;
      const parent = `a${drawn.hex.slice(0, 39)}`;
      const [path, gone] = [
        `private-path-${drawn.hex.slice(0, 16)}.txt`,
        `private-gone-${drawn.hex.slice(0, 16)}.txt`,
      ];
      const file = fileOf(drawn);
      const flipped = file.map((byte, at) => (at === file.length - 1 ? byte ^ 1 : byte));
      const asked = [path, file.toString("base64")];
      const removed = [gone, "absent"];
      const edit = (...changes: ReadonlyArray<Schema.Json>): Input => ({ ...input, changes });
      return [
        ["branch", { ...input, on: { _tag: "OnBranch", branch: `${branch}-2`, parent } }],
        [
          "parent",
          { ...input, on: { _tag: "OnBranch", branch, parent: `b${drawn.hex.slice(0, 39)}` } },
        ],
        ["file: one byte", edit([path, Buffer.from(flipped).toString("base64")], removed)],
        ["file: absent", edit([path, "absent"], removed)],
        ["path", edit(asked, [`${gone}.bak`, "absent"])],
        ["a change left out", edit(asked)],
        ...alike("message"),
      ];
    }
  }
};

/** (d) An open whose description is absent against one whose description is empty: GitHub gets the same request, the asker did not. */
const undescribed = (drawn: Scene): readonly [Input, Input] => {
  const { description: _, ...bare } = inputOf(drawn, "open");
  return [bare, { ...bare, description: "" }];
};

// Plants: digest the text alone (a changed target passes as a retry); digest the target alone (a changed text does); digest the field values with
// neither their names nor the tag (a comment and a close of the same words are one); normalize to NFC, trim, or encode without the JSON escape
// (each text that looks the same).
it.effect.prop(
  "D2 a request changed in any field, by the smallest change or into another ask on the same target, is refused under a used id: 409 request_changed, nothing sent and nothing kept",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const refused = (
        first: Input,
        kind: Kind,
        changes: ReadonlyArray<readonly [string, Input]>,
      ) =>
        Effect.gen(function* () {
          const ledger = yield* World.freshLedger;
          const sent = yield* World.send({ ...world(drawn, kind), ledger }, signed(drawn, first));
          expect(sent.status, `${kind}: ${sent.body}`).toBe(200);
          for (const [label, body] of changes) {
            const run = yield* World.send({ ...world(drawn, kind), ledger }, signed(drawn, body));
            expect(run.status, `${kind}, ${label}: ${run.body}`).toBe(409);
            expect(JSON.parse(run.body), `${kind}, ${label}`).toEqual(refusal("request_changed"));
            expectNothingSent(run, `${kind}, ${label}`);
            expect(added(sent, run), `${kind}, ${label}: nothing kept`).toEqual([]);
          }
        });
      for (const kind of KINDS) {
        // (e) Every other ask under the same id.
        const others = KINDS.filter((other) => other !== kind).map(
          (other) => [`as ${other}`, inputOf(drawn, other)] as const,
        );
        yield* refused(inputOf(drawn, kind), kind, [...changesOf(drawn, kind), ...others]);
      }
      // (e) The same words as a comment and as a close note, on the same number: only the ask differs.
      const { text, ...comment } = inputOf(drawn, "comment");
      yield* refused({ ...comment, text: text ?? "" }, "comment", [
        ["the same words as a close", { ...comment, _tag: "CloseChangeRequest", note: text ?? "" }],
      ]);
      const [absent, empty] = undescribed(drawn);
      yield* refused(absent, "open", [["description: empty for absent", empty]]);
      yield* refused(empty, "open", [["description: absent for empty", absent]]);
    }),
  runs(3, 12),
);

// Plants: fall back to a plain SHA-256 with no key; skip the comparison with no key; accept a key of any length (31 and 33 bytes write).
it.effect.prop(
  "D3 with a digest key that is absent, no text, not base64 or not 32 bytes, every bot write answers 503 no_digest_key, keeps nothing and sends nothing, and a bare grant still answers 200; a key with a line end after it is the same key",
  { drawn: scene, short: Law.base64Of(31), long: Law.base64Of(33) },
  ({ drawn, short, long }) =>
    Effect.gen(function* () {
      const bare = signed(drawn, { repository: drawn.repository, actions: ["comment"] });
      for (const [label, value] of [
        ["absent", undefined],
        ["empty", ""],
        ["a number", 32],
        ["an object", { key: drawn.key }],
        ["not base64", `${drawn.key.slice(0, 40)}%%%%`],
        ["cut short", drawn.key.slice(0, 41)],
        ["31 bytes", short],
        ["33 bytes", long],
      ] as const) {
        const options = { digestKey: { value } };
        for (const kind of KINDS) {
          const run = yield* World.send(
            world(drawn, kind, options),
            signed(drawn, inputOf(drawn, kind)),
          );
          expect(run.status, `${kind}, ${label}`).toBe(503);
          expect(JSON.parse(run.body), `${kind}, ${label}`).toEqual({ reason: "no_digest_key" });
          expect(run.entries, `${kind}, ${label}`).toEqual([]);
          expectNothingSent(run, `${kind}, ${label}`);
        }
        const granted = yield* World.send(world(drawn, "comment", options), bare);
        expect(granted.status, `a bare grant, ${label}`).toBe(200);
      }
      const ledger = yield* World.freshLedger;
      const request = signed(drawn, inputOf(drawn, "comment"));
      const first = yield* World.send({ ...world(drawn, "comment"), ledger }, request);
      expect(first.status, "32 bytes").toBe(200);
      const again = yield* World.send(
        { ...world(drawn, "comment", { digestKey: { value: `${drawn.key}\n` } }), ledger },
        request,
      );
      expect([again.status, again.body], "a line end").toEqual([200, first.body]);
      expectNothingSent(again, "a line end");
    }),
  runs(3, 10),
);

/** The digest as the plan states it, from Node's own HMAC. */
const nodeDigest = (key: string, asker: string, input: Input) =>
  createHmac("sha256", Buffer.from(key, "base64"))
    .update(JSON.stringify(["fabrikalfa bot write 1", asker, input]))
    .digest("hex");

// Plants: a constant key; leave the asker or the request id out of the digest's input.
it.effect.prop(
  "D4 a request's digest is HMAC-SHA-256 of its asker and its whole ask under the Worker's key, the same on its Requested and its start; another key, asker or request id gives another; a retry after the key changed is refused and sends nothing",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      for (const kind of KINDS) {
        const input = inputOf(drawn, kind);
        const other = inputOf(drawn, kind, drawn.otherRequest);
        const digests: Array<string> = [];
        for (const [key, from, body] of [
          [drawn.key, "first", input],
          [drawn.otherKey, "first", input],
          [drawn.key, "other", input],
          [drawn.key, "first", other],
        ] as const) {
          const asker = from === "first" ? drawn.name : drawn.other;
          const run = yield* World.send(
            world(drawn, kind, { digestKey: { value: key } }),
            signed(drawn, body, from),
          );
          expect(run.status, `${kind}: ${run.body}`).toBe(200);
          const request = String(body["request"]);
          const { digest } = requestedOf(run, asker, request);
          expect(digest, kind).toBe(nodeDigest(key, asker, body));
          expect(starts(run).map(({ body: start }) => start)).toEqual(
            starts(run).map(() => expect.objectContaining({ request: { id: request, digest } })),
          );
          digests.push(digest);
        }
        expect(new Set(digests).size, `${kind}: four digests`).toBe(4);

        const ledger = yield* World.freshLedger;
        const first = yield* World.send({ ...world(drawn, kind), ledger }, signed(drawn, input));
        expect(first.status).toBe(200);
        const rekeyed = yield* World.send(
          { ...world(drawn, kind, { digestKey: { value: drawn.otherKey } }), ledger },
          signed(drawn, input),
        );
        expect(rekeyed.status, `${kind}, another key`).toBe(409);
        expect(JSON.parse(rekeyed.body)).toEqual(refusal("request_changed"));
        expectNothingSent(rekeyed, `${kind}, another key`);
      }
    }),
  runs(3, 20),
);

const FIXED: Scene = {
  name: "owner",
  other: "visitor",
  bearer: "0".repeat(64),
  otherBearer: "1".repeat(64),
  token: "2".repeat(64),
  hex: "3".repeat(64),
  key: Buffer.alloc(32, 7).toString("base64"),
  otherKey: Buffer.alloc(32, 8).toString("base64"),
  repository: "kamp-us/tea-fabrika",
  number: 2411,
  word: "help",
  request: "01JFM3Z7Q8-help-link",
  otherRequest: "r2",
};

// Plant: reorder a schema's fields, such as `text` before `on` (the comment's digest changes).
it.effect(
  "format: the digest of one fixed ask of each kind, asker and key, so a change to what is digested is seen",
  () =>
    Effect.gen(function* () {
      const digests: Array<readonly [Kind, string]> = [];
      for (const kind of KINDS) {
        const run = yield* World.send(world(FIXED, kind), signed(FIXED, inputOf(FIXED, kind)));
        expect(run.status, `${kind}: ${run.body}`).toBe(200);
        digests.push([kind, requestedOf(run, FIXED.name, FIXED.request).digest]);
      }
      expect(Object.fromEntries(digests)).toEqual({
        comment: "c23a9a29df0bcbb72a5f5ed52d0d50f13e952397f16694dfd3f2e47aec2fda6a",
        open: "a5bf539d8181e5cffb2917d34c7cf6c6fc95132f966baa8a9238c33a3fd5f297",
        close: "62ef183c695535874299f69bc3dc7a72eeae1a52e1d7c9c2643bbe94a87936a3",
        commit: "559ef3953282a0e4320b6852f9bfb5b2c46af0f2588f3f9322470988e7415bad",
      });
    }),
);

// Plants: draw an id when none came (the write leaves); accept any text as an id.
it.effect.prop(
  "D5 a bot write with no request id answers 400 no_request_id, and one whose id is no ledger id 400, for all four asks: nothing kept and nothing sent; an id of 1 or 255 characters is taken",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      for (const kind of KINDS) {
        const { request: _, ...without } = inputOf(drawn, kind);
        const none = yield* World.send(world(drawn, kind), signed(drawn, without));
        expect(none.status, kind).toBe(400);
        expect(JSON.parse(none.body), kind).toEqual({ reason: "no_request_id" });
        expect(none.entries, kind).toEqual([]);
        expectNothingSent(none, kind);
        for (const [label, request] of [
          ["empty", ""],
          ["256 characters", "r".repeat(256)],
          ["a space", `${drawn.word} 1`],
          ["a slash", `${drawn.word}/1`],
          ["a letter outside ASCII", `${drawn.word}\u00e9`],
          ["a line end", `${drawn.word}\n`],
          ["a number", drawn.number],
          ["null", null],
        ] as const) {
          const run = yield* World.send(world(drawn, kind), signed(drawn, { ...without, request }));
          expect(run.status, `${kind}, ${label}`).toBe(400);
          expect(run.entries, `${kind}, ${label}`).toEqual([]);
          expectNothingSent(run, `${kind}, ${label}`);
        }
        for (const length of [1, 255]) {
          const run = yield* World.send(
            world(drawn, kind),
            signed(drawn, { ...without, request: "r".repeat(length) }),
          );
          expect(run.status, `${kind}, ${length} characters: ${run.body}`).toBe(200);
        }
      }
    }),
  runs(3, 10),
);

// Plant: leave the asker out of the request's stream name (the second asker is refused).
it.effect.prop(
  "D6 two askers who send the same contents under one id have a request each: both are sent",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      for (const kind of KINDS) {
        const ledger = yield* World.freshLedger;
        for (const from of ["first", "other"] as const) {
          const run = yield* World.send(
            { ...world(drawn, kind), ledger },
            signed(drawn, inputOf(drawn, kind), from),
          );
          expect(run.status, `${kind}, ${from}: ${run.body}`).toBe(200);
          expect(writes(run).length, `${kind}, ${from}`).toBeGreaterThan(0);
        }
      }
    }),
  runs(3, 20),
);

/** Fails the appends of `type` that `fails` picks by their number from 1: before keeping, after keeping, or as too big. */
const failing =
  (type: string, how: "Unreachable" | "TooBig" | "LostReply", fails: (n: number) => boolean) =>
  (inner: RemoteLedger["Service"]) => {
    let tries = 0;
    return Effect.succeed({
      ...inner,
      append: (stream, id, value, placement) =>
        Effect.suspend(() => {
          const append = inner.append(stream, id, value, placement);
          if (value.type !== type || !fails(++tries)) return append;
          if (how === "TooBig") return Effect.fail(new TooBig({ limit: 1, bytes: 2 }));
          const lost = Effect.fail(new Unreachable({ cause: Redacted.make("synthetic fault") }));
          return how === "LostReply" ? Effect.andThen(append, lost) : lost;
        }),
    } satisfies RemoteLedger["Service"]);
  };

/** Holds the append of `Answered` until `release`, telling `stalled` that the run has ended and its answer is on its way. */
const answerHeld =
  (stalled: Deferred.Deferred<void>, release: Deferred.Deferred<void>) =>
  (inner: RemoteLedger["Service"]) =>
    Effect.succeed({
      ...inner,
      append: (stream, id, value, placement) => {
        const append = inner.append(stream, id, value, placement);
        return value.type === "Answered"
          ? Deferred.succeed(stalled, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.andThen(append),
            )
          : append;
      },
    } satisfies RemoteLedger["Service"]);

/** Fails every read of a request's stream; every append still lands. */
const requestsUnread = (inner: RemoteLedger["Service"]) =>
  Effect.succeed({
    ...inner,
    read: (stream, ...rest) =>
      stream.startsWith("fabrikalfa/requests/")
        ? Stream.fail(new Unreachable({ cause: Redacted.make("synthetic fault") }))
        : inner.read(stream, ...rest),
  } satisfies RemoteLedger["Service"]);

// Plants: run the request again when no answer is kept (a second write leaves); answer 503 when `Answered` is not kept; try `Answered` once
// only (a retry finds no answer); take the mask off the first run (an interrupt loses its answer).
it.effect.prop(
  "D7 a retry whose first run kept no answer, stopped at the grant or at the write, or whose answer could not be kept, or that still runs, is 409 request_unanswered with the first ask's id and sends nothing; the first caller still gets the true answer; an answer kept on the second try, or while its caller is interrupted, is the one a retry gets",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      for (const kind of KINDS) {
        const request = signed(drawn, inputOf(drawn, kind));
        const expectUnanswered = (
          first: World.Run,
          ledger: RemoteLedger["Service"],
          label: string,
        ) =>
          Effect.gen(function* () {
            const { ask } = requestedOf(first, drawn.name, drawn.request);
            const again = yield* World.send({ ...world(drawn, kind), ledger }, request);
            expect(again.status, `${kind}, ${label}: ${again.body}`).toBe(409);
            expect(JSON.parse(again.body), `${kind}, ${label}`).toEqual(
              refusal("request_unanswered", { ask }),
            );
            expectNothingSent(again, `${kind}, ${label}`);
            expect(starts(again), `${kind}, ${label}`).toEqual(starts(first));
          });

        for (const at of ["grant", "write"] as const) {
          const ledger = yield* World.freshLedger;
          const stopped = yield* interrupted({ ...world(drawn, kind), ledger }, request, at);
          expect(stopped.seen.map(({ route }) => route)).toContain(TOKEN_ROUTE);
          yield* expectUnanswered(stopped, ledger, `stopped at the ${at}`);
        }

        const ledger = yield* World.freshLedger;
        const unkept = yield* World.send(
          {
            ...world(drawn, kind),
            ledger,
            mapLedger: failing("Answered", "Unreachable", () => true),
          },
          request,
        );
        expect(unkept.status, `${kind}, no answer kept: ${unkept.body}`).toBe(200);
        expect(JSON.parse(unkept.body).records.length).toBeGreaterThan(0);
        yield* expectUnanswered(unkept, ledger, "no answer kept");

        for (const how of ["Unreachable", "LostReply"] as const) {
          const label = `${kind}, the answer's first try: ${how}`;
          const secondTry = yield* World.freshLedger;
          const answered = yield* World.send(
            {
              ...world(drawn, kind),
              ledger: secondTry,
              mapLedger: failing("Answered", how, (n) => n === 1),
            },
            request,
          );
          expect(answered.status, `${label}: ${answered.body}`).toBe(200);
          const again = yield* World.send({ ...world(drawn, kind), ledger: secondTry }, request);
          expect([again.status, again.body], label).toEqual([200, answered.body]);
          expectNothingSent(again, label);
        }

        // The run is over and its answer is being kept when its caller goes away.
        const left = yield* World.freshLedger;
        const answering = yield* Deferred.make<void>();
        const go = yield* Deferred.make<void>();
        const gone = yield* World.within(
          { ...world(drawn, kind), ledger: left, mapLedger: answerHeld(answering, go) },
          () =>
            Effect.gen(function* () {
              const asking = yield* Effect.forkChild(World.requestIn(request));
              yield* Effect.raceFirst(
                Deferred.await(answering),
                Effect.asVoid(Fiber.await(asking)),
              );
              const stopping = yield* Effect.forkChild(Fiber.interrupt(asking), {
                startImmediately: true,
              });
              yield* Deferred.succeed(go, undefined);
              yield* Fiber.join(stopping);
            }),
          () => Effect.succeed({ status: 0, headers: [], body: "", failures: [] }),
        );
        expect(writes(gone).length, `${kind}, interrupted while kept`).toBeGreaterThan(0);
        const { ask: goneAsk } = requestedOf(gone, drawn.name, drawn.request);
        const back = yield* World.send({ ...world(drawn, kind), ledger: left }, request);
        expect(back.status, `${kind}, interrupted while kept: ${back.body}`).toBe(200);
        const kept = JSON.parse(back.body).records;
        expect(kept.length, `${kind}, interrupted while kept`).toBeGreaterThan(0);
        expect(kept, `${kind}, interrupted while kept`).toEqual(
          kept.map(() => expect.objectContaining({ ask: goneAsk })),
        );
        expectNothingSent(back, `${kind}, interrupted while kept`);

        // Two sends at once: the first is held while GitHub has its write, and the second comes in.
        const shared = yield* World.freshLedger;
        const stalled = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const both = yield* World.within(
          {
            ...world(drawn, kind),
            ledger: shared,
            mapClient: stallAt("write", stalled, Deferred.await(release)),
          },
          () =>
            Effect.gen(function* () {
              const first = yield* Effect.forkChild(World.requestIn(request));
              yield* Effect.raceFirst(Deferred.await(stalled), Effect.asVoid(Fiber.await(first)));
              const second = yield* World.requestIn(request);
              yield* Deferred.succeed(release, undefined);
              return [yield* Fiber.join(first), second, yield* World.requestIn(request)];
            }),
          (replies) =>
            Effect.map(Effect.forEach(replies, World.responseOf), (all) => ({
              status: 0,
              headers: [],
              body: JSON.stringify(all.map(({ status, body }) => [status, body])),
              failures: [],
            })),
        );
        const [first, second, third] = JSON.parse(both.body);
        const { ask } = requestedOf(both, drawn.name, drawn.request);
        expect(first[0], `${kind}, at once`).toBe(200);
        expect([second[0], JSON.parse(second[1])], `${kind}, at once`).toEqual([
          409,
          refusal("request_unanswered", { ask }),
        ]);
        expect(third, `${kind}, once the first has answered`).toEqual(first);
        expect(
          both.seen.filter(({ route }) => route === TOKEN_ROUTE),
          `${kind}, at once: one run`,
        ).toHaveLength(1);
      }
    }),
  runs(3, 10),
);

// Plants: go on after a failed append (the unreachable class writes); draw a fresh ask id for the second try (the lost reply class is no longer
// its own first); take a failed read of a used id's stream as its first send (the run starts again); answer an empty 503 on a stop.
it.effect.prop(
  "D8 a request that cannot be kept answers 503, sends nothing and leaves its id unspent; one kept on the second try, or kept with its reply lost, goes ahead and writes once; a used id whose stream cannot be read answers 503, sends nothing and keeps nothing",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      for (const kind of KINDS) {
        const request = signed(drawn, inputOf(drawn, kind));
        const control = yield* World.send(world(drawn, kind), request);
        for (const [label, how, fails, kept] of [
          ["fails once", "Unreachable", (n: number) => n === 1, true],
          ["its reply lost", "LostReply", (n: number) => n === 1, true],
          ["fails twice", "Unreachable", () => true, false],
          ["too big", "TooBig", () => true, false],
        ] as const) {
          const ledger = yield* World.freshLedger;
          const run = yield* World.send(
            { ...world(drawn, kind), ledger, mapLedger: failing("Requested", how, fails) },
            request,
          );
          if (kept) {
            expect(run.status, `${kind}, ${label}: ${run.body}`).toBe(200);
            expect(writes(run), `${kind}, ${label}`).toEqual(writes(control));
          } else {
            expectStopped(run, `${kind}, ${label}`);
            expect(run.entries, `${kind}, ${label}`).toEqual([]);
            expectNothingSent(run, `${kind}, ${label}`);
            const again = yield* World.send({ ...world(drawn, kind), ledger }, request);
            expect(again.status, `${kind}, ${label}, sent again`).toBe(200);
            expect(writes(again), `${kind}, ${label}, sent again`).toEqual(writes(control));
          }
        }

        const used = yield* World.freshLedger;
        const first = yield* World.send({ ...world(drawn, kind), ledger: used }, request);
        const [, changed] = changesOf(drawn, kind)[0] ?? [];
        for (const [label, body] of [
          ["the same", inputOf(drawn, kind)],
          ["a changed", changed],
        ] as const) {
          const unread = yield* World.send(
            { ...world(drawn, kind), ledger: used, mapLedger: requestsUnread },
            signed(drawn, body),
          );
          expectStopped(unread, `${kind}, ${label} request, unread`);
          expectNothingSent(unread, `${kind}, ${label} request, unread`);
          expect(added(first, unread), `${kind}, ${label} request, unread`).toEqual([]);
        }
      }
    }),
  runs(3, 12),
);

// Plants: answer the kept reply before the check; run a kept 403 again once access is given; take a check that failed as one that passed (the kept answer
// shows); answer an empty 503 on a stop.
it.effect.prop(
  "D9 once the asker's access is gone, a retry is 403 with its own refused decisions and none of the kept answer, whatever that was; a kept 403 stays the same 403 once access is given, and sends nothing; a retry whose check cannot run, or whose decision cannot be kept, is 503 with no record",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      for (const kind of KINDS) {
        const request = signed(drawn, inputOf(drawn, kind));
        const closed = world(drawn, kind, { allowed: false });
        for (const how of [...firstsOf(kind), "no answer kept"] as const) {
          // Its own case, below.
          if (how === "denied") continue;
          const label = `${kind}, ${how}`;
          const ledger = yield* World.freshLedger;
          const first =
            how === "no answer kept"
              ? yield* interrupted({ ...world(drawn, kind), ledger }, request, "write")
              : yield* sendFirst(drawn, kind, how, ledger);
          const { ask } = requestedOf(first, drawn.name, drawn.request);
          const again = yield* World.send({ ...closed, ledger }, request);
          expect(again.status, `${label}: ${again.body}`).toBe(403);
          const { records } = JSON.parse(again.body);
          expect(records.length, label).toBeGreaterThan(0);
          expect(records, label).toEqual(
            records.map(() => expect.objectContaining({ _tag: "Decided", result: "refused" })),
          );
          expect(again.body, `${label}: nothing of the first ask`).not.toContain(ask);
          // The check is a fact of the retry's own ask, and the kept answer stays as it was.
          expect(added(first, again), label).toEqual(records.map(() => "Decided"));
          expectNothingSent(again, label);
          // The asker holds every permission, but no check says so: nothing of the kept answer shows.
          for (const [fault, broken] of [
            ["the check cannot run", { permissionsDown: true }],
            [
              "the decision cannot be kept",
              { mapLedger: failing("Decided", "Unreachable", () => true) },
            ],
          ] as const) {
            const unchecked = yield* World.send(
              { ...world(drawn, kind), ledger, ...broken },
              request,
            );
            expectStopped(unchecked, `${label}, ${fault}`);
            expect(added(again, unchecked), `${label}, ${fault}`).toEqual([]);
            expectNothingSent(unchecked, `${label}, ${fault}`);
          }
          if (how === "no answer kept") continue;
          const restored = yield* World.send({ ...world(drawn, kind), ledger }, request);
          expect([restored.status, restored.body], `${label}, access back`).toEqual([
            first.status,
            first.body,
          ]);
        }

        const ledger = yield* World.freshLedger;
        const denied = yield* World.send({ ...closed, ledger }, request);
        expect(denied.status, kind).toBe(403);
        const allowed = yield* World.send({ ...world(drawn, kind), ledger }, request);
        expect([allowed.status, allowed.body], `${kind}, access given`).toEqual([403, denied.body]);
        expectNothingSent(allowed, `${kind}, access given`);
        expect(added(denied, allowed), `${kind}, access given`).toEqual([]);
      }
    }),
  runs(3, 12),
);

// Plants: keep the encoded ask in `Requested`; put the binding's own text in the 503's reason.
it.effect.prop(
  "D12 no contents and no 16 characters of the digest key show in any entry, answer, span, log or failure: on a first run of every kind of answer, a retry, a changed request, an unusable key and a run that kept no answer",
  { drawn: scene, short: Law.base64Of(31) },
  ({ drawn, short }) =>
    Effect.gen(function* () {
      const texts = privateOf(drawn).flatMap(Law.encodings);
      const keyWindows = new Set(
        [drawn.key, drawn.otherKey, short].flatMap((key) => {
          const bytes = Buffer.from(key, "base64");
          return [key, bytes.toString("base64url"), bytes.toString("hex")].flatMap(Law.windows);
        }),
      );
      const expectQuiet = (run: World.Run, label: string) => {
        expect(World.leaks(run, texts, keyWindows).length, `${label}: contents or key`).toBe(0);
      };
      for (const kind of KINDS) {
        const request = signed(drawn, inputOf(drawn, kind));
        for (const how of firstsOf(kind)) {
          const ledger = yield* World.freshLedger;
          expectQuiet(yield* sendFirst(drawn, kind, how, ledger), `${kind}, ${how}`);
          const again = yield* World.send({ ...world(drawn, kind), ledger }, request);
          expectQuiet(again, `${kind}, ${how}, again`);
        }
        const ledger = yield* World.freshLedger;
        yield* World.send({ ...world(drawn, kind), ledger }, request);
        const [[label, changed] = ["none", {}]] = changesOf(drawn, kind);
        expectQuiet(
          yield* World.send({ ...world(drawn, kind), ledger }, signed(drawn, changed)),
          `${kind}, ${label} changed`,
        );
        expectQuiet(
          yield* World.send(world(drawn, kind, { digestKey: { value: short } }), request),
          `${kind}, a short key`,
        );
        const stopped = yield* World.freshLedger;
        expectQuiet(
          yield* interrupted({ ...world(drawn, kind), ledger: stopped }, request, "write"),
          `${kind}, stopped`,
        );
        expectQuiet(
          yield* World.send({ ...world(drawn, kind), ledger: stopped }, request),
          `${kind}, unanswered`,
        );
      }
    }),
  runs(3, 10),
);
