import { expect, it } from "@effect/vitest";
import { type Entry, Ledger, Revision, StorageFailed } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Fiber, Option, Redacted, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { delivery } from "./node.test-support.ts";
import { many } from "./RestartOffer.test-support.ts";
import { id, lab, read, wrap } from "./Send.test-support.ts";
import { acceptedOn, answering, askers, Decision, sentTo } from "./Send.ts";
import { quiet } from "./StartActs.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

type Draw = { id: number; word: number; order: boolean };
type Lab = Effect.Success<ReturnType<typeof lab>>;

/** One accepted send to a job, the messages that differ from it, and a way to bind as any caller. */
const accepted = Effect.fnUntraced(function* (draw: Draw) {
  const f = yield* lab(draw);
  const version = "version" + draw.word;
  const { to } = yield* f.start("public", "text", version);
  const args = { a: draw.id, b: draw.word };
  const list = [draw.id, draw.id + 1];
  const stored = { _tag: "work", args, list };
  const senders = draw.order ? ([f.guest, f.host] as const) : ([f.guest] as const);
  const sender = yield* f.install(senders);
  const answer = yield* sender.run(sender.p.submit(to, f.local, stored));
  if (!Decision.guards.accepted(answer)) return yield* Effect.die(new Error("not accepted"));
  const right = { recipient: to.id, program: "text", version };
  const bind = (
    { p }: Pick<Lab, "p">,
    input: Schema.Json,
    caller: {
      recipient: typeof Process.Id.Type | undefined;
      program: string;
      version: string;
    } = right,
  ) =>
    p
      .bind(caller.program, caller.version, delivery(answer.entry), input)
      .pipe(Effect.provideService(ProcessLedger.Recipient, caller.recipient));
  const different: Readonly<Record<string, Schema.Json>> = {
    "an extra key": { ...stored, more: draw.id },
    "an extra nested key": { ...stored, args: { ...args, more: null } },
    "a missing key": { _tag: stored._tag, args },
    "a missing nested key": { ...stored, args: { a: args.a } },
    "a changed value": { ...stored, args: { ...args, a: args.a + 1 } },
    "a reversed list": { ...stored, list: list.toReversed() },
    "a string": JSON.stringify(stored),
    null: null,
  };
  return { ...f, senders, stored, different, right, bind };
});

it.effect.prop(
  "SB1 bind takes only the stored message, and says invalid for any other and denied for any other caller",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { install, neighbor, senders, stored, different, right, bind } = yield* accepted(draw);
      const host = yield* install([yield* neighbor]);
      const { _tag, args, list } = stored;
      const reordered = { list, args: { b: args.b, a: args.a }, _tag };
      for (const [name, input] of Object.entries({ stored, reordered }))
        expect((yield* bind(host, input)).senders, name).toEqual(senders);
      for (const [name, input] of Object.entries(different))
        expect((yield* Effect.flip(bind(host, input))).reason, name).toBe("invalid");
      const strangers = {
        "another recipient": { ...right, recipient: id() },
        "no recipient": { ...right, recipient: undefined },
        "another program": { ...right, program: "other" },
        "another version": { ...right, version: right.version + "x" },
      };
      for (const [who, caller] of Object.entries(strangers))
        for (const [name, input] of Object.entries({ stored, ...different }))
          expect(
            (yield* Effect.flip(bind(host, input, caller))).reason,
            who + " with " + name,
          ).toBe("denied");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "SB2 bind says unavailable when the Ledger is down or the stored message no longer matches its receipt",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* accepted(draw);
      const { ledger, install, guest, computer, project, inbox, stored, different, bind } = f;
      const outages = {
        fails: Effect.fail(new StorageFailed({ cause: Redacted.make(new Error("down")) })),
        dies: Effect.die(new Error("down")),
      };
      for (const [how, outage] of Object.entries(outages))
        for (const nth of [1, 2, 3]) {
          let calls = 0;
          const down = Ledger.of({
            ...ledger,
            transaction: (step) =>
              Effect.suspend(() => (++calls === nth ? outage : ledger.transaction(step))),
          });
          const host = yield* install([guest], down, computer, project, true);
          // The message is compared after the second transaction, so only the right one reaches the third.
          for (const [name, input] of Object.entries(
            nth < 3 ? { stored, ...different } : { stored },
          )) {
            const at = `the Ledger ${how} at ${nth}, given ${name}`;
            calls = 0;
            expect((yield* Effect.flip(bind(host, input))).reason, at).toBe("unavailable");
            expect(calls, at).toBe(nth);
          }
        }
      for (const [name, message] of Object.entries(different)) {
        const alter = (entry: Entry): Entry => ({
          ...entry,
          body: { ...Schema.decodeUnknownSync(Schema.JsonObject)(entry.body), message },
        });
        const altered = wrap(ledger, (tx) => ({
          ...tx,
          get: (stream, key) =>
            stream === inbox ? Option.map(tx.get(stream, key), alter) : tx.get(stream, key),
        }));
        const host = yield* install([guest], altered, computer, project, true);
        for (const [given, input] of Object.entries({ original: stored, altered: message }))
          expect(
            (yield* Effect.flip(bind(host, input))).reason,
            `stored as ${name}, given the ${given}`,
          ).toBe("unavailable");
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "SB3 bind says invalid when the entry carries another sender's stamp, and unauthenticated once its sender lost access",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* accepted(draw);
      const { ledger, install, computer, project, inbox, senders, stored, bind, revoke } = f;
      const neighbor = yield* f.neighbor;
      // The neighbor is the guest's other key, so the same reader. The host is another person.
      const stamps = { "another sender": [f.host], "one sender more": [...senders, f.host] };
      for (const [name, chain] of Object.entries(stamps)) {
        const stamped = wrap(ledger, (tx) => ({
          ...tx,
          get: (stream, key) =>
            stream === inbox
              ? Option.map(tx.get(stream, key), (entry) => ({
                  ...entry,
                  metadata: { ...entry.metadata, identity: { _tag: "stamped", senders: chain } },
                }))
              : tx.get(stream, key),
        }));
        const host = yield* install([neighbor], stamped, computer, project, true);
        expect((yield* Effect.flip(bind(host, stored))).reason, name).toBe("invalid");
      }
      const host = yield* install([neighbor]);
      expect((yield* bind(host, stored)).senders).toEqual(senders);
      yield* revoke;
      expect((yield* Effect.flip(bind(host, stored))).reason).toBe("unauthenticated");
    }).pipe(Effect.scoped),
  depth,
);

/** One accepted send by the guest to a job in a room of its own, which the guest may use until `lose`. */
const teamed = Effect.fnUntraced(function* (draw: Draw, message?: Schema.Json) {
  const f = yield* lab(draw);
  const room = "team" + draw.word;
  yield* f.add("public", room, room, "own");
  yield* f.setup(room);
  yield* f.grant(room, "reader");
  yield* f.grant(room, "user");
  const { to, pid } = yield* f.start(room, "text", "version");
  const stored = message === undefined ? { _tag: "work", id: draw.id } : message;
  const sender = yield* f.install([f.guest]);
  const answer = yield* sender.run(sender.p.submit(to, f.local, stored));
  if (!Decision.guards.accepted(answer)) return yield* Effect.die(new Error("not accepted"));
  const { p } = yield* f.install([yield* f.neighbor]);
  const bind = p
    .bind("text", "version", delivery(answer.entry), stored)
    .pipe(Effect.provideService(ProcessLedger.Recipient, to.id));
  const lose = f.grant(room, "user", f.them, "Delete");
  /** The shared read, as the installer of this program makes it for this message, or as another caller does. */
  const ask = (
    other: {
      readonly recipient?: typeof Process.Id.Type | undefined;
      readonly name?: string;
      readonly version?: string;
      readonly id?: string;
      readonly ledger?: Ledger["Service"];
    } = {},
  ) => {
    const { recipient, name, version, id, ledger } = {
      recipient: to.id,
      name: "text",
      version: "version",
      id: answer.entry,
      ledger: f.ledger,
      ...other,
    };
    return askers(
      ledger,
      { project: f.project, place: f.computer },
      { name, version },
    )(delivery(id)).pipe(Effect.provideService(ProcessLedger.Recipient, recipient));
  };
  /** Who the answer to this message goes to, once somebody can take it. */
  const answered = (
    ledger: Ledger["Service"],
    held?: (process: typeof Process.Name.Type) => Effect.Effect<void>,
  ) =>
    answering(
      ledger,
      { project: f.project, place: f.computer },
      { name: "text", version: "version" },
    )(delivery(answer.entry), held).pipe(Effect.provideService(ProcessLedger.Recipient, to.id));
  /** The accepted messages of this program, or of another name or version, as this Ledger tells them. */
  const list = (
    other: {
      readonly name?: string;
      readonly version?: string;
      readonly ledger?: Ledger["Service"];
    } = {},
  ) => {
    const { ledger, ...program } = { name: "text", version: "version", ledger: f.ledger, ...other };
    return acceptedOn(ledger, { ...program, program: f.programs[0]! })(() => true);
  };
  const listed = [{ process: to.name, recipient: to.id, id: delivery(answer.entry) }];
  const life = {
    id: to.id,
    process: to.name,
    journal: to.name + "#" + to.id,
    program: "text",
    place: to.computer,
  };
  /** The steps of one process that goes down, is given up, comes back, and is stopped for good. */
  const steps = {
    down: f.fact({ _tag: "exited", pid, down: true, reason: { _tag: "defect", class: "Stop" } }),
    end: f.fact({ _tag: "ended", pid }),
    back: f.fact({ ...life, _tag: "started", pid: crypto.randomUUID() }),
    stop: f.fact({ _tag: "closing", process: to.name, id: to.id }),
    release: f.fact({ _tag: "released", process: to.name, id: to.id }),
  };
  const { entry } = answer;
  const { p: from, run } = sender;
  const more = { to, entry, p: from, run };
  return {
    ...f,
    ...more,
    bind,
    lose,
    regain: f.grant(room, "user"),
    ask,
    answered,
    list,
    listed,
    steps,
    stored,
  };
});

it.effect.prop(
  "SB4 bind says denied when its sender's key still works but its use of a private room is gone, and binds again once it is back",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { guest, bind, lose, regain } = yield* teamed(draw);
      expect((yield* bind).senders).toEqual([guest]);
      yield* lose;
      expect((yield* Effect.flip(bind)).reason).toBe("denied");
      yield* regain;
      expect((yield* bind).senders).toEqual([guest]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "SB5 an answer whose sender lost use of the room after bind fails denied and saves nothing, so it can be sent again",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { ledger, bind, lose } = yield* teamed(draw);
      const { answer } = yield* bind;
      const before = yield* read(ledger);
      yield* lose;
      for (const _again of [1, 2])
        expect((yield* Effect.flip(answer("token" + draw.word, null))).reason).toBe("denied");
      expect(yield* read(ledger)).toEqual(before);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "SB5 an answer whose process is held after bind saves no refusal, and is decided once the process is back",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { ledger, bind, steps } = yield* teamed(draw);
      const { answer } = yield* bind;
      const token = "token" + draw.word;
      yield* steps.down;
      yield* steps.end;
      const before = yield* read(ledger);
      expect((yield* Effect.flip(answer(token, null))).reason).toBe("denied");
      expect(yield* read(ledger)).toEqual(before);
      const decided = Effect.fnUntraced(function* (key: string) {
        expect(yield* answer(key, null)).toBe(false);
        return (yield* read(ledger)).at(-1)!.body;
      });
      yield* steps.back;
      // This program asks for nothing, so the back process is found and then refuses the answer itself.
      const refused = (reason: string) => ({ decision: { _tag: "refused", reason } });
      expect(yield* decided(token)).toMatchObject(refused("invalid"));
      yield* steps.stop;
      expect(yield* decided("other" + token)).toMatchObject(refused("NoProcess"));
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "SB5 an answer to a job that is down fails denied without use and saves nothing, and waits once its sender has use again",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { ledger, bind, lose, regain, steps } = yield* teamed(draw);
      const { answer } = yield* bind;
      const waiting = Stream.runHead(ledger.follow("os/pending", Revision.make(0)));
      const attempt = Effect.raceFirst(
        Effect.flip(answer("token" + draw.word, null)).pipe(Effect.map(({ reason }) => reason)),
        waiting.pipe(Effect.as("waiting")),
      );
      yield* steps.down;
      yield* lose;
      const before = yield* read(ledger);
      for (const _again of [1, 2]) expect(yield* attempt).toBe("denied");
      expect(yield* read(ledger)).toEqual(before);
      expect(yield* read(ledger, "os/pending")).toEqual([]);
      yield* regain;
      expect(yield* attempt).toBe("waiting");
      expect(yield* read(ledger)).toEqual(before);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: compare the words of an answer that still waits, and it is red: its sender hears that it was taken, and nobody ever reads it.
it.effect.prop(
  "SB5 an answer that waits for its process may change its words until the process is back, and then only the decided words count",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { ledger, bind, steps } = yield* teamed(draw);
      const { answer } = yield* bind;
      const token = "token" + draw.word;
      const before = yield* read(ledger);
      yield* steps.down;
      const saved = Stream.runHead(ledger.follow("os/pending", Revision.make(0)));
      yield* Effect.raceFirst(answer(token, "whole"), saved);
      expect(yield* read(ledger, "os/pending")).toHaveLength(1);
      expect(yield* read(ledger)).toEqual(before);
      const cut = yield* Effect.forkChild(answer(token, "cut"));
      yield* steps.back;
      yield* Fiber.join(cut);
      expect(yield* read(ledger)).toHaveLength(before.length + 1);
      expect((yield* Effect.flip(answer(token, "whole"))).reason).toBe("conflict");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "SB6 an asker is gone, held, without access or live, read in that order, whatever bind says",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { ledger, bind, lose, regain, ask, steps, stored } = yield* teamed(draw);
      // A step run again at boot can hand its use over before the new life is saved as started.
      const starting = wrap(ledger, (tx) => ({
        ...tx,
        read: (...args) => {
          const page = tx.read(...args);
          return { ...page, entries: page.entries.filter(({ type }) => type !== "started") };
        },
      }));
      expect(yield* ask({ ledger: starting }), "starting").toEqual({ _tag: "Held" });
      const live = { _tag: "Live", message: stored };
      const lost = { _tag: "Lost", message: stored };
      const reads = Effect.fnUntraced(function* (may: object, mayNot: object, at: string) {
        expect(yield* ask(), at).toEqual(may);
        yield* lose;
        expect(yield* ask(), at + ", no access").toEqual(mayNot);
        expect((yield* Effect.flip(bind)).reason, at).toBe("denied");
        yield* regain;
      });
      yield* reads(live, lost, "started");
      for (const step of ["down", "end"] as const) {
        yield* steps[step];
        yield* reads({ _tag: "Held" }, { _tag: "Held" }, step);
      }
      expect((yield* Effect.flip(bind)).reason, "a held process").toBe("denied");
      yield* steps.back;
      yield* reads(live, lost, "back");
      for (const step of ["stop", "release"] as const) {
        yield* steps[step];
        yield* reads({ _tag: "Gone" }, { _tag: "Gone" }, step);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "SB7 another process, program or version learns nothing of a saved request, nor does one that was never sent it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { ask } = yield* teamed(draw);
      for (const other of [
        { recipient: id() },
        { recipient: undefined },
        { name: "other" },
        { version: "version" + draw.word },
        { id: "other" + draw.id },
      ])
        expect(yield* ask(other), Object.keys(other)[0]).toEqual({ _tag: "Gone" });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "SB8 an asker that goes down during the read is held, never one without access, and a failed read is no outcome",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { ledger, lose, ask, steps } = yield* teamed(draw);
      yield* lose;
      expect((yield* ask())._tag).toBe("Lost");
      const met = (nth: number, meets: Effect.Effect<unknown, StorageFailed>) => {
        let calls = 0;
        return Ledger.of({
          ...ledger,
          transaction: (step) =>
            Effect.suspend(() =>
              ++calls === nth
                ? Effect.andThen(meets, ledger.transaction(step))
                : ledger.transaction(step),
            ),
        });
      };
      const cause = Redacted.make(new Error("down"));
      for (const nth of [1, 2, 3])
        for (const outage of [Effect.fail(new StorageFailed({ cause })), Effect.die(cause)])
          expect((yield* Effect.flip(ask({ ledger: met(nth, outage) }))).reason, "at " + nth).toBe(
            "unavailable",
          );
      const last = [1, 2, 3][draw.word % 3]!;
      const down = Effect.orDie(steps.down);
      expect((yield* ask({ ledger: met(last, down) }))._tag, "down at " + last).toBe("Held");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "AO4 a message is listed while its process holds its name, with access or without, and only for its own program and version",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { ledger, lose, regain, list, listed, steps } = yield* teamed(draw);
      const starting = wrap(ledger, (tx) => ({
        ...tx,
        read: (...args) => {
          const page = tx.read(...args);
          return { ...page, entries: page.entries.filter(({ type }) => type !== "started") };
        },
      }));
      expect(yield* list({ ledger: starting }), "starting").toEqual(listed);
      expect(yield* list({ name: "other" }), "another program").toEqual([]);
      expect(yield* list({ version: "version" + draw.word }), "another version").toEqual([]);
      const reads = Effect.fnUntraced(function* (expected: typeof listed, at: string) {
        expect(yield* list(), at).toEqual(expected);
        yield* lose;
        expect(yield* list(), at + ", no access").toEqual(expected);
        yield* regain;
      });
      yield* reads(listed, "started");
      for (const step of ["down", "end", "back"] as const) {
        yield* steps[step];
        yield* reads(listed, step);
      }
      for (const step of ["stop", "release"] as const) {
        yield* steps[step];
        yield* reads([], step);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "AO5 a Ledger that fails, dies or holds a damaged row gives a failure, never a shorter list",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { ledger, inbox, list } = yield* teamed(draw);
      const cause = Redacted.make(new Error("down"));
      for (const outage of [Effect.fail(new StorageFailed({ cause })), Effect.die(cause)])
        expect(
          (yield* Effect.flip(
            list({ ledger: Ledger.of({ ...ledger, transaction: () => outage }) }),
          )).reason,
        ).toBe("unavailable");
      const damage = (entry: Entry): Entry => ({ ...entry, body: null });
      for (const damaged of ["os/sends", inbox, "processes/" + inbox.slice("inbox/".length)]) {
        const source = wrap(ledger, (tx) => ({
          ...tx,
          get: (stream, key) =>
            stream === damaged ? Option.map(tx.get(stream, key), damage) : tx.get(stream, key),
          read: (stream, ...rest) => {
            const page = tx.read(stream, ...rest);
            return stream === damaged ? { ...page, entries: page.entries.map(damage) } : page;
          },
        }));
        expect((yield* Effect.flip(list({ ledger: source }))).reason, damaged).toBe("unavailable");
      }
    }).pipe(Effect.scoped),
  depth,
);

/** What a message to a program is, by hand: a wake holds nothing, and one with anything in it, or under another name, is a request. */
const messages: Readonly<Record<string, readonly [Schema.Json, "wake" | "request"]>> = {
  work: [{ _tag: "work", id: 1 }, "request"],
  "what a script is started with": [{ _tag: "@wake" }, "wake"],
  "what a program is started with": [{ _tag: "@wake", data: {} }, "wake"],
  "a wake that holds something": [{ _tag: "@wake", data: { id: 1 } }, "request"],
  "a wake with one more key": [{ _tag: "@wake", data: {}, more: null }, "request"],
  "another name": [{ _tag: "wake", data: {} }, "request"],
  nothing: [null, "request"],
};
const which = Arbitrary.schema(Schema.Literals(Object.keys(messages) as [string, ...string[]]));

// Plants: compare the version again, as `acceptedOn` does; leave out a process that is gone; name the recipient as the sender; skip
// `os/refusals`, or `os/pending`; list an answer that the process got from its own host; keep a wait that is decided; leave the wakes out;
// call every message a request, or every waiting one; judge a wake by its name alone.
it.effect.prop(
  "R9 `sentTo` has every message to a program, of any version and in any life, with who sent it and whether it is a wake, and each one still to be accepted",
  {
    ...draws,
    installed: draws.order,
    turned: draws.order,
    life: draws.id,
    first: which,
    next: which,
  },
  ({ installed, turned, life, first, next, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* teamed(draw, messages[first]![0]);
      const { ledger, to, steps, p, run, stored, local } = f;
      const program = f.programs[0]!;
      const version = installed ? "version" : "another";
      // Only a guard may save a refusal, so its row is shown here in place of one it saved. Law P5 of `Pause.test.ts` has a real one.
      const shown = wrap(ledger, (tx) => ({
        ...tx,
        get: (stream, key) =>
          turned && stream === "os/refusals" ? tx.get("os/sends", key) : tx.get(stream, key),
      }));
      const all = (name = "text") =>
        shown.transaction((tx) => sentTo(tx, { name, version, program }));
      const [saved] = yield* read(ledger);
      const { send } = Schema.decodeUnknownSync(
        Schema.Struct({ send: Schema.Struct({ issuer: Process.Id }) }),
      )(saved!.body);
      // The host's own answer to the job, which is no request of anybody.
      yield* (yield* f.bind).answer("token" + draw.word, stored);
      expect(yield* read(ledger)).toHaveLength(2);
      const path = [steps.down, steps.end, steps.stop, steps.release].slice(0, life % 5);
      for (const step of path) yield* step;
      const standing = (["live", "held", "held", "gone", "gone"] as const)[life % 5]!;
      const whole = yield* all();
      expect(whole.held).toEqual([]);
      expect(whole.sent).toHaveLength(1);
      const [one] = whole.sent;
      expect(one).toMatchObject({ issuer: send.issuer, id: f.entry, refused: turned });
      expect(yield* one!.kind, first).toBe(messages[first]![1]);
      expect(one!.to).toMatchObject({ name: to.name, id: to.id, standing });
      expect(one!.to.args).toBeUndefined();
      expect(yield* all("other")).toEqual({ sent: [], held: [] });
      if (path.length !== 1) return;
      // The process is down and may come back, so the next message waits in a place of its own until the process is back.
      const later = yield* Effect.forkChild(
        run(p.submit(to, delivery(local + "later"), messages[next]![0])),
      );
      yield* Stream.runHead(ledger.follow("os/pending", Revision.make(0)));
      const waits = yield* all();
      expect(waits.sent).toHaveLength(1);
      expect(waits.held.map((each) => [each.issuer, each.to.id])).toEqual([[send.issuer, to.id]]);
      expect(yield* waits.held[0]!.kind, next).toBe(messages[next]![1]);
      yield* steps.back;
      yield* Fiber.join(later);
      const back = yield* all();
      expect(yield* Effect.forEach(back.sent, ({ kind }) => kind)).toEqual(
        [first, next].map((each) => messages[each]![1]),
      );
      expect(back.held).toEqual([]);
      expect(back.sent.map((each) => each.to.standing)).toEqual(["live", "live"]);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 60, full: 240 }) } },
);

// Plants: look again on a clock while it is held; leave a held asker for ended.
it.effect.prop(
  "SB9 who answers a held process waits for that process's own facts, is told its name once, and looks no more often over days than over a second",
  {
    ...draws,
    days: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9 }))),
  },
  ({ days, ...draw }) =>
    Effect.gen(function* () {
      const { ledger, lose, regain, answered, steps, listed, stored } = yield* teamed(draw);
      const { process } = listed[0]!;
      let looks = 0;
      const counted = Ledger.of({
        ...ledger,
        transaction: (step) => Effect.suspend(() => (looks++, ledger.transaction(step))),
      });
      const held: string[] = [];
      const ask = answered(counted, (name) => Effect.sync(() => void held.push(name)));
      expect(yield* ask, "up").toEqual({ _tag: "Live", message: stored, process });
      expect(held).toEqual([]);
      yield* steps.down;
      const waits = yield* Effect.forkChild(ask);
      yield* quiet;
      yield* steps.end;
      yield* quiet;
      expect(held, "two facts, one word").toEqual([process]);
      const before = looks;
      for (let day = 0; day < days; day++) {
        yield* TestClock.adjust("1 day");
        yield* quiet;
      }
      expect(looks, "a hold costs no looks").toBe(before);
      // Its access is no fact of the process, so losing it wakes nobody.
      yield* lose;
      yield* quiet;
      expect(waits.pollUnsafe(), "still held").toBeUndefined();
      yield* steps.back;
      expect(yield* Fiber.join(waits), "back, no access").toEqual({
        _tag: "Lost",
        message: stored,
        process,
      });
      yield* regain;
      expect(yield* ask, "back").toEqual({ _tag: "Live", message: stored, process });
    }).pipe(Effect.scoped),
  depth,
);

// Plant: read the entry with a decode that throws, and the wait for it never ends.
it.effect.prop(
  "SB9 a saved entry that is no message to this process has nobody waiting, and a failed read of it is still a failed read",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { ledger, ask, answered, listed, stored } = yield* teamed(draw);
      const inbox = InboxLedger.streamOf(listed[0]!.process);
      const over = (alter: (entry: Entry) => Entry) =>
        wrap(ledger, (tx) => ({
          ...tx,
          get: (stream, key) =>
            stream === inbox ? Option.map(tx.get(stream, key), alter) : tx.get(stream, key),
        }));
      expect(yield* ask({ ledger: over((entry) => entry) })).toEqual({
        _tag: "Live",
        message: stored,
      });
      const { to, ...rest } = Schema.decodeUnknownSync(
        Schema.StructWithRest(Schema.Struct({ to: Schema.Record(Schema.String, Schema.Json) }), [
          Schema.Record(Schema.String, Schema.Json),
        ]),
      )((yield* read(ledger, inbox)).find(({ id }) => String(id) === listed[0]!.id)!.body);
      const damaged: Readonly<Record<string, (entry: Entry) => Entry>> = {
        "another type": (entry) => ({ ...entry, type: "note" }),
        "no body": (entry) => ({ ...entry, body: null }),
        "a missing field": (entry) => ({ ...entry, body: rest }),
        "another process": (entry) => ({
          ...entry,
          body: { ...rest, to: { ...to, id: crypto.randomUUID() } },
        }),
      };
      for (const [name, alter] of Object.entries(damaged)) {
        expect(yield* ask({ ledger: over(alter) }), name).toEqual({ _tag: "Gone" });
        expect(yield* answered(over(alter)), name).toEqual({ _tag: "Gone" });
      }
      const broken = over(() => {
        throw new Error("the disk");
      });
      expect((yield* Effect.flip(ask({ ledger: broken }))).reason).toBe("unavailable");
    }).pipe(Effect.scoped),
  depth,
);

// Plant: read how far the process's facts go in a transaction of its own.
it.effect.prop(
  "SB9 a fact saved right after any read of a look is answered with no time passing",
  {
    ...draws,
    by: Arbitrary.schema(Schema.Literals(["back", "stop"])),
    last: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 }))),
  },
  ({ by, last, ...draw }) =>
    Effect.gen(function* () {
      const { ledger, answered, steps, listed, stored } = yield* teamed(draw);
      yield* steps.down;
      yield* steps.end;
      let reads = 0;
      let after = 0;
      const saves = Ledger.of({
        ...ledger,
        transaction: (step) =>
          Effect.tap(ledger.transaction(step), () =>
            Effect.suspend(() => (++reads === after ? Effect.orDie(steps[by]) : Effect.void)),
          ),
      });
      const holds = yield* Effect.forkChild(answered(saves));
      yield* quiet;
      yield* Fiber.interrupt(holds);
      expect(reads, "a held look reads").toBeGreaterThan(0);
      // Counted from the last read of a look, since the one that finds it held comes last.
      after = reads - (last % reads);
      reads = 0;
      const waits = yield* Effect.forkChild(answered(saves));
      yield* quiet;
      expect(waits.pollUnsafe(), "answered").toBeDefined();
      expect(yield* Fiber.join(waits)).toEqual(
        by === "back"
          ? { _tag: "Live", message: stored, process: listed[0]!.process }
          : { _tag: "Gone" },
      );
    }).pipe(Effect.scoped),
  many,
);

it.effect.prop(
  "SB9 a stop or a release ends the wait for a held process at once, and a Ledger that fails while it waits is a failed read",
  { ...draws, by: Arbitrary.schema(Schema.Literals(["stop", "release", "outage"])) },
  ({ by, ...draw }) =>
    Effect.gen(function* () {
      const { ledger, answered, steps } = yield* teamed(draw);
      yield* steps.down;
      yield* steps.end;
      const cause = Redacted.make(new Error("down"));
      const broken = Ledger.of({
        ...ledger,
        wait: () => Effect.fail(new StorageFailed({ cause })),
      });
      const waits = yield* Effect.forkChild(
        Effect.result(answered(by === "outage" ? broken : ledger)),
      );
      yield* quiet;
      if (by !== "outage") {
        expect(waits.pollUnsafe(), "it waits").toBeUndefined();
        yield* steps[by];
      }
      const ended = yield* Fiber.join(waits);
      if (by === "outage") expect(ended).toMatchObject({ failure: { reason: "unavailable" } });
      else expect(ended).toMatchObject({ success: { _tag: "Gone" } });
    }).pipe(Effect.scoped),
  depth,
);
