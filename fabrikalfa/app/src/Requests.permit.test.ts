// N1 to N7, N9 to N11 and N13 of the plan for ticket 4079: a request's send permit. A run may send only once it holds its request's one permit, so
// a run that stopped before it sent nothing and the same request runs again, and once one is kept no other run ever sends. A retry of a spent
// request reads the kept answer, or the attempt's own result. Every law sends through the Worker's real route, over a memory ledger with the real
// gate and GitHub's stand-in, for all four asks, and every request that reached GitHub is counted across all the sends of a request.
import { expect, it } from "@effect/vitest";
import { defaults, type Entry, EntryId, RemoteLedger, Revision } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Deferred, Effect, Fiber, Schema, Stream } from "effect";

import * as World from "./grant-world.test-support.ts";
import * as Law from "./laws.test-support.ts";
import {
  type AppendFault,
  bare,
  bodyOf,
  each,
  hold,
  HOLDING,
  inputOf,
  changesOf,
  interruptAt,
  type Kind,
  KINDS,
  nodeDigest,
  nth,
  type Pick,
  privateOf,
  refusal,
  room,
  type Room,
  scene,
  type Scene,
  type Sending,
  sentOf,
  signed,
  world,
} from "./Requests.test-support.ts";

const runs = (fast: number, full: number) => ({
  arbitrary: { runs: runsFor({ fast, full }), seed: Law.SEED },
});

const MINT: Pick = (_, what) => what.endsWith("/access_tokens");
const WRITING: Pick = (_, what) => what.includes(" /repos/") && !what.startsWith("GET ");
const NONE: ReadonlyArray<string> = [];

/** The types of a full run's appends, and how many requests it sends GitHub. */
const shapeOf = (drawn: Scene, kind: Kind) =>
  Effect.gen(function* () {
    const appends: Array<string> = [];
    const on = yield* room(drawn, kind);
    const run = yield* on.send({
      append: [
        (_, type) => {
          appends.push(type);
          return false;
        },
        "unkept",
      ],
    });
    expect(run.status, `${kind}: ${run.body}`).toBe(200);
    return { appends, requests: run.seen.length };
  });

/** A run that ends by itself, and the status its caller gets. */
const ended = (label: string, sending: Sending, status: number) => ({
  label,
  stop: (on: Room) =>
    Effect.map(on.send(sending), (run) => {
      expect(run.status, `${label}: ${run.body}`).toBe(status);
    }),
});

/** A process that dies at a place of its run: it never goes on, and keeps and sends nothing more. */
const dies = (label: string, sending: (at: { readonly after: Hold }) => Sending) => ({
  label,
  stop: (on: Room) =>
    Effect.gen(function* () {
      const at = yield* hold;
      yield* on.sendUntil(at, sending({ after: at }));
    }),
});

/** A run whose caller goes away at a place of its run. */
const leaves = (label: string, sending: (at: { readonly after: Hold }) => Sending) => ({
  label,
  stop: (on: Room) =>
    Effect.gen(function* () {
      const at = yield* hold;
      yield* interruptAt(on, at, sending({ after: at }));
    }),
});

type Hold = Effect.Success<typeof hold>;

/** (b) Every way a first run stops before its send permit: each append before it, the checks, the key and the token's mint. */
const stopsBefore = (appends: ReadonlyArray<string>) => [
  ended("relationships unreadable", { permissionsDown: true }, 503),
  ended("no App key", { appKey: "missing" }, 503),
  ended("mint refused", { host: "token-403" }, 502),
  ended("mint away", { host: "token-5xx" }, 502),
  dies("dies at the mint", (at) => ({ http: [MINT, at] })),
  leaves("interrupted at the mint", (at) => ({ http: [MINT, at] })),
  ...appends.slice(0, appends.indexOf("Granted") + 1).flatMap((type, index) => {
    const pick: Pick = (n) => n === index + 1;
    const label = `append ${index + 1}, ${type}`;
    return [
      ended(`${label}, unkept`, { append: [pick, "unkept"] }, 503),
      ended(`${label}, unanswered`, { append: [pick, "unanswered"] }, 503),
      dies(`${label}, dies`, (at) => ({ append: [pick, at] })),
      leaves(`${label}, interrupted`, (at) => ({ append: [pick, at] })),
    ];
  }),
];

// N1. Plants: keep the stop's 503 or 502 as the answer, main's rule; read a row with `sends` as a `Single`; run a spent request again (a second write).
it.effect.prop(
  "N1 after a first run that stopped before its send permit, the same request runs again: it answers what a first send answers in that world, GitHub sees each write once, the one permit is the retry's, and a third send gets the second's answer with nothing sent",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      for (const kind of KINDS) {
        const { appends } = yield* shapeOf(drawn, kind);
        const worlds: ReadonlyArray<Sending> = [{}, { write: "refused" }, { write: "lost" }];
        const answers = yield* Effect.forEach(worlds, (healed) =>
          Effect.flatMap(room(drawn, kind), (on) => on.send(healed)),
        );
        for (const [index, { label, stop }] of stopsBefore(appends).entries()) {
          const at = `${kind}, ${label}`;
          const healed = worlds[index % worlds.length];
          const expected = answers[index % worlds.length];
          if (expected === undefined) throw new Error("each world has its answer");
          const on = yield* room(drawn, kind);
          yield* stop(on);
          expect(sentOf(kind, on.wire), `${at}: the first run writes nothing`).toEqual(
            each(kind, 0),
          );

          const second = yield* on.send(healed);
          expect(bare(second), at).toEqual(bare(expected));
          expect(on.wire.filter((sent) => WRITING(0, sent)).length, at).toBe(
            expected.seen.filter(({ route }) => WRITING(0, route)).length,
          );
          const asks = new Set(bodyOf(second).records.map(({ ask }) => ask));
          expect(
            (yield* on.permits).map(({ ask }) => ask),
            `${at}: one permit`,
          ).toEqual([...asks]);

          const third = yield* on.send();
          expect([third.status, third.body], `${at}, a third send`).toEqual([
            second.status,
            second.body,
          ]);
          expect(third.seen, `${at}, a third send`).toEqual(NONE);
        }
      }
    }),
  runs(3, 4),
);

const FAULTS = ["unkept", "unanswered", "lost once"] as const;

/** (b), (c) and (d): every place of a run it can stop at, each append and each request to GitHub in turn. */
const cutsOf = (shape: { readonly appends: ReadonlyArray<string>; readonly requests: number }) => [
  ...shape.appends.flatMap((type, index) => {
    const pick: Pick = (n) => n === index + 1;
    const label = `append ${index + 1}, ${type}`;
    return [
      ...FAULTS.map((fault) => ({
        label: `${label}, ${fault}`,
        stop: (on: Room) => Effect.asVoid(on.send({ append: [pick, fault] })),
      })),
      {
        label: `${label}, dies before it`,
        stop: (on: Room) =>
          Effect.gen(function* () {
            const at = yield* hold;
            yield* on.sendUntil(at, { append: [pick, { before: at }] });
          }),
      },
      dies(`${label}, dies after it`, (at) => ({ append: [pick, at] })),
      leaves(`${label}, interrupted`, (at) => ({ append: [pick, at] })),
    ];
  }),
  ...Array.from({ length: shape.requests }, (_, index) => {
    const pick: Pick = (n) => n === index + 1;
    return [
      dies(`request ${index + 1}, dies`, (at) => ({ http: [pick, at] })),
      leaves(`request ${index + 1}, interrupted`, (at) => ({ http: [pick, at] })),
    ];
  }).flat(),
];

// N2. Plants: key the permit by its ask with no expected revision, the gate and the reader looking under the same key, so each run has its own (a
// second write); go on to the start when the permit's append failed twice.
it.effect.prop(
  "N2 wherever a first run stops, over it and three retries GitHub sees each write at most once, and exactly once when no permit was kept; a run whose permit was never answered sends nothing, and once a permit is kept no retry sends",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      for (const kind of KINDS) {
        for (const { label, stop } of cutsOf(yield* shapeOf(drawn, kind))) {
          const at = `${kind}, ${label}`;
          const on = yield* room(drawn, kind);
          yield* stop(on);
          const permitted = (yield* on.permits).length > 0;
          const first = on.wire.length;
          if (label.includes("Permitted") && !label.includes("lost once"))
            expect(sentOf(kind, on.wire), `${at}: no permit answered`).toEqual(each(kind, 0));
          for (const _ of [1, 2, 3]) yield* on.send();
          const sent = sentOf(kind, on.wire);
          if (permitted) {
            expect(Math.max(...sent), at).toBeLessThanOrEqual(1);
            expect(on.wire.slice(first), `${at}: no retry sends`).toEqual(NONE);
          } else {
            expect(sent, at).toEqual(each(kind, 1));
          }
          expect(yield* on.permits, `${at}: one permit`).toHaveLength(1);
        }
      }
    }),
  runs(2, 2),
);

// Plants: run a spent request with no answer again on the dead run's own permit (a write leaves); run it again and let it ask for a permit (it
// asks GitHub for a token); answer empty records.
it.effect.prop(
  "N2 permit kept, then the process dies before any send: it counts as may have sent, so no retry ever sends, however many come, and each is 409 request_unanswered with the dead run's ask and the start it kept, if any",
  {
    drawn: scene,
    retries: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 }))),
  },
  ({ drawn, retries }) =>
    Effect.gen(function* () {
      for (const kind of KINDS) {
        for (const [label, kept, append] of [
          ["the permit kept", 0, (at: Hold) => [nth("Permitted"), { after: at }]],
          ["about to start", 0, (at: Hold) => [nth("WriteStarted"), { before: at }]],
          ["the start kept", 1, (at: Hold) => [nth("WriteStarted"), { after: at }]],
        ] satisfies ReadonlyArray<
          readonly [string, number, (at: Hold) => readonly [Pick, AppendFault]]
        >) {
          const at = `${kind}, ${label}`;
          const on = yield* room(drawn, kind);
          const dead = yield* hold;
          yield* on.sendUntil(dead, { append: append(dead) });
          const [holder] = yield* on.permits;
          expect(holder, `${at}: a permit is kept`).toBeDefined();
          const before = on.wire.length;
          const stream = yield* on.request;
          for (let n = 1; n <= retries; n++) {
            const again = yield* on.send();
            expect(sentOf(kind, on.wire), `${at}, retry ${n}: no write`).toEqual(each(kind, 0));
            expect([again.status, bodyOf(again)], `${at}, retry ${n}`).toEqual([
              409,
              refusal("request_unanswered", {
                ask: holder?.ask,
                records: (yield* on.attempts).map(({ body }) => body),
              }),
            ]);
            expect(bodyOf(again).records, `${at}, retry ${n}`).toHaveLength(kept);
          }
          expect(on.wire.slice(before), at).toEqual(NONE);
          expect(yield* on.request, `${at}: nothing kept`).toEqual(stream);
        }
      }
    }),
  runs(3, 12),
);

/** Whether the path the request names stays one repository between its two runs, or passes to another one. */
const PATHS: ReadonlyArray<readonly [string, Sending, Sending]> = [
  ["the path passes to another repository", { repositoryId: 1 }, { repositoryId: 2 }],
  ["one repository", {}, {}],
];

// N3. Plants: key the permit by its ask with no expected revision, the gate and the reader looking under the same key (two writes): the revision
// alone picks one winner, so the key alone does not show two; take no permit and run again when no start is seen (another repository's stream
// shows none: two writes).
it.effect.prop(
  "N3 two retries at once after a stop that sent nothing send once: one answers 200, the other 409 request_unanswered with the winner's ask, and one permit is kept, whichever gets there first and also when the path has passed to another repository between them",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      for (const kind of KINDS) {
        for (const [path, one, other] of PATHS) {
          for (const order of ["in order", "in the other order"] as const) {
            const label = `${kind}, ${path}, let go ${order}`;
            const on = yield* room(drawn, kind);
            yield* on.send({ host: "token-403" });
            const held = [];
            for (const sending of [one, other]) {
              const at = yield* hold;
              const running = yield* on.sendUntil(at, {
                ...sending,
                append: [nth("Permitted"), { before: at }],
              });
              held.push({ at, running });
            }
            for (const { at, running } of order === "in order" ? held : held.toReversed()) {
              yield* Deferred.succeed(at.release, undefined);
              yield* Fiber.await(running);
            }
            const [a, b] = yield* Effect.forEach(held, ({ running }) => Fiber.join(running));
            if (a === undefined || b === undefined) throw new Error("two runs were sent");
            const [won, lost] = order === "in order" ? [a, b] : [b, a];
            expect(sentOf(kind, on.wire), label).toEqual(each(kind, 1));
            const permits = yield* on.permits;
            expect(permits, `${label}: one permit`).toHaveLength(1);
            expect(won.status, `${label}: ${won.body}`).toBe(200);
            expect(bodyOf(won).records[0], label).toMatchObject({ ask: permits[0]?.ask });
            expect([lost.status, bodyOf(lost)], label).toEqual([
              409,
              refusal("request_unanswered", { ask: permits[0]?.ask }),
            ]);
          }
        }
      }
    }),
  runs(3, 10),
);

// N4. Plants: decide by the starts seen, not by the permit (held at the mint: two writes); take the permit after the start (held between).
it.effect.prop(
  "N4 a retry beside a first run that still runs sends at most once: with the first held before its permit the retry writes, and the first, let go, sends nothing and answers 409 with the retry's ask; with it held after its permit the retry is 409 with the first's ask, asks GitHub nothing, and gets the first's answer once it is kept",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      for (const kind of KINDS) {
        for (const [path, one, other] of PATHS) {
          const places: ReadonlyArray<
            readonly [string, "before" | "after", (at: Hold) => Sending]
          > = [
            ["at the mint", "before", (at) => ({ http: [MINT, { after: at }] })],
            ["at its Granted", "before", (at) => ({ append: [nth("Granted"), { after: at }] })],
            ["at its permit", "before", (at) => ({ append: [nth("Permitted"), { before: at }] })],
            [
              "between its permit and its start",
              "after",
              (at) => ({ append: [nth("WriteStarted"), { before: at }] }),
            ],
            ["at its start", "after", (at) => ({ append: [nth("WriteStarted"), { after: at }] })],
            ["at the write", "after", (at) => ({ http: [WRITING, { after: at }] })],
          ];
          for (const [place, side, sending] of places) {
            const label = `${kind}, ${path}, held ${place}`;
            const on = yield* room(drawn, kind);
            const at = yield* hold;
            const running = yield* on.sendUntil(at, { ...one, ...sending(at) });
            const before = on.wire.length;
            const retry = yield* on.send(other);
            const asked = on.wire.slice(before);
            const kept = (yield* on.attempts).map(({ body }) => body);
            const [holder] = yield* on.permits;
            yield* Deferred.succeed(at.release, undefined);
            const first = yield* Fiber.join(running);

            expect(sentOf(kind, on.wire), label).toEqual(each(kind, 1));
            const [winner, loser] = side === "before" ? [retry, first] : [first, retry];
            expect(winner.status, `${label}: ${winner.body}`).toBe(200);
            expect(bodyOf(winner).records[0], label).toMatchObject({ ask: holder?.ask });
            expect([loser.status, bodyOf(loser)], label).toEqual([
              409,
              // A retry shows what the holder has kept so far. A run that lost the permit answers with no record.
              refusal("request_unanswered", {
                ask: holder?.ask,
                records: side === "before" ? [] : kept,
              }),
            ]);
            if (side === "after") expect(asked, `${label}: the retry asks nothing`).toEqual(NONE);
            const last = yield* on.send(other);
            expect([last.status, last.body], `${label}, afterwards`).toEqual([200, winner.body]);
            expect(last.seen, `${label}, afterwards`).toEqual(NONE);
          }
        }
      }
    }),
  runs(3, 5),
);

// N5. Plants: compare digests only once an answer is kept (unsent); run an unsent request before comparing.
it.effect.prop(
  "N5 a changed request under the id is 409 request_changed whether the id is unsent, refused, answered or unanswered, keeps no entry and sends nothing; after it the first contents of an unsent request still run once",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      for (const kind of KINDS) {
        const changes: ReadonlyArray<readonly [string, Sending]> = [
          ...changesOf(drawn, kind).map(([field, body]) => [field, { body }] as const),
          ...KINDS.filter((other) => other !== kind).map(
            (other) => [`as ${other}`, { body: inputOf(drawn, other) }] as const,
          ),
          ["another digest key", { digestKey: { value: drawn.otherKey } }],
        ];
        const states: ReadonlyArray<readonly [string, Sending]> = [
          ["unsent", { host: "token-403" }],
          ["refused", { allowed: false }],
          ["answered", {}],
          ["unanswered", { append: [nth("Permitted"), "unanswered"] }],
        ];
        for (const [state, first] of states) {
          const on = yield* room(drawn, kind);
          yield* on.send(first);
          const before = on.wire.length;
          const kept = (yield* on.request).length;
          for (const [change, sending] of changes) {
            const label = `${kind}, ${state}, ${change}`;
            const changed = yield* on.send(sending);
            expect([changed.status, bodyOf(changed)], label).toEqual([
              409,
              refusal("request_changed"),
            ]);
            expect(yield* on.request, label).toHaveLength(kept);
          }
          expect(on.wire.slice(before), `${kind}, ${state}`).toEqual(NONE);
          if (state === "unsent") {
            for (const _ of [1, 2])
              expect((yield* on.send()).status, `${kind}, the first contents`).toBe(200);
            expect(sentOf(kind, on.wire), `${kind}, the first contents`).toEqual(each(kind, 1));
          }
        }
      }
    }),
  runs(3, 8),
);

/** (h) A run whose request is spent and whose answer is not kept: with a result to rebuild it from, and with only a start. */
const unanswered = (kind: Kind): ReadonlyArray<readonly [string, Sending]> => [
  ["its answer not kept", { append: [nth("Answered"), "unkept"] }],
  ["its result not kept", { append: [nth(RESULT[kind]), "unkept"] }],
];

/** The type of the result each ask's first write keeps. */
const RESULT: { readonly [K in Kind]: string } = {
  comment: "CommentWritten",
  open: "ChangeRequestOpenAttempt",
  close: "ChangeRequestCloseAttempt",
  commit: "CommitWritten",
};

// N6. Plants: on a rerun, read the first run's decisions in place of checking; answer the rebuilt reply, or the attempt's records, before the check;
// run a kept 403 again.
it.effect.prop(
  "N6 a rerun does every check now: once the asker's access is gone it is 403 with decisions of its own ask, mints nothing and takes no permit, and that 403 stays after access is back; a rebuilt answer and an unanswered request's records show only to an asker with access",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const expectRefused = (run: World.Run, first: ReadonlyArray<string>, label: string) => {
        expect(run.status, `${label}: ${run.body}`).toBe(403);
        const { records } = bodyOf(run);
        expect(records.length, label).toBeGreaterThan(0);
        expect(records, label).toEqual(
          records.map(() => expect.objectContaining({ _tag: "Decided", result: "refused" })),
        );
        for (const ask of first) expect(run.body, label).not.toContain(ask);
        expect(run.seen, label).toEqual(NONE);
      };
      for (const kind of KINDS) {
        const unsent = yield* room(drawn, kind);
        const first = yield* unsent.send({ host: "token-403" });
        const asks = bodyOf(first).records.flatMap(({ ask }) => [String(ask)]);
        const refused = yield* unsent.send({ allowed: false });
        expectRefused(refused, asks, `${kind}, a rerun`);
        expect(yield* unsent.permits, kind).toEqual([]);
        for (const _ of [1, 2]) {
          const back = yield* unsent.send();
          expect([back.status, back.body], `${kind}, access back`).toEqual([403, refused.body]);
          expect(back.seen, `${kind}, access back`).toEqual(NONE);
        }

        for (const [state, sending] of unanswered(kind)) {
          const label = `${kind}, ${state}`;
          const on = yield* room(drawn, kind);
          yield* on.send(sending);
          const holders = (yield* on.permits).map(({ ask }) => ask);
          expect(holders, label).toHaveLength(1);
          expectRefused(yield* on.send({ allowed: false }), holders, label);
          const unchecked = yield* on.send({ permissionsDown: true });
          expect([unchecked.status, bodyOf(unchecked)], `${label}, no check`).toEqual([
            503,
            { records: [] },
          ]);
          const shown = yield* on.send();
          expect(shown.body, `${label}, access back`).toContain(holders[0]);
        }
      }
    }),
  runs(3, 12),
);

// N7. Plants: append the permit with no expected revision; append a refusal with no expected revision.
it.effect.prop(
  "N7 a run that finds a refusal kept since it read takes no permit, sends nothing and answers that 403; a refusal of a run that finds a permit kept is not kept, and a retry gets the holder's answer byte for byte",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      for (const kind of KINDS) {
        const refusedFirst = yield* room(drawn, kind);
        const minting = yield* hold;
        const running = yield* refusedFirst.sendUntil(minting, {
          http: [MINT, { after: minting }],
        });
        const refused = yield* refusedFirst.send({ allowed: false });
        expect(refused.status, `${kind}: ${refused.body}`).toBe(403);
        yield* Deferred.succeed(minting.release, undefined);
        const stopped = yield* Fiber.join(running);
        expect([stopped.status, stopped.body], kind).toEqual([403, refused.body]);
        expect(yield* refusedFirst.permits, kind).toEqual([]);
        expect(sentOf(kind, refusedFirst.wire), kind).toEqual(each(kind, 0));

        const permitFirst = yield* room(drawn, kind);
        const refusing = yield* hold;
        const refusal = yield* permitFirst.sendUntil(refusing, {
          allowed: false,
          append: [nth("Answered"), { before: refusing }],
        });
        const answering = yield* hold;
        const holder = yield* permitFirst.sendUntil(answering, {
          append: [nth("Answered"), { before: answering }],
        });
        yield* Deferred.succeed(refusing.release, undefined);
        expect((yield* Fiber.join(refusal)).status, `${kind}, refused`).toBe(403);
        yield* Deferred.succeed(answering.release, undefined);
        const written = yield* Fiber.join(holder);
        expect(written.status, `${kind}: ${written.body}`).toBe(200);
        const again = yield* permitFirst.send();
        expect([again.status, again.body], `${kind}, the holder's`).toEqual([200, written.body]);
        expect(sentOf(kind, permitFirst.wire), kind).toEqual(each(kind, 1));
      }
    }),
  runs(3, 15),
);

const answeredOf = (all: ReadonlyArray<Entry>) => all.filter(({ type }) => type === "Answered");

/** A body as another ask kept it. */
const asAsk = (body: Schema.Json, ask: string, by: string): Schema.Json =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(
    JSON.stringify(body).replaceAll(ask, by),
  );

/** What main kept as the first entry of a request and as its answer, written out: main's own reader of a request's stream. */
const main = {
  Requested: Schema.Struct({
    _tag: Schema.Literal("Requested"),
    asker: Schema.String,
    ask: Schema.String,
    at: Schema.String,
    request: Schema.String,
    digest: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u)),
    for: Schema.Literals([
      "OpenChangeRequest",
      "CloseChangeRequest",
      "CommentOnIssue",
      "CommitOnBranch",
    ]),
  }),
  Answered: Schema.Struct({
    _tag: Schema.Literal("Answered"),
    asker: Schema.String,
    ask: Schema.String,
    at: Schema.String,
    reply: Schema.Struct({
      code: Schema.Literals([200, 403, 409, 502, 503]),
      records: Schema.Array(Schema.Record(Schema.String, Schema.Json)),
      refused: Schema.optionalKey(Schema.String),
    }),
  }),
};

// N9. Plants: read a missing `sends` as `by_permit` (a permit and a mint appear); make `sends` required (no old row reads); drop `showChecked` on
// the `Single` path (a kept answer shows to an asker with no access).
it.effect.prop(
  "N9 a request main's code kept is never run again and answers as on main, its kept answer or 409 with the first ask and no record, whatever its target's stream holds; once the asker's access is gone a retry is 403 with its own refused decisions and nothing kept, but a kept 403 comes back as it was; and every row kept now reads under main's schemas",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const old = "0123456789abcdef".repeat(2);
      for (const kind of KINDS) {
        const input = inputOf(drawn, kind);
        const on = yield* room(drawn, kind);
        const done = yield* on.send();
        expect(done.status, `${kind}: ${done.body}`).toBe(200);
        const ask = String(bodyOf(done).records[0]?.["ask"]);
        const attempts = yield* on.attempts;
        const { records } = bodyOf(done);
        for (const code of [undefined, 200, 403, 502, 503] as const) {
          for (const [held, count] of [
            ["no start", 0],
            ["a pending start", 1],
            ["a start with its result", attempts.length],
          ] as const) {
            const label = `${kind}, ${code ?? "no answer"}, ${held}`;
            // No gate stands here: the old rows alone hold the request back.
            const ledger = yield* Effect.provide(RemoteLedger, MemoryLedger.layer(defaults));
            const put = (stream: string, id: string, type: string, body: Schema.Json) =>
              Effect.orDie(ledger.append(stream, EntryId.make(id), { type, body }));
            const fields = { asker: drawn.name, ask: old, at: "2026-12-21T00:00:00.000Z" };
            yield* put(on.requestStream, "requested", "Requested", {
              _tag: "Requested",
              ...fields,
              request: drawn.request,
              digest: nodeDigest(drawn.key, drawn.name, input),
              for: String(input["_tag"]),
            });
            for (const entry of attempts.slice(0, count))
              yield* put(
                entry.stream,
                entry.id.replaceAll(ask, old),
                entry.type,
                asAsk(entry.body, ask, old),
              );
            const reply = { records: asAsk(records, ask, old) };
            if (code !== undefined)
              yield* put(on.requestStream, "answered", "Answered", {
                _tag: "Answered",
                ...fields,
                reply: { code, ...reply },
              });
            const closed = yield* World.send(
              { ...world(drawn, kind, { allowed: false }), ledger },
              signed(drawn, input),
            );
            const gone = `${label}, access gone`;
            if (code === 403) {
              expect([closed.status, bodyOf(closed)], gone).toEqual([403, reply]);
            } else {
              expect(closed.status, `${gone}: ${closed.body}`).toBe(403);
              const shown = bodyOf(closed);
              const decided = closed.entries.filter(({ type }) => type === "Decided");
              expect(decided.length, gone).toBeGreaterThan(0);
              expect(shown, gone).toEqual({ records: decided.map(({ body }) => body) });
              expect(shown.records, gone).toEqual(
                shown.records.map(() =>
                  expect.objectContaining({ _tag: "Decided", result: "refused" }),
                ),
              );
              expect(closed.body, `${gone}: nothing of the first ask`).not.toContain(old);
            }
            expect(closed.seen, gone).toEqual(NONE);

            for (const _ of [1, 2]) {
              const again = yield* World.send(
                { ...world(drawn, kind), ledger },
                signed(drawn, input),
              );
              expect([again.status, bodyOf(again)], label).toEqual(
                code === undefined
                  ? [409, refusal("request_unanswered", { ask: old })]
                  : [code, reply],
              );
              expect(again.seen, label).toEqual(NONE);
            }
            const kept = yield* ledger
              .read(on.requestStream, Revision.make(0))
              .pipe(Stream.runCollect, Effect.orDie);
            expect(kept, label).toHaveLength(code === undefined ? 1 : 2);
          }
        }

        const unsent = yield* room(drawn, kind);
        yield* unsent.send({ host: "token-403" });
        const refused = yield* room(drawn, kind);
        yield* refused.send({ allowed: false });
        for (const [state, now] of [
          ["unsent", unsent],
          ["refused", refused],
          ["answered", on],
        ] as const) {
          const kept = yield* now.request;
          const [requested] = kept;
          expect(
            Schema.decodeUnknownSync(main.Requested)(requested?.body),
            `${kind}, ${state}`,
          ).toMatchObject({ request: drawn.request });
          const answers = answeredOf(kept).map(({ body }) =>
            Schema.decodeUnknownSync(main.Answered)(body),
          );
          expect(answers, `${kind}, ${state}`).toHaveLength(state === "unsent" ? 0 : 1);
        }
      }
    }),
  runs(3, 6),
);

/** How GitHub answered a write whose result a law keeps late, and the status its asker gets. */
const LATE = [
  ["applied", undefined, 200],
  ["not applied", "refused", 502],
  ["may have applied", "lost", 502],
] as const;

/** Keeps by hand, on the attempt of `ask` and through the gate, the results of `type` that another run of the same ask kept. */
const keepLate = (on: Room, ask: string, from: Room, type: string) =>
  Effect.gen(function* () {
    const found = (yield* from.attempts).find((entry) => entry.type === type);
    if (found === undefined) throw new Error(`the other run kept no ${type}`);
    const { ask: theirs } = Schema.decodeUnknownSync(Schema.Struct({ ask: Schema.String }))(
      found.body,
    );
    yield* Effect.orDie(
      on.ledger.append(found.stream, EntryId.make(found.id.replaceAll(theirs, ask)), {
        type,
        body: asAsk(found.body, theirs, ask),
      }),
    );
  });

// N10. Plants: keep the 503 of a run whose result, or whose start, was not kept; read `Answered` only; answer from a start with no result; answer a
// close whose note has no start; answer empty records on an unanswered request.
it.effect.prop(
  "N10 a request whose start or result was not kept keeps no answer: a retry is 409 request_unanswered with the starts and results the holder kept so far, and once the missing result is kept, whenever and by whoever, it answers the writers' status with those records, and sends nothing; a close whose note has no start stays unanswered and shows the close",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const expectRetry = (on: Room, code: number, label: string) =>
        Effect.gen(function* () {
          const [holder] = yield* on.permits;
          const before = on.wire.length;
          const records = (yield* on.attempts).map(({ body }) => body);
          const again = yield* on.send();
          expect([again.status, bodyOf(again)], label).toEqual([
            code,
            code === 409
              ? refusal("request_unanswered", { ask: holder?.ask, records })
              : { records },
          ]);
          expect(on.wire.slice(before), label).toEqual(NONE);
          return String(holder?.ask);
        });
      for (const kind of KINDS) {
        // A start that is not kept, or whose replies are lost: nothing was sent, and the caller got the 503.
        for (const fault of ["unkept", "unanswered"] as const) {
          for (const at of kind === "close" ? [1, 2] : [1]) {
            const label = `${kind}, start ${at} ${fault}`;
            const on = yield* room(drawn, kind);
            const first = yield* on.send({ append: [nth("WriteStarted", at), fault] });
            expect(first.status, label).toBe(503);
            expect(yield* on.attempts, label).toHaveLength(
              (at - 1) * 2 + (fault === "unanswered" ? 1 : 0),
            );
            yield* expectRetry(on, 409, label);
          }
        }
        // The writes a run of this ask sends, each with its result kept late in turn.
        const steps =
          kind === "close"
            ? ([
                ["write", RESULT.close],
                ["note", "ChangeRequestNoteAttempt"],
              ] as const)
            : ([["write", RESULT[kind]]] as const);
        for (const [write, type] of steps) {
          for (const [how, reply, status] of LATE) {
            const from = yield* room(drawn, kind);
            yield* from.send(reply === undefined ? {} : { [write]: reply });
            for (const fault of ["unkept", "dies"] as const) {
              const label = `${kind}, ${type} ${fault}, then ${how}`;
              const on = yield* room(drawn, kind);
              if (fault === "unkept") {
                expect((yield* on.send({ append: [nth(type), "unkept"] })).status, label).toBe(503);
              } else {
                const at = yield* hold;
                yield* on.sendUntil(at, { append: [nth(type), { before: at }] });
              }
              const ask = yield* expectRetry(on, 409, label);
              yield* keepLate(on, ask, from, type);
              // An applied close still waits for its note, which never started.
              const code = write === "write" && kind === "close" && status === 200 ? 409 : status;
              yield* expectRetry(on, code, `${label}, kept late`);
              yield* expectRetry(on, code, `${label}, kept late, again`);
            }
          }
        }
        if (kind === "commit") {
          const from = yield* room(drawn, kind);
          yield* from.send({ write: "moved" });
          const on = yield* room(drawn, kind);
          yield* on.send({ append: [nth(RESULT.commit), "unkept"] });
          const [holder] = yield* on.permits;
          yield* keepLate(on, String(holder?.ask), from, RESULT.commit);
          const moved = yield* on.send();
          expect([moved.status, bodyOf(moved)], "a moved branch").toEqual([
            409,
            { records: (yield* on.attempts).map(({ body }) => body) },
          ]);
        }
      }
      // The close applied and the run ended before its note had a start: nothing says the note cannot still go out.
      const on = yield* room(drawn, "close");
      const dead = yield* hold;
      yield* on.sendUntil(dead, { append: [nth("WriteStarted", 2), { before: dead }] });
      expect(yield* on.attempts, "the close alone").toHaveLength(2);
      for (const _ of [1, 2]) yield* expectRetry(on, 409, "a close with no note start");
      expect(sentOf("close", on.wire)).toEqual([1, 0]);
    }),
  runs(3, 8),
);

// N11. Plant: give the rebuilt answer a table of its own that maps a moved branch to 502 (commit).
it.effect.prop(
  "N11 when an answer is not kept, or its run is stopped before it is, a retry's rebuilt status is the one the first caller got, over every outcome, with the same starts and results; a start the gate refused has none and stays unanswered",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      for (const kind of KINDS) {
        const outcomes: ReadonlyArray<readonly [string, Sending, number]> = [
          ["applied", {}, 200],
          ["refused", { write: "refused" }, 502],
          ["lost", { write: "lost" }, 502],
          ...(kind === "commit" ? [["moved", { write: "moved" }, 409] as const] : []),
          ...(kind === "close"
            ? [
                ["note refused", { note: "refused" }, 502] as const,
                ["note lost", { note: "lost" }, 502] as const,
              ]
            : []),
        ];
        for (const [outcome, sending, status] of outcomes) {
          for (const fault of ["unkept", "dies"] as const) {
            const label = `${kind}, ${outcome}, its answer ${fault}`;
            const on = yield* room(drawn, kind);
            if (fault === "unkept") {
              const first = yield* on.send({ ...sending, append: [nth("Answered"), "unkept"] });
              expect(first.status, `${label}: ${first.body}`).toBe(status);
            } else {
              const at = yield* hold;
              yield* on.sendUntil(at, {
                ...sending,
                append: [nth("Answered"), { before: at }],
              });
            }
            const before = on.wire.length;
            const again = yield* on.send();
            expect([again.status, bodyOf(again)], label).toEqual([
              status,
              { records: (yield* on.attempts).map(({ body }) => body) },
            ]);
            expect(on.wire.slice(before), label).toEqual(NONE);
          }
        }
        if (!HOLDING.includes(kind)) continue;
        const on = yield* room(drawn, kind);
        const earlier = inputOf(drawn, kind, drawn.otherRequest);
        expect((yield* on.send({ body: earlier, write: "lost" })).status, kind).toBe(502);
        const held = yield* on.send({ append: [nth("Answered"), "unkept"] });
        expect([held.status, bodyOf(held).refused], kind).toEqual([409, "target_held"]);
        const again = yield* on.send();
        const [holder] = yield* on.permits;
        expect([again.status, bodyOf(again)], `${kind}, held`).toEqual([
          409,
          refusal("request_unanswered", { ask: holder?.ask }),
        ]);
      }
    }),
  runs(3, 10),
);

// N13, with D12. Plant: keep the encoded ask in `Permitted`.
it.effect.prop(
  "N13 no contents and no 16 characters of the digest key show in any entry, the permit too, in any answer, span, log or failure of a rerun, of two at once or of a rebuilt answer",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const texts = privateOf(drawn).flatMap(Law.encodings);
      const bytes = Buffer.from(drawn.key, "base64");
      const keyWindows = new Set(
        [drawn.key, bytes.toString("base64url"), bytes.toString("hex")].flatMap(Law.windows),
      );
      const expectQuiet = (run: World.Run, label: string) =>
        expect(World.leaks(run, texts, keyWindows).length, label).toBe(0);
      for (const kind of KINDS) {
        const sent = (on: Room, sendings: ReadonlyArray<Sending>, label: string) =>
          Effect.forEach(sendings, (sending, index) =>
            Effect.map(on.send(sending), (run) => {
              expectQuiet(run, `${kind}, ${label}, send ${index + 1}`);
              return run;
            }),
          );
        for (const [label, first] of [
          ["grant failed", { host: "token-403" }],
          ["no App key", { appKey: "missing" }],
          ["stopped", { append: [nth("Decided"), "unkept"] }],
        ] satisfies ReadonlyArray<readonly [string, Sending]>) {
          const on = yield* room(drawn, kind);
          yield* sent(on, [first, {}, {}], label);
          expect(yield* on.permits, `${kind}, ${label}`).toHaveLength(1);
        }
        for (const [label, sending] of unanswered(kind))
          yield* sent(yield* room(drawn, kind), [sending, {}], label);

        const both = yield* room(drawn, kind);
        const at = yield* hold;
        const running = yield* both.sendUntil(at, {
          append: [nth("Permitted"), { before: at }],
        });
        yield* sent(both, [{}], "a retry beside it");
        yield* Deferred.succeed(at.release, undefined);
        expectQuiet(yield* Fiber.join(running), `${kind}, the run that lost`);
      }
    }),
  runs(3, 8),
);
