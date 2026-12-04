// I1 to I19: a process's inbox on the ledger. On `ProcessLedger.layer` each child reads `inbox/<process name>` as its input; `Process.send`
// folds the name's facts and appends once to its inbox; Program's inbox admission folds the same facts inside the append; Program's stamp fills
// its own slot on each entry a step writes. Every law runs in memory on every pull request: `@kalfa/ledger/memory` with
// `InboxLedger.Admission` in its list, through the stand-in of `InboxLedger.test-support.ts` where a law needs a hook, a fault or a count, and
// Effect's TestClock. No law needs a host.
import { expect, it } from "@effect/vitest";
import { AdmissionRefused, EntryId, RemoteLedger } from "@kalfa/ledger";
import { Arbitrary, Cause, Context, Effect, Exit, Fiber, Layer, Option, Schema, SchemaAST, Stream } from "effect";
import { Base64Url } from "effect/encoding";
import { TestClock } from "effect/testing";
import { peek } from "./Facts.test-support.ts";
import {
  admittingLedger,
  answerFate,
  arrange,
  entriesOf,
  FAILURES,
  failureOf,
  FATES,
  hearer,
  hearerSupervised,
  heardOf,
  inboxOf,
  inboxRuns,
  KEPT,
  kidHeard,
  metadataOf,
  placeOver,
  plain,
  press,
  SEED,
  stamped,
  standIn,
  Tell,
  teller,
  traceSlot,
  untilHeard,
  type Wakes,
} from "./InboxLedger.test-support.ts";
import { Process, Program, Tool } from "./index.ts";
import { classOf } from "./internal/schemas.ts";
import { tracing } from "./laws/support.ts";
import { InboxLedger, JournalLedger, ProcessLedger } from "./ledger.ts";
import { trapper } from "./Links.test-support.ts";
import { Watch, watcher } from "./Monitor.test-support.ts";
import {
  between,
  calm,
  kid,
  nameOf,
  notesOf,
  open,
  Poke,
  pick,
  policyOf,
  send,
  settle,
  until,
  untilEffect,
} from "./Process.test-support.ts";
import { hearing } from "./Program.test-support.ts";
import { Relay, relaySupervised, sending } from "./Send.test-support.ts";
import { DeliveryId } from "./Step.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

/** The typed error an exit failed with, or none. */
const errorOf = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause)) : undefined;

const b64 = (text: string) => Base64Url.encode(new TextEncoder().encode(text));

/** The entry id of an in-step send: `send:<base64url of the sender>:<key>`. */
const sendId = (sender: string, key: string) => `send:${b64(sender)}:${key}`;

/** A world: an admitting memory ledger, a stand-in over it, and one place of processes over the stand-in. */
const world = (
  options: {
    readonly wakes?: Wakes;
    readonly recheck?: string;
    readonly answer?: string;
    readonly stamp?: boolean;
    readonly journal?: "memory" | "ledger";
  } = {},
) =>
  Effect.gen(function* () {
    const raw = yield* admittingLedger;
    const stood = standIn(raw, options.wakes === undefined ? {} : { wakes: options.wakes });
    const ledger = options.stamp === true ? yield* stamped(stood.service) : stood.service;
    const place = yield* placeOver(ledger, {
      ...(options.recheck === undefined ? {} : { recheck: options.recheck }),
      ...(options.answer === undefined ? {} : { answer: options.answer }),
      ...(options.journal === undefined ? {} : { journal: options.journal }),
    });

    return { raw, stood, ledger, ...place };
  });

type World = Effect.Success<ReturnType<typeof world>>;

/** Starts a hearer under `name` with `args`, supervised or not. */
const startHearer = (
  w: World,
  name: string,
  args: typeof plain extends (k: string) => infer A ? A : never,
  supervised = false,
) =>
  w.run(
    w.process.startChild(
      { name: nameOf(name), program: supervised ? hearerSupervised : hearer, args },
      { id: `start-${name}` },
    ),
  );

/** The app's plain send, with a drawn id, on the world's service. */
const appSend = (w: World, name: string, message: unknown, id: string) => w.process.send(nameOf(name), message, { id });

// ---- I1 and I2: in order, once, the metadata whole

// I1. Plant: read from revision 0 after every wait, and a run of two or more is red, entries twice; move the cursor when an entry is read, not
// when it is handed out, and lose the race to the memory queue, and an entry is missing.
// I2. Plant: strip the slots the reader does not know, and a press with a sender slot is red; decode `program` with `Slot` in the reader or the
// admission, and a garbage slot is red.
it.effect.prop(
  "I1 and I2 property: inbox entries arrive in order, once, with their metadata whole: for every drawn run of entries from two tellers' steps, the app's plain sends and presses with drawn metadata, the hearer's steps read exactly the entries of `inbox/<name>`, in revision order, each once, each step's delivery id the entry id and its `Program.Step.metadata` deep-equal to the entry's metadata, a garbage `program` slot included",
  { writes: inboxRuns },
  ({ writes }) =>
    Effect.gen(function* () {
      const w = yield* world();

      yield* startHearer(w, "h:0", plain("h:0"));

      for (const teller1 of ["teller:1", "teller:2"]) {
        yield* w.run(w.process.startChild({ name: nameOf(teller1), program: teller }, { id: `start-${teller1}` }));
      }

      for (const [index, write] of writes.entries()) {
        const label = `w${index}`;

        switch (write.writer) {
          case "teller:1":
          case "teller:2":
            yield* appSend(w, write.writer, Tell.make({ to: "h:0", label }), `tell-${label}`);
            yield* until(() => notesOf(w.lab.bench, `told/${label}`).length === 1, `${label} was told`, 5_000);
            break;
          case "app":
            yield* appSend(w, "h:0", Poke.make({ label }), `app-${label}`);
            break;
          case "press":
            yield* Effect.orDie(press(w.ledger, "h:0", label, metadataOf(write.slot, index, write.json)));
            break;
        }
      }

      yield* untilHeard(w.lab, "h:0", writes.length);
      yield* settle();

      const inbox = yield* inboxOf(w.raw, "h:0");
      const heard = heardOf(w.lab, "h:0");

      expect(inbox.length, "one entry per write").toBe(writes.length);
      expect(
        heard.map((one) => one.id),
        "each entry read once, in revision order, under its entry id",
      ).toEqual(inbox.map((entry) => entry.id));
      expect(
        heard.map((one) => one.metadata),
        "each step's metadata is its entry's, whole",
      ).toEqual(inbox.map((entry) => entry.metadata));
    }).pipe(Effect.scoped),
  check(100),
);

// ---- I3: an in-step send is one entry, under the sender and the key

const SEND_CUTS = ["none", "before", "afterExecute", "afterKept"] as const;

// I3. Plant: build the entry id from the key alone, and the two relays' equal keys make one entry: red; mint a fresh id each run of a step, and
// the cut after the append is red, two entries.
it.effect.prop(
  "I3 property: an in-step send is one entry, under the sender and the key: for every cut of two supervised relays' steps around their send, each handling a delivery with the same id, so their keys are equal, the target's inbox holds exactly two entries, `send:<base64url of the relay's name>:<key>` for each relay, once",
  { cut: pick(SEND_CUTS), id: Arbitrary.schema(Schema.String.check(Schema.isPattern(/^[a-z0-9]{1,20}$/u))) },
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
          Relay.make({ cut: cut === "afterExecute" ? "none" : cut, to: "h:0", label: `${name}-${id}` }),
          `d-${id}`,
        );
      }

      yield* untilHeard(w.lab, "h:0", 2);
      yield* until(() => notesOf(w.lab.bench, "relay/answers").length >= 2, "both relays answered", 5_000);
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
// part, and two senders that differ only at the start share one entry: red.
it.effect.prop(
  "I3 property, long senders: a send from a process whose name is too long for one entry name is still one entry under one valid id: for every drawn length, two relays whose names differ only in their first letter send with the same key, the inbox holds one entry for each, and a step run again after its send adds nothing",
  { length: pick(LONG_SENDERS), cut: pick(["none", "afterKept"] as const) },
  ({ length, cut }) =>
    Effect.gen(function* () {
      const w = yield* world();
      const tail = "x".repeat(length - 1);
      const senders = [`a${tail}`, `b${tail}`];

      yield* startHearer(w, "h:0", plain("h:0"));

      for (const [index, name] of senders.entries()) {
        yield* w.run(w.process.startChild({ name: nameOf(name), program: relaySupervised }, { id: `start-r${index}` }));
        yield* appSend(w, name, Relay.make({ cut, to: "h:0", label: `long-${index}` }), "d-long");
      }

      yield* untilHeard(w.lab, "h:0", 2);
      yield* until(() => notesOf(w.lab.bench, "relay/answers").length >= 2, "both relays answered", 5_000);
      yield* settle();

      const ids = (yield* inboxOf(w.raw, "h:0")).map((entry) => entry.id);

      expect(ids.length, `${length} letters, ${cut}: one entry per relay`).toBe(2);
      expect(new Set(ids).size, "two senders, two ids").toBe(2);
      expect(
        ids.every((id) => Schema.is(EntryId)(id) && id.startsWith("send:")),
        "each a valid send id",
      ).toBe(true);
    }).pipe(Effect.scoped),
  check(10),
);

// ---- I4 and I19: ids outside a program

/** (k) An id string: arbitrary text, or one at a boundary of the entry id's shape. */
const idStrings = Arbitrary.all({
  drawn: pick([true, false]),
  text: Arbitrary.schema(Schema.String),
  boundary: pick(["", "a b", "a/b", "a#b", "\uD800", "x".repeat(255), "x".repeat(256), "A-z_0.9:", ":", "-", "."]),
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
        expect(Exit.isFailure(exit) ? String(Cause.squash(exit.cause)) : "", "naming the id").toContain(
          JSON.stringify(id),
        );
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

      expect(Exit.isFailure(other) && Cause.hasDies(other.cause), "another message under the id dies").toBe(true);
      expect(Exit.isFailure(other) ? String(Cause.squash(other.cause)) : "", "naming the id").toContain(id);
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

const MID_ENDS = ["normal", "shutdown", "killed", "defect", "endedWhileOwed", "terminate", "restartBetween"] as const;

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
        : yield* w.run(w.process.startChild({ name: nameOf(name), program: kid, args: calm("kid-t") }, { id: "s" }));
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
              return yield* append(`exited:${pid}`, exitedBody(pid, { _tag: "defect", class: "Crash" }), "exited");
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

              return yield* append(
                "started:p-new",
                { _tag: "started", pid: "p-new", process: name, program: "kid", place: "tab-2", journal: "k" },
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
      const sending1 = yield* Effect.forkChild(appSend(w, name, Poke.make({ label: "sent" }), "sent-1"));

      yield* settle();
      yield* answerFate(fate, w);

      const exit = yield* Fiber.await(sending1);
      const after = (yield* inboxOf(w.raw, name)).length;

      if (KEPT.has(fate)) {
        expect(Exit.isSuccess(exit), `${fate}: kept`).toBe(true);
        expect(after, `${fate}: one entry`).toBe(before + 1);
        yield* until(() => kidHeard(w.lab, "sent").length === 1, `${fate}: the right life read it`, 5_000);

        return;
      }

      expect(errorOf(exit), `${fate}: NoProcess`).toEqual(new Process.NoProcess({ process: nameOf(name) }));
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
      const sending1 = yield* Effect.forkChild(appSend(w, "t:0", Poke.make({ label: "sent" }), "sent-1"));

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

      const sending1 = yield* Effect.forkChild(appSend(w, "h:0", Poke.make({ label: "slow" }), "slow-1"));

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
  "I7 property: any writer passes the admission: for every drawn fate, a direct `RemoteLedger.append` to `inbox/<name>` is kept for live and owed, refused with `AdmissionRefused` of `InboxLedger.Admission`'s key and reason `down` for a down name and `no process` for the rest; an append to a stream not under `inbox/` is untouched",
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
        new AdmissionRefused({ admission: InboxLedger.Admission.key, reason }),
      );
      expect(isRefused(Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined), "as AdmissionRefused").toBe(true);
    }).pipe(Effect.scoped),
  check(60),
);

// ---- I8 and I9: name reuse and restarts

const OLD_ENDS = ["terminate", "kill", "defect", "failedExited"] as const;

// I8. Plant: start the reader at revision 0 with no position filter, and the old entries are read: red; filter by the inbox head read at
// launch, and the failed-`exited` case is red, the press after the head is read.
it.effect.prop(
  "I8 property: a new start reads none of the old one's messages: for every old start with 0 to 3 entries read and 0 to 3 unread, ended each way, the failed-`exited` case included with a press admitted to the dead pid, a new start under the name reads exactly the 1 to 3 entries sent after its start",
  { end: pick(OLD_ENDS), read: between(0, 3), unread: between(0, 3), fresh: between(1, 3) },
  ({ end, read, unread, fresh }) =>
    Effect.gen(function* () {
      const w = yield* world();
      const name = "h:0";
      const args = { key: "old", dieOn: end === "defect" ? "hold" : "", holdOn: "hold" };
      const first = yield* startHearer(w, name, args);

      for (let index = 0; index < read; index += 1) {
        yield* appSend(w, name, Poke.make({ label: `read-${index}` }), `read-${index}`);
      }

      yield* untilHeard(w.lab, "old", read);
      yield* appSend(w, name, Poke.make({ label: "hold" }), "hold");
      yield* until(() => notesOf(w.lab.bench, "old/entered").length === 1, "the old step holds", 5_000);

      for (let index = 0; index < unread; index += 1) {
        yield* appSend(w, name, Poke.make({ label: `unread-${index}` }), `unread-${index}`);
      }

      switch (end) {
        case "terminate": {
          const stopping = yield* Effect.forkChild(w.run(w.process.terminateChild(nameOf(name), { id: "t" })));

          yield* settle();
          yield* open(w.lab.bench, "old/hold");
          yield* Fiber.join(stopping);
          break;
        }
        case "kill":
        case "failedExited":
          if (end === "failedExited") {
            // The old pid's `exited` never lands: the facts still say it is live.
            w.stood.failNext("append", "processes");
          }

          if (first._tag === "started") {
            yield* w.run(w.process.exit(first.pid, "kill", { id: "kill" }));
          }

          break;
        case "defect":
          yield* open(w.lab.bench, "old/hold");
          break;
      }

      yield* untilEffect(w.run(peek(nameOf(name))), Option.isNone, "the old start ended", 5_000);
      yield* settle();

      if (end === "failedExited") {
        yield* Effect.orDie(press(w.raw, name, "to-the-dead"));
      }

      yield* w.run(
        w.process.startChild({ name: nameOf(name), program: hearer, args: plain("new") }, { id: "start-again" }),
      );

      for (let index = 0; index < fresh; index += 1) {
        yield* appSend(w, name, Poke.make({ label: `fresh-${index}` }), `fresh-${index}`);
      }

      yield* untilHeard(w.lab, "new", fresh);
      yield* settle(500);

      expect(
        heardOf(w.lab, "new").map((one) => one.label),
        `${end}: only what was sent after the new start`,
      ).toEqual(Array.from({ length: fresh }, (_, index) => `fresh-${index}`));
    }).pipe(Effect.scoped),
  check(50),
);

// I9. Plant: make a new reader per life at the inbox head, and the unread entries are lost: red.
it.effect.prop(
  "I9 property: a restart reads what is unread: a supervised hearer that dies on a step with 1 to 4 entries unread runs the step that died again, then reads the unread entries in order",
  { unread: between(1, 4) },
  ({ unread }) =>
    Effect.gen(function* () {
      const w = yield* world();
      const name = "h:0";

      yield* startHearer(w, name, { key: "r", dieOn: "hold", holdOn: "hold" }, true);
      yield* appSend(w, name, Poke.make({ label: "hold" }), "hold");
      yield* until(() => notesOf(w.lab.bench, "r/entered").length === 1, "the step holds", 5_000);

      for (let index = 0; index < unread; index += 1) {
        yield* appSend(w, name, Poke.make({ label: `u-${index}` }), `u-${index}`);
      }

      yield* open(w.lab.bench, "r/hold");
      yield* untilHeard(w.lab, "r", unread + 1);

      expect(
        heardOf(w.lab, "r").map((one) => one.label),
        "the step that died, then the unread, in order",
      ).toEqual(["hold", ...Array.from({ length: unread }, (_, index) => `u-${index}`)]);
    }).pipe(Effect.scoped),
  check(30),
);

// ---- I10: a dropped wake is caught by the recheck

const WAKES: ReadonlyArray<Wakes> = [{ _tag: "never" }, { _tag: "late", after: "100 millis" }, { _tag: "failOnce" }];

// I10. Plant: read only on a wake, with no recheck, and "never answers" is red; read the recheck from a fixed constant, and the 50 millis setting
// is red, nothing is read within it.
it.effect.prop(
  "I10 property: a dropped wake is caught by the recheck: for every wake fault, every wake dropped, every wake late by twice the recheck, or the first wait failing, an entry sent is handled once the clock has moved the `recheck` setting of 50 millis, and not read again later",
  { wakes: pick(WAKES), count: between(1, 3) },
  ({ wakes, count }) =>
    Effect.gen(function* () {
      const w = yield* world({ wakes, recheck: "50 millis" });

      yield* startHearer(w, "h:0", plain("h:0"));
      yield* settle();

      for (let index = 0; index < count; index += 1) {
        yield* appSend(w, "h:0", Poke.make({ label: `p-${index}` }), `p-${index}`);
        yield* settle();
        yield* TestClock.adjust("50 millis");
        yield* untilHeard(w.lab, "h:0", index + 1);
      }

      yield* TestClock.adjust("1 second");
      yield* settle();

      expect(
        heardOf(w.lab, "h:0").map((one) => one.label),
        `${wakes._tag}: each once`,
      ).toEqual(Array.from({ length: count }, (_, index) => `p-${index}`));
    }).pipe(Effect.scoped),
  check(30),
);

// ---- I11: the settings

// I11. Plant: decode the settings on first read, not at build, and the layer builds with "soon": red.
it.effect(
  'I11 vector: the settings are duration text decoded at build: `recheck` and `answer` take text; `"soon"` dies when the layer is built, naming the setting; the defaults are `"10 seconds"` each and decode',
  () =>
    Effect.gen(function* () {
      // vector: the plan's settings table and three fixed values.
      expect(ProcessLedger.defaults, "the defaults").toEqual({ recheck: "10 seconds", answer: "10 seconds" });
      expect(
        Exit.isSuccess(Schema.decodeUnknownExit(ProcessLedger.Settings)(ProcessLedger.defaults)),
        "they decode",
      ).toBe(true);

      const raw = yield* admittingLedger;

      for (const setting of ["recheck", "answer"] as const) {
        const built = yield* Effect.exit(
          Layer.build(
            ProcessLedger.layer({ place: Process.Place.make("tab-1"), [setting]: "soon" }).pipe(
              Layer.provide(Layer.succeed(RemoteLedger, raw)),
            ),
          ),
        );

        expect(Exit.isFailure(built) && Cause.hasDies(built.cause), `${setting}: dies at build`).toBe(true);
        expect(Exit.isFailure(built) ? String(Cause.squash(built.cause)) : "", `${setting}: named`).toContain(setting);
      }
    }).pipe(Effect.scoped),
);

// ---- I12: the reader pulls only when asked

// I12. Plant: merge the memory queue and the reader with `Stream.merge`, and reads run while the step holds: red.
it.effect.prop(
  "I12 property: the reader pulls only when asked: while a step holds and 1 to 5 entries wait, no read of `inbox/` starts, and once the step ends each waiting entry is read in order",
  { waiting: between(1, 5) },
  ({ waiting }) =>
    Effect.gen(function* () {
      const w = yield* world();

      yield* startHearer(w, "h:0", { key: "h", dieOn: "", holdOn: "hold" });
      yield* appSend(w, "h:0", Poke.make({ label: "hold" }), "hold");
      yield* until(() => notesOf(w.lab.bench, "h/entered").length === 1, "the step holds", 5_000);

      const readsBefore = w.stood.inboxReads.length;

      for (let index = 0; index < waiting; index += 1) {
        yield* appSend(w, "h:0", Poke.make({ label: `w-${index}` }), `w-${index}`);
      }

      yield* settle(500);
      expect(w.stood.inboxReads.length, "no inbox read while the step holds").toBe(readsBefore);

      yield* open(w.lab.bench, "h/hold");
      yield* untilHeard(w.lab, "h", waiting + 1);
      expect(
        heardOf(w.lab, "h").map((one) => one.label),
        "then each, in order",
      ).toEqual(["hold", ...Array.from({ length: waiting }, (_, index) => `w-${index}`)]);
    }).pipe(Effect.scoped),
  check(30),
);

// ---- I13: Exit, Down and the gentle stop on the ledger

// I13. Plant: make the input the inbox reader alone, and the Exit and Down lines are red; end the input only when the inbox ends, and the
// child never stops.
it.effect(
  "I13 scenario: Exit, Down and the gentle stop still work on the ledger: a trapping child reads an Exit message, a watcher reads a Down message, and `terminateChild` ends the input after the step in flight with inbox entries unread",
  () =>
    Effect.gen(function* () {
      // scenario: three fixed programs, one place.
      const w = yield* world();
      const trapped = yield* w.run(
        w.process.startChild({ name: nameOf("trap:0"), program: trapper, args: { label: "trap" } }, { id: "trap" }),
      );

      if (trapped._tag === "started") {
        yield* w.run(w.process.exit(trapped.pid, "shutdown", { id: "sig" }));
      }

      yield* until(() => notesOf(w.lab.bench, "trap/exits").length === 1, "the trapper read its Exit", 5_000);

      yield* w.run(
        w.process.startChild({ name: nameOf("watch:0"), program: watcher, args: { label: "watch" } }, { id: "watch" }),
      );
      yield* w.run(w.process.startChild({ name: nameOf("t:0"), program: kid, args: calm("kid-t") }, { id: "t" }));
      yield* appSend(w, "watch:0", Watch.make({ name: "t:0", cut: "none" }), "watch-1");
      yield* until(() => notesOf(w.lab.bench, "watch/refs").length === 1, "the watcher monitors", 5_000);
      yield* w.run(w.process.terminateChild(nameOf("t:0"), { id: "end-t" }));
      yield* until(
        () => notesOf(w.lab.bench, "watch/inbox").some((note) => (note as { _tag: string })._tag === "down"),
        "the watcher read its Down",
        5_000,
      );

      yield* startHearer(w, "h:0", { key: "h", dieOn: "", holdOn: "hold" });
      yield* appSend(w, "h:0", Poke.make({ label: "hold" }), "hold");
      yield* until(() => notesOf(w.lab.bench, "h/entered").length === 1, "the step holds", 5_000);
      yield* appSend(w, "h:0", Poke.make({ label: "unread" }), "unread");

      const stopping = yield* Effect.forkChild(w.run(w.process.terminateChild(nameOf("h:0"), { id: "end-h" })));

      yield* settle();
      yield* open(w.lab.bench, "h/hold");
      yield* Fiber.join(stopping);
      yield* settle();

      expect(
        heardOf(w.lab, "h").map((one) => one.label),
        "the step in flight ended, the rest stays unread",
      ).toEqual(["hold"]);
      expect(yield* w.run(peek(nameOf("h:0"))), "the child stopped").toEqual(Option.none());
    }).pipe(Effect.scoped),
);

// ---- I14: misfits

/** (i) Values with no JSON form, which pass the call's `unknown` type. */
class Instance {
  readonly label = "instance";
}

const NO_JSON: ReadonlyArray<() => unknown> = [
  () => ({ _tag: "poke", label: new Date(0) }),
  () => new Instance(),
  () => ({ _tag: "poke", label: undefined }),
  () => ({ _tag: "poke", label: 1n }),
];

// I14. Plant: `JSON.stringify` the message at the send, and `undefined` and `bigint` are red; save the JSON without decoding it first, and the
// next life runs the misfit again until its policy runs out: red, the good entry is never read.
it.effect.prop(
  "I14 property: misfits: a value with no JSON form dies at the send with \"a message sent on the ledger must be JSON\" and appends nothing; a JSON body the target's inputs refuse kills the life before its journal saves it, and a supervised target's next life reads the next entry",
  {
    noJson: between(0, NO_JSON.length - 1),
    body: pick([{ _tag: "nope" }, { _tag: "poke", label: 7 }, [1, 2], "text"]),
  },
  ({ noJson, body }) =>
    Effect.gen(function* () {
      const w = yield* world();

      yield* startHearer(w, "h:0", plain("h"), true);

      const exit = yield* Effect.exit(appSend(w, "h:0", NO_JSON[noJson]?.(), "bad-1"));

      expect(Exit.isFailure(exit) ? String(Cause.squash(exit.cause)) : "", "dies naming the rule").toContain(
        "a message sent on the ledger must be JSON",
      );
      expect((yield* inboxOf(w.raw, "h:0")).length, "nothing appended").toBe(0);

      yield* Effect.orDie(
        w.raw.append(InboxLedger.streamOf(nameOf("h:0")), EntryId.make("misfit"), { type: "message", body }),
      );
      yield* Effect.orDie(press(w.raw, "h:0", "good"));
      yield* untilHeard(w.lab, "h", 1);
      yield* settle();

      expect(
        heardOf(w.lab, "h").map((one) => one.label),
        "the next entry is read, the misfit never",
      ).toEqual(["good"]);
    }).pipe(Effect.scoped),
  check(30),
);

// ---- I15: Program's stamp

/** A program whose step uses a tool that appends to `notes/<label>` itself. */
const Write = Schema.TaggedStruct("write", { label: Schema.String });

const writer = Program.make("writer").pipe(
  Program.inputs(Write, (message) =>
    Tool.make("app.write", {
      parameters: Schema.String,
      execute: (label, key) =>
        Effect.flatMap(RemoteLedger, (ledger) =>
          Effect.orDie(ledger.append(`notes/${label}`, EntryId.make(key), { type: "note", body: label })),
        ),
    })(message.label),
  ),
);

// I15. Plant: fill the slot outside steps, and the plain send and the facts are red; take `at` from `Date.now()`, and the TestClock line is red.
it.effect.prop(
  "I15 property: Program's stamp: every entry a step writes, through a send or a tool's own append, carries `program: { reply: { process, delivery }, at }` with the step's process, its delivery id and the TestClock's time; entries written outside a step, facts, journal saves and plain sends, carry no `program` slot",
  { at: between(1_000_000, 2_000_000_000), label: pick(["a", "b", "c"]) },
  ({ at, label }) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(at);

      const w = yield* world({ stamp: true, journal: "ledger" });

      yield* startHearer(w, "h:0", plain("h"));
      yield* w.run(w.process.startChild({ name: nameOf("teller:1"), program: teller }, { id: "teller" }));
      yield* w.run(w.process.startChild({ name: nameOf("writer:1"), program: writer }, { id: "writer" }));
      yield* appSend(w, "teller:1", Tell.make({ to: "h:0", label }), "tell-1");
      yield* appSend(w, "writer:1", Write.make({ label }), "write-1");
      yield* untilHeard(w.lab, "h", 1);
      yield* settle(500);

      const told = (yield* inboxOf(w.raw, "h:0")).find((entry) => entry.id.startsWith("send:"));
      const note = (yield* entriesOf(w.raw, `notes/${label}`))[0];

      expect(told?.metadata["program"], "a send in a step").toEqual({
        reply: { process: "teller:1", delivery: "tell-1" },
        at,
      });
      expect(note?.metadata["program"], "a tool's own append").toEqual({
        reply: { process: "writer:1", delivery: "write-1" },
        at,
      });

      const outside = [
        ...(yield* inboxOf(w.raw, "teller:1")),
        ...(yield* inboxOf(w.raw, "writer:1")),
        ...(yield* entriesOf(w.raw, ProcessLedger.streamOf(nameOf("h:0")))),
        ...(yield* Effect.flatMap(Stream.runCollect(w.raw.streams("journal/")).pipe(Effect.orDie), (streams) =>
          Effect.forEach(streams, (stream) => entriesOf(w.raw, stream)),
        )).flat(),
      ];

      expect(outside.length, "entries written outside a step").toBeGreaterThan(3);

      for (const entry of outside) {
        expect(Object.hasOwn(entry.metadata, "program"), `${entry.stream} ${entry.id}: no program slot`).toBe(false);
      }
    }).pipe(Effect.scoped),
  check(20),
);

// ---- I16: a step links to the writer's span

// I16. Plant: make the writer's span the step's parent, and the parent line is red; decode `trace` strictly and die, and the malformed slot is
// red; keep the link only in memory, not in `Input`, and the run-again line is red; take a slot with empty ids as a link, and the empty slot is
// red.
it.effect.prop(
  "I16 property: a step links to the writer's span: for an entry with a well-formed `trace` slot, the step's span has exactly one link, to that span id, and that span is not its parent; a missing or malformed slot, or one with empty ids, gives no link and the entry is still handled; a step run again links too",
  { slot: pick(["trace", "badTrace", "emptyTrace", "none"] as const), n: between(1, 1000), again: pick([false, true]) },
  ({ slot, n, again }) =>
    Effect.gen(function* () {
      const traced = tracing();
      const w = yield* world();

      yield* startHearer(w, "h:0", { key: "h", dieOn: again ? "linked" : "", holdOn: "" }, true).pipe(
        Effect.withTracer(traced.tracer),
      );
      yield* Effect.orDie(press(w.raw, "h:0", "linked", metadataOf(slot, n, null)));
      yield* untilHeard(w.lab, "h", 1);
      yield* settle();

      const steps = traced
        .spans()
        .filter(
          (span) => span.name === "program.step" && span.attributes.get("kalfa.program.delivery") === "press-linked",
        );

      expect(steps.length, "the step ran, again when it died").toBe(again ? 2 : 1);

      for (const step of steps) {
        expect(step.links, `${slot}: its links`).toEqual(slot === "trace" ? [traceSlot(n).spanId] : []);
        expect(step.parent, "the writer's span is no parent").not.toBe(traceSlot(n).spanId);
      }
    }).pipe(Effect.scoped),
  check(30),
);

// ---- I17: a failed Ledger is ProgramUnavailable

const SEND_FAULTS = [
  ...FAILURES.map((failure) => ({ call: "read" as const, kind: "processes" as const, failure })),
  ...FAILURES.map((failure) => ({ call: "append" as const, kind: "inbox" as const, failure })),
  { call: "append" as const, kind: "inbox" as const, failure: "OtherAdmission" as const },
];

// I17, the send. Plant: answer a failure as success, and it is red; die with the bare failure, and the reason line is red.
it.effect.prop(
  "I17 property, the send: for every drawn fault on the send's read of the facts or its append to the inbox, the send dies with `ProgramUnavailable` whose `reason` is the failure; another admission's refusal is a defect with itself",
  { fault: pick(SEND_FAULTS) },
  ({ fault }) =>
    Effect.gen(function* () {
      const w = yield* world();

      yield* startHearer(w, "h:0", plain("h"));
      w.stood.failNext(fault.call, fault.kind, fault.failure);

      const exit = yield* Effect.exit(appSend(w, "h:0", Poke.make({ label: "x" }), "x-1"));
      const defect = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;

      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause), "it dies").toBe(true);

      if (fault.failure === "OtherAdmission") {
        expect(isRefused(defect), "the other admission's refusal, itself").toBe(true);

        return;
      }

      expect(Schema.is(JournalLedger.ProgramUnavailable)(defect), "ProgramUnavailable").toBe(true);
      expect((defect as { reason: { _tag: string } }).reason._tag, "with the failure as its reason").toBe(
        fault.failure,
      );
    }).pipe(Effect.scoped),
  check(30),
);

// I17, the reader. Plant: retry `BadRow`, and its line is red, the process lives; drop the failure without reporting it, and the reporter line
// is red; fail the input on `Unreachable`, and the process ends: red.
it.effect.prop(
  "I17 property, the reader: `Unreachable` and `StorageFailed` on the reader's read or wait reach `ErrorReporter` as `ProgramUnavailable` and the entry is handled after the next recheck; `BadRow` on its read or wait ends the process with `ProgramUnavailable`, never tried again",
  { failure: pick(FAILURES), call: pick(["read", "wait"] as const) },
  ({ failure, call }) =>
    Effect.gen(function* () {
      const heard = hearing();
      const w = yield* world({ recheck: "50 millis" });

      // Armed before the start, so the reader's first call of that kind fails.
      w.stood.failNext(call, "inbox", failure);
      yield* startHearer(w, "h:0", plain("h")).pipe(Effect.provide(heard.layer));
      yield* settle();

      if (failure === "BadRow") {
        yield* untilEffect(w.run(peek(nameOf("h:0"))), Option.isNone, "the process ended", 5_000);

        const facts = yield* entriesOf(w.raw, ProcessLedger.streamOf(nameOf("h:0")));
        const last = facts.at(-1)?.body as { reason?: unknown } | undefined;

        expect(last?.reason, "it ended on ProgramUnavailable").toEqual({
          _tag: "defect",
          class: classOf(new JournalLedger.ProgramUnavailable({ reason: failureOf(failure) })),
        });

        return;
      }

      yield* appSend(w, "h:0", Poke.make({ label: "x" }), "x-1");
      yield* settle();
      yield* TestClock.adjust("50 millis");
      yield* settle();
      yield* TestClock.adjust("50 millis");
      yield* settle();
      yield* untilHeard(w.lab, "h", 1);

      const unavailable = heard.heard
        .flatMap((cause) => cause.reasons)
        .flatMap((reason) =>
          Cause.isFailReason(reason) ? [reason.error] : Cause.isDieReason(reason) ? [reason.defect] : [],
        )
        .filter(Schema.is(JournalLedger.ProgramUnavailable));

      expect(
        unavailable.map((error) => error.reason._tag),
        "reported as ProgramUnavailable",
      ).toEqual([failure]);
    }).pipe(Effect.scoped),
  check(30),
);

// ---- I18: no field is a bare `by`

/** Every key an AST names, its own and every nested struct's, through unions, optional keys and transformations. */
const keysIn = (ast: SchemaAST.AST): ReadonlyArray<string> => {
  if (SchemaAST.isObjects(ast)) {
    return ast.propertySignatures.flatMap((property) => [String(property.name), ...keysIn(property.type)]);
  }

  return SchemaAST.isUnion(ast) ? ast.types.flatMap(keysIn) : [];
};

// I18. Plant: add a key `by` to `Slot`, and it is red.
it("I18 vector: no field is a bare `by`: no key of `ProcessLedger.Fact`, `InboxLedger.Slot` or `ProcessLedger.Settings` is `by`, and the slot holds exactly `reply` and `at`", () => {
  // vector: the schemas themselves are the input.
  for (const schema of [ProcessLedger.Fact, InboxLedger.Slot, ProcessLedger.Settings]) {
    expect(keysIn(schema.ast), "no by").not.toContain("by");
  }

  expect(keysIn(InboxLedger.Slot.ast).toSorted(), "the slot's keys").toEqual(["at", "delivery", "process", "reply"]);
});
