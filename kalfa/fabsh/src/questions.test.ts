import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Queue, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { open, key, type, enter, escape, clear, strip } from "./terminal.test-support.ts";

it.effect.prop(
  "S10 only a visible, explicitly selected choice answers its original question",
  { n: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 24 })), text: Schema.String },
  ({ n, text }) =>
    Effect.gen(function* () {
      const change = yield* Queue.unbounded<void>();
      const first = {
        offer: "first",
        reference: "r",
        session: "original",
        requester: "me",
        agent: "scout",
        path: "~/bin/land.fab",
        revision: "v1",
        text:
          "marker\x1b[31m\n" + "🌿".repeat(n) + text + "\n" + "body\n".repeat(40) + "end-marker",
      };
      const second = { ...first, offer: "second", session: "different", agent: "other" };
      let items = [first];
      const answers: string[] = [];
      const ui = {
        changes: Stream.fromQueue(change),
        read: Effect.sync(() => items),
        answer: (id: string, a: "share" | "cancel") =>
          Effect.sync(() => {
            answers.push(id + "-" + a);
            return "Closed" as const;
          }),
      };
      const tab = key("tab");
      const pipe = yield* open(undefined, { canPrompt: false }, {}, ui);
      yield* pipe.send(tab, key("right"), enter);
      yield* pipe.end;
      yield* Fiber.join(pipe.fiber);
      expect(pipe.output.join("")).not.toContain("marker");
      const size = { columns: 90 + n, rows: 18 };
      const term = yield* open(
        () => Effect.die("private answer submitted as line"),
        { size },
        {},
        ui,
      );
      yield* term.show({
        refresh: Effect.succeed({
          actors: new Map(),
          programs: new Map(),
          taken: new Set<string>(),
          imports: new Map([["/work", ["land"]]]),
        }),
      });
      yield* Effect.repeat(Effect.yieldNow, { times: 100 });
      yield* term.send(type("from /work use la"), tab);
      expect(yield* term.until("from /work use land")).not.toContain("marker");
      yield* term.send(clear, tab);
      const preview = yield* term.until("marker");
      expect(preview).toContain("original");
      expect(preview).not.toContain("\x1b[31m");
      expect(preview).toContain("Share once");
      yield* term.send(enter, escape);
      yield* term.until("> ");
      items = [first, second];
      yield* Queue.offer(change, undefined);
      yield* term.until("@other");
      yield* term.send({ ...tab, key: { ...tab.key, shift: true } });
      yield* term.until("different");
      yield* term.resize({ columns: 12, rows: 3 });
      yield* term.until("Resize");
      yield* term.send(key("right"), enter);
      yield* term.resize(size);
      yield* term.until("different");
      yield* term.send(enter, tab, tab);
      yield* term.until("original");
      yield* term.send(...Array.from({ length: 50 }, () => key("down")));
      yield* term.until("end-marker");
      items = [second, first];
      yield* Queue.offer(change, undefined);
      yield* term.send(key("right"), enter, enter);
      yield* term.until("Closed");
      expect(answers).toEqual(["first-share"]);
      yield* term.send(tab, key("left"), enter);
      yield* term.until("Enter to Cancel");
      yield* term.until("Closed");
      expect(answers).toEqual(["first-share", "second-cancel"]);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 3 } },
);

const question = (i: number) => ({
  offer: "offer" + i,
  reference: "request-" + i,
  requester: "me",
  agent: "scout" + i,
  path: "~/bin/land.fab",
  revision: "v1",
  session: "session-" + i,
  text: "private-script-" + i,
});
const forward = key("tab");
const backward = { ...forward, key: { ...forward.key, shift: true } };
const pane = { size: { columns: 90, rows: 24 }, canColor: true };

it.effect.prop(
  "S10 four waiting rows keep their age and order and Tab stops at both ends",
  { n: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 30 })) },
  ({ n }) =>
    Effect.gen(function* () {
      const change = yield* Queue.unbounded<void>();
      const ordered = [1, 2, 3, 4].map((i) => question(n + i));
      let items = ordered;
      const t = yield* open(
        undefined,
        pane,
        {},
        {
          changes: Stream.fromQueue(change),
          read: Effect.sync(() => items),
          answer: () => Effect.die("unexpected answer"),
        },
      );
      yield* Effect.repeat(Effect.yieldNow, { times: 80 });
      const waiting = t.output.at(-1)!;
      const lines = waiting.split("\r\n").filter((l) => l.includes("waiting"));
      expect(lines).toHaveLength(3);
      for (const [i, line] of lines.entries()) {
        expect(strip(line)).toContain("@" + ordered[i]!.agent);
        expect(strip(line)).toContain("only you may");
        expect(strip(line)).toContain("waiting 0m");
        expect(line.includes("<tab>")).toBe(i === 0);
        expect(line.includes("\x1b[38;")).toBe(i === 0);
      }
      expect(strip(lines[2]!)).toContain("+1 more");
      expect(waiting).not.toContain("private-script");
      yield* TestClock.adjust(n * 60000);
      items = [...ordered].reverse();
      yield* Queue.offer(change, undefined);
      yield* t.until("waiting " + n + "m");
      for (const q of ordered) {
        yield* t.send(forward);
        const frame = yield* t.until(q.text);
        expect(strip(frame)).toContain("<tab> @" + q.agent);
        expect(strip(frame)).toContain("waiting " + n + "m");
        expect(frame.split("\x1b[38;")).toHaveLength(2);
      }
      yield* t.send(forward);
      expect(yield* t.until("> ")).not.toContain("private-script");
      for (const q of items) {
        yield* t.send(backward);
        yield* t.until(q.text);
      }
      yield* t.send(backward);
      expect(yield* t.until("> ")).not.toContain("private-script");
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 3 } },
);

it.effect.prop(
  "S11 waiting and settlement name the same offer beside an older placement",
  { n: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 30 })) },
  ({ n }) =>
    Effect.gen(function* () {
      const change = yield* Queue.unbounded<void>();
      const fresh = question(n);
      const old = { ...question(n + 1), status: "Placed in inbox" as const };
      let items: readonly import("./terminal.ts").Question[] = [fresh];
      const t = yield* open(
        undefined,
        pane,
        {},
        {
          changes: Stream.fromQueue(change),
          read: Effect.sync(() => items),
          answer: () => Effect.succeed("Waiting"),
        },
      );
      yield* Effect.repeat(Effect.yieldNow, { times: 80 });
      yield* t.send(forward, key("right"), enter);
      yield* t.until("Waiting");
      items = [old, { ...fresh, status: "Closed" }];
      yield* Queue.offer(change, undefined);
      yield* Effect.repeat(Effect.yieldNow, { times: 80 });
      expect(strip(t.output.at(-1)!)).toContain("Closed · @" + fresh.agent);
      expect(strip(t.output.at(-1)!)).not.toContain("Placed in inbox");
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 3 } },
);

it.effect.prop(
  "S10 the optional waiting row preference slides with the selected answer",
  { waiting: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2 })) },
  ({ waiting }) =>
    Effect.gen(function* () {
      const items = [1, 2, 3, 4].map(question);
      const t = yield* open(
        undefined,
        pane,
        { waiting },
        {
          changes: Stream.empty,
          read: Effect.succeed(items),
          answer: () => Effect.die("unexpected answer"),
        },
      );
      yield* Effect.repeat(Effect.yieldNow, { times: 80 });
      const resting = strip(t.output.at(-1)!);
      expect(resting.split("waiting ")).toHaveLength(waiting + 1);
      expect(resting).toContain("+" + (items.length - waiting) + " more");
      yield* t.send(backward);
      const selected = strip(yield* t.until(items[3]!.text));
      expect(selected).toContain("<tab> @scout4");
      expect(selected.split("waiting ")).toHaveLength(waiting + 1);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 3 } },
);

it.effect.prop(
  "S10 F15 Tab reaches both waiting questions and Enter answers only the displayed one",
  { n: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 30 })), kill: Schema.Boolean },
  ({ n, kill }) =>
    Effect.gen(function* () {
      const file = question(n);
      const job = {
        id: "job-" + n,
        line: (kill ? "kill" : "stop") + " @job" + n + " --yes",
        details: ["Ends this job"],
      } as const;
      const answers: string[] = [];
      const t = yield* open(
        (text, _id, ref) =>
          Effect.sync(() => {
            expect(text).toBe(job.line);
            answers.push("job " + ref);
            return { _tag: "local" } as const;
          }),
        pane,
        {},
        {
          changes: Stream.empty,
          read: Effect.succeed([file]),
          answer: (offer, action) =>
            Effect.sync(() => {
              answers.push(action + " " + offer);
              return "Closed" as const;
            }),
        },
        { recovered: Effect.succeed([job]) },
      );
      const latest = Effect.repeat(Effect.yieldNow, { times: 100 }).pipe(
        Effect.map(() => strip(t.output.at(-1)!)),
      );
      expect(yield* latest).toContain(job.line);
      expect(yield* latest).toContain(file.agent);
      yield* t.send(forward);
      expect(yield* latest).toContain("> " + job.line);
      yield* t.send(forward);
      expect(yield* latest).toContain(file.text);
      yield* t.send(key("right"), backward);
      expect(yield* latest).toContain("> " + job.line);
      yield* t.send(backward);
      expect(yield* latest).not.toContain(file.text);
      yield* t.send(backward);
      expect(yield* latest).toContain(file.text);
      yield* t.send(enter);
      expect(yield* latest).toContain("Choose with left or right");
      expect(answers).toEqual([]);
      yield* t.send(key("left"), enter);
      expect(yield* latest).toContain("Closed");
      expect(answers).toEqual(["cancel " + file.offer]);
      yield* t.send(forward, enter);
      yield* t.end;
      yield* Fiber.join(t.fiber);
      expect(answers).toEqual(["cancel " + file.offer, "job " + job.id]);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 3 } },
);

it.effect.prop(
  "S10 F15 Tab leaves a pending read alive, ignores its stale answer and closes it on exit",
  { n: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 30 })), kill: Schema.Boolean },
  ({ n, kill }) =>
    Effect.gen(function* () {
      const source = (kill ? "kill" : "stop") + " @job" + n;
      const line = source + " --yes";
      const offer = (detail: string) =>
        ({
          _tag: "confirmationRequired",
          question: { id: "job-" + n, line, details: [detail] },
        }) as const;
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const closing = yield* Deferred.make<void>();
      const interrupted = yield* Deferred.make<void>();
      let refresh = Deferred.succeed(started, undefined).pipe(
        Effect.andThen(Deferred.await(release)),
        Effect.as(offer("obsolete")),
      );
      const t = yield* open(
        () => Effect.succeed(offer("original cost")),
        pane,
        () => refresh.pipe(Effect.onInterrupt(() => Deferred.succeed(interrupted, undefined))),
        {
          read: Effect.succeed([question(n)]),
          changes: Stream.empty,
          answer: () => Effect.die("unexpected answer"),
        },
      );
      yield* t.send(type(source), enter);
      yield* t.until("original cost");
      yield* t.send(forward);
      yield* Deferred.await(started);
      refresh = Effect.succeed(offer("current cost"));
      yield* t.send(forward);
      yield* t.until(question(n).text);
      yield* t.send(backward);
      yield* t.until("> " + line);
      yield* Deferred.succeed(release, undefined);
      yield* t.until("current cost");
      expect(yield* Deferred.isDone(interrupted)).toBe(false);
      expect(t.output.join("")).not.toContain("obsolete");
      refresh = Deferred.succeed(closing, undefined).pipe(Effect.andThen(Effect.never));
      yield* t.send(backward);
      yield* Deferred.await(closing);
      yield* Fiber.interrupt(t.fiber);
      expect(yield* Deferred.isDone(interrupted)).toBe(true);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 3 } },
);

// Plants: give the count its row first, and the question loses one. Drop the alert while the questions load, and nothing rings. Leave the
// question on the screen unchecked when the count changes, and no second read comes.
it.effect.prop(
  "S10 F15 the unread count takes only a spare row beside a stop question, a new count keeps the question and its answer, and an alert before the first prompt still rings once",
  {
    n: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 30 })),
    rows: Schema.Int.check(Schema.isBetween({ minimum: 3, maximum: 6 })),
    kill: Schema.Boolean,
  },
  ({ n, rows, kill }) =>
    Effect.gen(function* () {
      const job = {
        id: "job-" + n,
        line: (kill ? "kill" : "stop") + " @job" + n + " --yes",
        details: ["Ends this job"],
      } as const;
      const count = (unread: number, alert: boolean) =>
        ({
          unread,
          mentions: 0,
          mode: "all",
          flagged: true,
          alert,
          waiting: false,
          gap: undefined,
        }) as const;
      const counts = yield* Queue.unbounded<ReturnType<typeof count>>();
      const release = yield* Deferred.make<void>();
      const answers: (string | undefined)[] = [];
      let reads = 0;
      const quiet = Effect.repeat(Effect.yieldNow, { times: 200 });
      const opening = yield* open(
        (text, _id, ref) =>
          Effect.sync(() => {
            answers.push(text + " " + ref);
            return { _tag: "local" } as const;
          }),
        { label: "room", destination: "public", size: { columns: 60, rows } },
        {},
        undefined,
        {
          membership: { joined: true, revision: 1 },
          reminders: { changes: Stream.fromQueue(counts), act: () => Effect.void },
          readNotices: Effect.succeed([]),
          recovered: Effect.suspend(() => {
            reads++;
            return Effect.as(Deferred.await(release), [job]);
          }),
        },
      ).pipe(Effect.forkScoped);
      yield* quiet;
      yield* Queue.offer(counts, count(n, true));
      yield* quiet;
      yield* Deferred.succeed(release, undefined);
      const t = yield* Fiber.join(opening);
      const shown = Effect.map(quiet, () => strip(t.output.at(-1)!));
      const spare = rows > job.details.length + 2;
      const check = Effect.fnUntraced(function* (unread: number) {
        const frame = yield* shown;
        expect(frame).toContain("? Tab  " + job.line);
        expect(frame).toContain(job.details[0]);
        if (spare) expect(frame).toContain(unread + " unread · 0 mentions\r\n");
        else expect(frame).not.toContain("unread");
      });
      yield* check(n);
      const bells = () => t.output.join("").split("\x07").length - 1;
      expect(bells()).toBe(1);
      const before = reads;
      const drawn = t.output.length;
      yield* Queue.offer(counts, count(n + 1, false));
      if (spare) {
        yield* check(n + 1);
        expect(reads).toBeGreaterThan(before);
      } else {
        // With no room for the count nothing above the prompt is drawn again, so the question stays where it is.
        yield* quiet;
        expect(t.output.slice(drawn).join("")).not.toMatch(/\p{Cc}\[\d+A/u);
      }
      expect(bells()).toBe(1);
      yield* t.send(key("tab"), enter);
      yield* t.end;
      yield* Fiber.join(t.fiber);
      expect(answers).toEqual([job.line + " " + job.id]);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 8 } },
);
