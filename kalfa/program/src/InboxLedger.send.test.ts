// I3 to I7 and I20: a send on the ledger, split from `InboxLedger.test.ts` to keep each file short. An in-step send is one entry under the sender and
// the key, an id outside a program is the caller's own, an end during the send keeps nothing, and a send and any writer follow the name's
// fate. Every law runs in memory, as in `InboxLedger.test.ts`.
import { expect, it } from "@effect/vitest";
import { AdmissionRefused, EntryId } from "@kalfa/ledger";
import { Arbitrary, Cause, Context, Effect, Exit, Fiber, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";

import {
  admittingLedger,
  appSend,
  check,
  errorOf,
  sendId,
  startHearer,
  world,
  answerFate,
  arrange,
  FATES,
  inboxOf,
  KEPT,
  kidHeard,
  plain,
  press,
  untilHeard,
} from "./InboxLedger.test-support.ts";
import { Process, Program } from "./index.ts";
import { between } from "./laws/support.test-support.ts";
import { InboxLedger, ProcessLedger } from "./ledger.ts";
import {
  calm,
  kid,
  nameOf,
  notesOf,
  Poke,
  pick,
  policyOf,
  send,
  settle,
  until,
} from "./Process.test-support.ts";
import { Relay, relaySupervised, sending } from "./Send.test-support.ts";
import { DeliveryId } from "./Step.ts";

// ---- I3: an in-step send is one entry, under the sender and the key

const SEND_CUTS = ["none", "before", "afterExecute", "afterKept"] as const;

// I3. Plant: build the entry id from the key alone, and the two relays' equal keys make one entry: red; mint a fresh id each run of a step, and
// the cut after the append is red, two entries.
it.effect.prop(
  "I3 property: an in-step send is one entry, under the sender and the key: for every cut of two supervised relays' steps around their send, each handling a delivery with the same id, so their keys are equal, the target's inbox holds exactly two entries, `send:<base64url of the relay's name>:<key>` for each relay, once",
  {
    cut: pick(SEND_CUTS),
    id: Arbitrary.schema(Schema.String.check(Schema.isPattern(/^[a-z0-9]{1,20}$/u))),
  },
  ({ cut, id }) =>
    Effect.gen(function* () {
      const w = yield* world();
      const watched = sending(cut === "afterExecute" ? "h:0" : undefined);
      const wrapped = yield* Effect.map(
        Layer.build(watched.layer.pipe(Layer.provide(Layer.succeed(Process, w.process)))),
        (built) => Context.get(built, Process),
      );

      yield* startHearer(w, "h:0", plain("h:0"));

      for (const name of ["r:1", "r:2"]) {
        yield* w.run(
          wrapped
            .startChild({ name: nameOf(name), program: relaySupervised }, { id: `start-${name}` })
            .pipe(Effect.provideService(Process, wrapped)),
        );
        yield* appSend(
          w,
          name,
          Relay.make({
            cut: cut === "afterExecute" ? "none" : cut,
            to: "h:0",
            label: `${name}-${id}`,
          }),
          `d-${id}`,
        );
      }

      yield* untilHeard(w.lab, "h:0", 2);
      yield* until(
        () => notesOf(w.lab.bench, "relay/answers").length >= 2,
        "both relays answered",
        5_000,
      );
      yield* settle();

      const ids = (yield* inboxOf(w.raw, "h:0")).map((entry) => entry.id).toSorted();

      expect(ids, `${cut}: one entry per relay, under its name and the key`).toEqual(
        [sendId("r:1", `tool-1:d-${id}`), sendId("r:2", `tool-1:d-${id}`)].toSorted(),
      );
    }).pipe(Effect.scoped),
  check(50),
);

/** Sender name lengths around the entry name's limit: base64url of 157 letters is 209 characters, and longer names need two or more parts. */
const LONG_SENDERS = [156, 157, 158, 320, 407] as const;

// I3, long senders. Plant: put the whole base64url name in one `child`, with no parts, and a name past 156 letters dies: red; keep only the last
// part, and two senders that differ only at the start share one entry: red; keep only the first part, and two that differ only at the end do.
it.effect.prop(
  "I3 property, long senders: a send from a process whose name is too long for one entry name is still one entry under one valid id: for every drawn length, two relays whose names differ only in their first or only in their last letter send with the same key, the inbox holds one entry for each, and a step run again after its send adds nothing",
  {
    length: pick(LONG_SENDERS),
    cut: pick(["none", "afterKept"] as const),
    where: pick(["first", "last"] as const),
  },
  ({ length, cut, where }) =>
    Effect.gen(function* () {
      const w = yield* world();
      const rest = "x".repeat(length - 1);
      const senders = where === "first" ? [`a${rest}`, `b${rest}`] : [`${rest}a`, `${rest}b`];

      yield* startHearer(w, "h:0", plain("h:0"));

      for (const [index, name] of senders.entries()) {
        yield* w.run(
          w.process.startChild(
            { name: nameOf(name), program: relaySupervised },
            { id: `start-r${index}` },
          ),
        );
        yield* appSend(w, name, Relay.make({ cut, to: "h:0", label: `long-${index}` }), "d-long");
      }

      yield* untilHeard(w.lab, "h:0", 2);
      yield* until(
        () => notesOf(w.lab.bench, "relay/answers").length >= 2,
        "both relays answered",
        5_000,
      );
      yield* settle();

      const ids = (yield* inboxOf(w.raw, "h:0")).map((entry) => entry.id);

      expect(
        ids.length,
        `${length} letters, ${cut}, differing at the ${where}: one entry per relay`,
      ).toBe(2);
      expect(new Set(ids).size, "two senders, two ids").toBe(2);
      expect(
        ids.every((id) => Schema.is(EntryId)(id) && id.startsWith("send:")),
        "each a valid send id",
      ).toBe(true);
    }).pipe(Effect.scoped),
  check(20),
);

// ---- I4 and I19: ids outside a program

/** (k) An id string: arbitrary text, or one at a boundary of the entry id's shape. */
const idStrings = Arbitrary.all({
  drawn: pick([true, false]),
  text: Arbitrary.schema(Schema.String),
  boundary: pick([
    "",
    "a b",
    "a/b",
    "a#b",
    "\uD800",
    "x".repeat(255),
    "x".repeat(256),
    "A-z_0.9:",
    ":",
    "-",
    ".",
  ]),
}).pipe(Arbitrary.map(({ drawn, text, boundary }) => (drawn ? text : boundary)));

// I4. Plant: prefix the caller's id, and the id line is red; answer `IdReused` as success, and the resend line is red; take an id that is no
// entry id, and the bad-id line is red, the send appends or dies elsewhere.
it.effect.prop(
  "I4 property: outside a program the entry id is the caller's: for every drawn id, a plain send with no caller appends under exactly that id when it is an entry id, and dies naming it with nothing appended when it is not; the same id again with the same message adds nothing; with another message it dies naming the id",
  { id: idStrings },
  ({ id }) =>
    Effect.gen(function* () {
      const w = yield* world();

      yield* startHearer(w, "h:0", plain("h:0"));

      const exit = yield* Effect.exit(appSend(w, "h:0", Poke.make({ label: "one" }), id));

      if (!Schema.is(EntryId)(id)) {
        expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause), "a bad id dies").toBe(true);
        expect(
          Exit.isFailure(exit) ? String(Cause.squash(exit.cause)) : "",
          "naming the id",
        ).toContain(JSON.stringify(id));
        expect((yield* inboxOf(w.raw, "h:0")).length, "nothing appended").toBe(0);

        return;
      }

      expect(Exit.isSuccess(exit), "a good id is kept").toBe(true);
      expect(
        (yield* inboxOf(w.raw, "h:0")).map((entry) => entry.id),
        "under exactly the caller's id",
      ).toEqual([id]);

      yield* appSend(w, "h:0", Poke.make({ label: "one" }), id);
      expect((yield* inboxOf(w.raw, "h:0")).length, "a resend adds nothing").toBe(1);

      const other = yield* Effect.exit(appSend(w, "h:0", Poke.make({ label: "two" }), id));

      expect(
        Exit.isFailure(other) && Cause.hasDies(other.cause),
        "another message under the id dies",
      ).toBe(true);
      expect(
        Exit.isFailure(other) ? String(Cause.squash(other.cause)) : "",
        "naming the id",
      ).toContain(id);
      expect((yield* inboxOf(w.raw, "h:0")).length, "and adds nothing").toBe(1);
    }).pipe(Effect.scoped),
  check(100),
);

// I19. Plant: narrow `DeliveryId`'s pattern to 254 characters, and the 255 boundary is red.
it.effect.prop(
  "I19 property: a delivery id and an entry id agree: for every drawn string, boundaries included, `Schema.is(DeliveryId)` equals `Schema.is(EntryId)`",
  { id: idStrings },
  ({ id }) =>
    Effect.sync(() => {
      expect(Schema.is(DeliveryId)(id), JSON.stringify(id)).toBe(Schema.is(EntryId)(id));
    }),
  check(500),
);

// ---- I5: an end during the send keeps nothing

const MID_ENDS = [
  "normal",
  "shutdown",
  "killed",
  "defect",
  "endedWhileOwed",
  "terminate",
  "restartBetween",
] as const;

/** The facts body of an `exited` of `pid`, as a writer other than this place would append it. */
const exitedBody = (pid: string, reason: Schema.Json) => ({ _tag: "exited", pid, reason });

// I5. Plant: answer `Result.void` for every inbox entry in `admit`, and each end is red, the entry is kept; map the admission's "no process" to
// success, and it is red; skip the admission's fold and trust the sender, and it is red.
it.effect.prop(
  "I5 property: a process that ends during a send keeps nothing (issue 1900): for every end that lands between the sender's read of the facts and its append, an `exited` of each reason with no `down`, an `ended` while owed and a real `terminateChild`, the send fails `NoProcess` and the inbox holds no new entry; for a restart in between, the send is kept",
  { end: pick(MID_ENDS) },
  ({ end }) =>
    Effect.gen(function* () {
      const w = yield* world();
      const name = "t:0";
      const facts = ProcessLedger.streamOf(nameOf(name));
      const owed = end === "endedWhileOwed";
      const owedKid = Program.supervise(kid, { restart: policyOf(1, "10 minutes") });
      const answer = owed
        ? yield* w.run(
            w.process.startChild(
              { name: nameOf(name), program: owedKid, args: calm("kid-t", { stepDies: 1 }) },
              { id: "s" },
            ),
          )
        : yield* w.run(
            w.process.startChild(
              { name: nameOf(name), program: kid, args: calm("kid-t") },
              { id: "s" },
            ),
          );
      const pid = answer._tag === "started" ? answer.pid : "none";

      if (owed) {
        yield* w.run(send(nameOf(name), Poke.make({ label: "dies" })));
        yield* until(() => (w.lab.bench.runs.get("kid-t/step") ?? 0) >= 1, "the step died", 5_000);
        yield* settle();
      }

      const before = (yield* inboxOf(w.raw, name)).length;
      const append = (id: string, body: Schema.Json, type: string) =>
        Effect.orDie(w.raw.append(facts, EntryId.make(id), { type, body }));

      w.stood.arm(
        name,
        Effect.gen(function* () {
          switch (end) {
            case "normal":
            case "shutdown":
            case "killed":
              return yield* append(`exited:${pid}`, exitedBody(pid, { _tag: end }), "exited");
            case "defect":
              return yield* append(
                `exited:${pid}`,
                exitedBody(pid, { _tag: "defect", class: "Crash" }),
                "exited",
              );
            case "endedWhileOwed":
              return yield* append(`ended:${pid}`, { _tag: "ended", pid }, "ended");
            case "terminate":
              return yield* w.run(w.process.terminateChild(nameOf(name), { id: "t" }));
            case "restartBetween":
              yield* append(
                `exited:${pid}`,
                { ...exitedBody(pid, { _tag: "defect", class: "Crash" }), down: true },
                "exited",
              );
              yield* append(`owed:${pid}`, { _tag: "owed", pid }, "owed");

              if (answer._tag !== "started" || answer.id === undefined)
                return yield* Effect.die("a restart needs a ready child");
              return yield* append(
                "started:p-new",
                {
                  _tag: "started",
                  pid: "p-new",
                  process: name,
                  program: "kid",
                  place: "tab-1",
                  id: answer.id,
                  journal: name + "#" + answer.id,
                },
                "started",
              );
          }
        }).pipe(Effect.orDie),
      );

      const exit = yield* Effect.exit(appSend(w, name, Poke.make({ label: "mid" }), "mid-1"));
      const after = (yield* inboxOf(w.raw, name)).length;

      expect(w.stood.armed(), `${end}: the end landed between the read and the append`).toBe(false);

      if (end === "restartBetween") {
        expect(Exit.isSuccess(exit), "a restart in between keeps the send").toBe(true);
        expect(after, "one entry").toBe(before + 1);

        return;
      }

      expect(errorOf(exit), `${end}: the send fails NoProcess`).toEqual(
        new Process.NoProcess({ process: nameOf(name) }),
      );
      expect(after, `${end}: nothing kept`).toBe(before);
    }).pipe(Effect.scoped),
  check(50),
);

// ---- I6 and I7: a send and any writer follow the name's fate

// I6. Plant: fold `exited { down }` as gone, and down then yes is red; fold `owed` as gone, and owed is red; send at once on down, and down
// then no is red, the entry is kept; wait with no bound, and the unanswered down never ends.
it.effect.prop(
  "I6 property: a send follows the name's fate: for every drawn fate, live, owed and down then yes are kept and read by the right life; down then no, and every other fate, fail `NoProcess`; no failed send appends anything",
  { fate: pick(FATES) },
  ({ fate }) =>
    Effect.gen(function* () {
      const w = yield* world();
      const name = "t:0";

      yield* arrange(fate, name, w);

      const before = (yield* inboxOf(w.raw, name)).length;
      const sending1 = yield* Effect.forkChild(
        appSend(w, name, Poke.make({ label: "sent" }), "sent-1"),
      );

      yield* settle();
      yield* answerFate(fate, w);

      const exit = yield* Fiber.await(sending1);
      const after = (yield* inboxOf(w.raw, name)).length;

      if (KEPT.has(fate)) {
        expect(Exit.isSuccess(exit), `${fate}: kept`).toBe(true);
        expect(after, `${fate}: one entry`).toBe(before + 1);
        yield* until(
          () => kidHeard(w.lab, "sent").length === 1,
          `${fate}: the right life read it`,
          5_000,
        );

        return;
      }

      expect(errorOf(exit), `${fate}: NoProcess`).toEqual(
        new Process.NoProcess({ process: nameOf(name) }),
      );
      expect(after, `${fate}: nothing appended`).toBe(before);
    }).pipe(Effect.scoped),
  check(60),
);

// I6's bound. Plant: wait on a down name with no bound, and the send never ends.
it.effect(
  "I6 scenario: a send to a down name whose policy never answers fails `NoProcess` once `answer` has passed, having appended nothing",
  () =>
    Effect.gen(function* () {
      // scenario: one fate, the policy held for good, under the TestClock.
      const w = yield* world({ answer: "3 seconds", recheck: "1 second" });

      yield* arrange("downYes", "t:0", w);

      const before = (yield* inboxOf(w.raw, "t:0")).length;
      const sending1 = yield* Effect.forkChild(
        appSend(w, "t:0", Poke.make({ label: "sent" }), "sent-1"),
      );

      yield* settle();
      expect(sending1.pollUnsafe(), "still waiting before the bound").toBeUndefined();

      for (let second = 0; second < 4; second += 1) {
        yield* TestClock.adjust("1 second");
        yield* settle();
      }

      expect(errorOf(yield* Fiber.await(sending1)), "NoProcess after the bound").toEqual(
        new Process.NoProcess({ process: nameOf("t:0") }),
      );
      expect((yield* inboxOf(w.raw, "t:0")).length, "nothing appended").toBe(before);
    }).pipe(Effect.scoped),
);

// I6's bound starts at the first down. Plant: wrap the whole fact check, the first read included, in the `answer` bound, and a slow read of a
// live name fails NoProcess: red.
it.effect(
  "I6 scenario, a slow read: the `answer` bound starts only once the name reads down, so a send to a live name whose facts read takes longer than `answer` is still kept",
  () =>
    Effect.gen(function* () {
      // scenario: one live name, its facts read held 5 seconds against a 3 second bound, under the TestClock.
      const w = yield* world({ answer: "3 seconds", recheck: "1 second" });

      yield* startHearer(w, "h:0", plain("h:0"));

      const before = (yield* inboxOf(w.raw, "h:0")).length;

      w.stood.arm("h:0", Effect.sleep("5 seconds"));

      const sending1 = yield* Effect.forkChild(
        appSend(w, "h:0", Poke.make({ label: "slow" }), "slow-1"),
      );

      yield* settle();

      for (let second = 0; second < 7; second += 1) {
        yield* TestClock.adjust("1 second");
        yield* settle();
      }

      const exit = yield* Fiber.await(sending1);

      expect(w.stood.armed(), "the slow read ran").toBe(false);
      expect(errorOf(exit), "no NoProcess").toBeUndefined();
      expect(Exit.isSuccess(exit), "the send is kept").toBe(true);
      expect((yield* inboxOf(w.raw, "h:0")).length, "one entry").toBe(before + 1);
    }).pipe(Effect.scoped),
);

const isRefused = Schema.is(AdmissionRefused);

// I7. Plant: let an entry with no `program` slot pass unchecked, and a press to a dead name is red; check `inbox` streams by `includes`, not by
// prefix, and `x/inbox/<name>` is refused: red.
it.effect.prop(
  "I7 property: any writer passes the admission: for every drawn fate, a direct `RemoteLedger.append` to `inbox/<name>` is kept for live and owed, refused with `AdmissionRefused` of `InboxLedger.LiveNameAdmission`'s key and reason `down` for a down name and `no process` for the rest; an append to a stream not under `inbox/` is untouched",
  { fate: pick(FATES) },
  ({ fate }) =>
    Effect.gen(function* () {
      const w = yield* world();
      const name = "t:0";

      yield* arrange(fate, name, w);

      const exit = yield* Effect.exit(press(w.raw, name, "pressed"));
      const elsewhere = yield* Effect.exit(
        w.raw.append(`x/inbox/${name}`, EntryId.make("x-1"), { type: "message", body: null }),
      );

      expect(Exit.isSuccess(elsewhere), "a stream not under inbox/ is untouched").toBe(true);

      if (fate === "live" || fate === "owed" || fate === "startedAgain") {
        expect(Exit.isSuccess(exit), `${fate}: kept`).toBe(true);

        return;
      }

      const reason = fate === "downYes" || fate === "downNo" ? "down" : "no process";

      expect(errorOf(exit), `${fate}: refused`).toEqual(
        new AdmissionRefused({ admission: InboxLedger.LiveNameAdmission.key, reason }),
      );
      expect(
        isRefused(Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined),
        "as AdmissionRefused",
      ).toBe(true);
    }).pipe(Effect.scoped),
  check(60),
);

// ---- I20: the admission reads a facts stream past its first page

/** How many entries a page holds under the default limit: the Ledger's page is 4,000,000 counted bytes over `limits.bytes`, 2,000,000. */
const DEFAULT_PAGE = 2;

// I20. Plant: read the first page of the facts stream only (drop `next`), and the name reads as the first life left it, gone: a down name is refused
// `no process` and a live one is refused.
it.effect.prop(
  "I20 property: the live-name admission reads a facts stream past its first page: at the default limit, over 2 to 4 lives that each started and exited, then a life past the first page that is live or down, an append to the name's inbox is kept when it is live and refused `down` when it is down",
  { lives: between(DEFAULT_PAGE, 2 * DEFAULT_PAGE), last: pick(["live", "down"] as const) },
  ({ lives, last }) =>
    Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const name = "t:0";
      const facts = ProcessLedger.streamOf(nameOf(name));
      const append = (id: string, body: Schema.Json, type: string) =>
        Effect.orDie(ledger.append(facts, EntryId.make(id), { type, body }));
      const started = (pid: string) =>
        append(
          `started:${pid}`,
          { _tag: "started", pid, process: name, program: "kid", place: "a", journal: `j-${pid}` },
          "started",
        );

      for (let n = 1; n <= lives; n += 1) {
        yield* started(`p-${n}`);
        yield* append(`exited:p-${n}`, exitedBody(`p-${n}`, { _tag: "normal" }), "exited");
      }

      const pid = `p-${lives + 1}`;

      yield* started(pid);

      if (last === "down") {
        yield* append(
          `exited:${pid}`,
          { ...exitedBody(pid, { _tag: "defect", class: "Crash" }), down: true },
          "exited",
        );
      }

      const exit = yield* Effect.exit(press(ledger, name, "pressed"));

      if (last === "live") {
        expect(Exit.isSuccess(exit), `${lives} lives, then a live one: kept`).toBe(true);

        return;
      }

      expect(errorOf(exit), `${lives} lives, then a down one: refused down`).toEqual(
        new AdmissionRefused({ admission: InboxLedger.LiveNameAdmission.key, reason: "down" }),
      );
    }).pipe(Effect.scoped),
  check(40),
);
