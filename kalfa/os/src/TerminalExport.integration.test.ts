import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { ConnectWait } from "@kalfa/transport";
import {
  Cause,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Option,
  Queue,
  Scope,
  Stream,
  Terminal,
} from "effect";
import { TerminalCapabilities } from "effect/cli";
import { TestClock } from "effect/testing";

import { connect } from "./Connection.ts";
import { delivery } from "./node.test-support.ts";
import { history, inputs, interrupt } from "./Posts.test-support.ts";
import { network, wire } from "./Routing.test-support.ts";
import type { SendFailed } from "./Send.ts";
import { inTerminal, type Update } from "./Terminal.ts";
import { depth } from "./Tree.test-support.ts";

const key = (name: string, input?: string): Terminal.UserInput => ({
  input: Option.fromUndefinedOr(input),
  key: { name, ctrl: false, meta: false, shift: false },
});
const type = (text: string) => key("", text);
const enter = key("return");
const escape = key("escape");
const toggle = key("tab");

it.effect.prop(
  "E9 look-back saves the verified room once without submitting the draft or retaining consent",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, A, host } = yield* network(draw);
      const sent: boolean[] = [];
      const waiting = yield* Queue.unbounded<void>();
      const release = yield* Queue.unbounded<void>();
      let held = false;
      const watched = {
        ...host,
        exchange: (binding, op) =>
          Effect.gen(function* () {
            if (op._tag === "exportRoom") {
              sent.push(op.choice.includeMine);
              if (held) {
                yield* Queue.offer(waiting, undefined);
                yield* Queue.take(release);
              }
            }
            return yield* host.exchange(binding, op);
          }),
      } satisfies typeof host;
      const prepared = yield* a.home.saved;
      const signer = yield* a.home.signer(prepared);
      const link = yield* connect(yield* wire(watched), prepared, signer);
      let live = link;
      const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const keys = yield* Queue.unbounded<Terminal.UserInput, Cause.Done>();
      const sizes = yield* Queue.unbounded<Terminal.Size, Cause.Done>();
      const frames = yield* Queue.unbounded<string>();
      const send = (...inputs: Terminal.UserInput[]) => Queue.offerAll(keys, inputs);
      yield* Queue.offer(sizes, { columns: 240, rows: 8 });
      let slow = false;
      const resume = yield* Queue.unbounded<void>();
      const service = Terminal.make({
        rows: Effect.succeed(8),
        columns: Effect.succeed(240),
        size: Effect.succeed(sizes),
        readInput: Effect.succeed(keys),
        readLine: Effect.die("unexpected second reader"),
        display: (bytes) =>
          Queue.offer(frames, bytes).pipe(
            Effect.andThen(
              slow && bytes.includes("Saving history") ? Queue.take(resume) : Effect.void,
            ),
          ),
      });
      const entered = yield* Queue.unbounded<void>();
      let hold = false;
      let offline = false;
      const lost = interrupt(link, "exportRoom", false);
      const started = yield* Queue.unbounded<void>();
      const remote = A.remote({
        ...link,
        exchange: (op) =>
          Effect.gen(function* () {
            if (op._tag === "exportRoom" && held) yield* Queue.offer(started, undefined);
            return yield* (offline ? lost.link : live).exchange(op);
          }).pipe(
            Effect.tap(() =>
              op._tag === "exportRoom" && hold
                ? Queue.offer(entered, undefined).pipe(Effect.andThen(Effect.never))
                : Effect.void,
            ),
          ),
      });
      const pin = yield* remote.posts.open("/public");
      const fiber = yield* f.run(inTerminal(f.p.fabsh({ remote }), "/public", Stream.empty)).pipe(
        Effect.provideService(Terminal.Terminal, service),
        Effect.provideService(TerminalCapabilities.TerminalCapabilities, {
          canPrompt: true,
          canColor: false,
          canAnimate: true,
        }),
        Effect.forkScoped,
      );
      const see = (part: string, alternate?: string) =>
        Effect.raceFirst(
          Effect.gen(function* () {
            for (;;) {
              const frame = yield* Queue.take(frames);
              if (frame.includes(part) || (alternate && frame.includes(alternate))) return frame;
            }
          }),
          Fiber.join(fiber).pipe(Effect.andThen(Effect.die("terminal ended early"))),
        );
      yield* see("> ");
      const draft = "draft-" + draw.word;
      yield* send(type(draft), key("left"), key("pageup"));
      expect(yield* see("Join for updates")).toContain("e Export history");
      const choose = Effect.fnUntraced(function* (format: "text" | "jsonl") {
        yield* send(type("e"));
        const offered = yield* see("JSON Lines");
        expect(offered).toContain("Text");
        expect(offered).toContain("[ ] Include my private replies");
        yield* send(type(format === "text" ? "t" : "j"));
        yield* see("Save as");
      });
      for (const format of ["text", "jsonl"] as const) {
        yield* choose(format);
        const empty = join(dir, "empty." + format);
        yield* send(type(empty), enter);
        yield* see("Saved through empty history");
        expect(readFileSync(empty, "utf8")).toBe(
          format === "text" ? "public · through empty history\n" : "",
        );
      }
      yield* send(type("j"));
      yield* see("Joined for updates");
      const words = "visible-" + draw.id + draw.text + "\n試";
      yield* remote.posts.submit(pin, delivery("live"), words);
      yield* send(type("h"));
      yield* see("visible-" + draw.id);
      yield* Queue.offer(sizes, { columns: 100, rows: 4 });
      yield* see("> " + draft);
      yield* send(key("pageup"));
      expect(yield* see("e Export history")).toContain("visible-" + draw.id);
      yield* Queue.offer(sizes, { columns: 240, rows: 8 });
      yield* send(key(draw.order ? "up" : "pageup"));
      const pending = A.remote(interrupt(link, "post", false).link).posts;
      yield* pending.submit(pin, delivery("missing"), "private draft");
      yield* A.sync(link);
      const before = yield* history(f.ledger);
      for (const format of ["text", "jsonl"] as const) {
        yield* choose(format);
        yield* send(toggle, escape);
        yield* see("Canceled");
        yield* choose(format);
        const path = join(dir, "saved." + format);
        const expected = yield* remote.posts.exportRoom(pin, { format, includeMine: true });
        expect(expected.body).toContain("Message not posted.");
        expect(expected.body).toContain(JSON.stringify(words).slice(1, -1));
        // An already queued Escape reaches a slow writer only after the file is complete.
        slow = true;
        held = true;
        yield* send(toggle, type(path), enter);
        yield* see("Saving history");
        yield* Queue.take(started);
        yield* Queue.take(waiting);
        yield* send(escape);
        yield* Effect.repeat(Queue.size(keys), { until: (size) => size === 0 });
        held = false;
        yield* Queue.offer(release, undefined);
        yield* Effect.repeat(Effect.yieldNow, {
          until: () =>
            existsSync(path) && !readdirSync(dir).some((name) => name.startsWith(".history-")),
        });
        slow = false;
        yield* Queue.offer(resume, undefined);
        const outcome = yield* see("Saved through", "Canceled");
        expect(readFileSync(path, "utf8")).toBe(expected.body);
        expect(outcome).toContain("Saved through " + expected.through);
        yield* choose(format);
        yield* send(type(path), enter);
        yield* see("Could not save");
        expect(readFileSync(path, "utf8")).toBe(expected.body);
        const out = join(dir, "canceled");
        offline = true;
        yield* choose(format);
        yield* send(toggle, type(out), enter);
        yield* see("Could not save");
        offline = false;
        hold = true;
        yield* choose(format);
        yield* send(toggle, type(out), enter);
        yield* Queue.take(entered);
        yield* send(escape);
        yield* see("Canceled");
        expect(existsSync(out)).toBe(false);
        hold = false;

        // The host is still reading this time. Escape must discard just this reply.
        const fresh = join(dir, "fresh." + format);
        const publicFile = yield* remote.posts.exportRoom(pin, { format, includeMine: false });
        const first = sent.length;
        held = true;
        yield* choose(format);
        yield* send(toggle, type(out), enter);
        yield* Queue.take(started);
        yield* Queue.take(waiting);
        yield* send(escape);
        yield* see("Canceled");
        // Cancel a second attempt queued behind the in-flight read before the host sees it.
        yield* choose(format);
        yield* send(toggle, type(out), enter);
        yield* see("Saving history");
        yield* Queue.take(started);
        yield* send(escape);
        yield* see("Canceled");
        held = false;
        yield* Queue.offer(release, undefined);
        const current = yield* Effect.result(remote.posts.open("/public"));
        expect(current._tag === "Failure" ? current.failure.reason : current.success).toEqual(pin);
        yield* choose(format);
        yield* send(type(fresh), enter);
        yield* see("Saved through " + publicFile.through);
        expect(readFileSync(fresh, "utf8")).toBe(publicFile.body);
        expect(existsSync(out)).toBe(false);
        expect(sent.slice(first)).toEqual([true, false]);
      }
      // The client's end closes while the host is still reading.
      const client = yield* Scope.make();
      live = yield* connect(yield* wire(watched), prepared, signer).pipe(Scope.provide(client));
      held = true;
      yield* choose("jsonl");
      yield* send(type(join(dir, "lost")), enter);
      yield* see("Saving history");
      yield* Queue.take(waiting);
      yield* Scope.close(client, Exit.void);
      yield* Effect.repeat(Effect.yieldNow, {
        until: () => !readdirSync(dir).some((name) => name.startsWith(".history-")),
      });
      yield* Effect.repeat(Effect.yieldNow, { times: 200 });
      expect((yield* Queue.clear(frames)).join("")).toContain("Could not save history");
      held = false;
      live = link;
      expect(yield* history(f.ledger)).toEqual(before);
      yield* send(escape, type("X"));
      yield* see(draft.slice(0, -1) + "X" + draft.slice(-1));
      yield* send(key("pageup"));
      yield* see("Joined for updates");
      hold = true;
      yield* choose("jsonl");
      yield* send(toggle, type(join(dir, "closed")), enter);
      yield* Queue.take(entered);
      yield* Queue.end(keys);
      yield* Fiber.join(fiber);
      expect(readdirSync(dir).sort()).toEqual([
        "empty.jsonl",
        "empty.text",
        "fresh.jsonl",
        "fresh.text",
        "saved.jsonl",
        "saved.text",
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

// Files and keys are worked on by other threads, so counting turns is not enough on a busy
// machine. Each round also waits for work given to those threads after everything before it.
const round = Effect.andThen(
  Effect.repeat(Effect.yieldNow, { times: 30 }),
  Effect.promise(() =>
    Promise.all(
      Array.from({ length: 8 }, () => crypto.subtle.digest("SHA-256", new Uint8Array(1))),
    ),
  ),
);
// One slow file call can outlast all of that, so only rounds with no file call open count.
const filing = () => process.getActiveResourcesInfo().some((name) => name.startsWith("FSReq"));
const settle = Effect.gen(function* () {
  for (let quiet = 0; quiet <= 20; quiet = filing() ? 0 : quiet + 1) yield* round;
});

/** One signed-in person's terminal, joined to the room, over the connection it really uses. */
const joined = Effect.fnUntraced(function* (draw: Parameters<typeof network>[0]) {
  const { f, a, b, A, B, open, host } = yield* network(draw);
  const release = yield* Deferred.make<void>();
  const sent: string[] = [];
  const wait: { held?: string } = {};
  const prepared = yield* a.home.saved;
  const link = yield* connect(
    yield* wire({
      ...host,
      exchange: (binding, op) =>
        Effect.suspend(() => {
          if (op._tag === "exportRoom") sent.push(op.choice.format + op.choice.includeMine);
          if (op._tag !== wait.held) return Effect.void;
          delete wait.held;
          return Deferred.await(release);
        }).pipe(Effect.andThen(host.exchange(binding, op))),
    }),
    prepared,
    yield* a.home.signer(prepared),
  );
  const served = yield* Effect.forkScoped(Effect.result(link.serve));
  const asked: string[] = [];
  const remote = A.remote({
    ...link,
    exchange: (op) =>
      Effect.suspend(() => {
        asked.push(op._tag);
        return link.exchange(op);
      }),
  });
  const peer = B.remote(yield* open(b)).posts;
  const pin = yield* peer.open("/public");
  const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  const keys = yield* Queue.unbounded<Terminal.UserInput, Cause.Done>();
  const sizes = yield* Queue.unbounded<Terminal.Size, Cause.Done>();
  const updates = yield* Queue.unbounded<Update>();
  const output: string[] = [];
  yield* Queue.offer(sizes, { columns: 240, rows: 8 });
  const fiber = yield* f
    .run(inTerminal(f.p.fabsh({ remote }), "/public", Stream.fromQueue(updates)))
    .pipe(
      Effect.provideService(
        Terminal.Terminal,
        Terminal.make({
          rows: Effect.succeed(8),
          columns: Effect.succeed(240),
          size: Effect.succeed(sizes),
          readInput: Effect.succeed(keys),
          readLine: Effect.die("unexpected second reader"),
          display: (bytes) => Effect.sync(() => void output.push(bytes)),
        }),
      ),
      Effect.provideService(TerminalCapabilities.TerminalCapabilities, {
        canPrompt: true,
        canColor: false,
        canAnimate: true,
      }),
      Effect.forkScoped,
    );
  const until = (done: () => boolean) =>
    Effect.repeat(Effect.yieldNow, { until: done }).pipe(
      Effect.raceFirst(Fiber.join(fiber).pipe(Effect.andThen(Effect.die("terminal ended early")))),
    );
  // Look only at what the screen shows from here on.
  const see = Effect.fnUntraced(function* (part: string, from = output.length) {
    yield* until(() => output.slice(from).some((frame) => frame.includes(part)));
    return output.at(-1)!;
  });
  const press = Effect.fnUntraced(function* (part: string, ...typed: Terminal.UserInput[]) {
    const from = output.length;
    yield* Queue.offerAll(keys, typed);
    return yield* see(part, from);
  });
  // Look-back has the terminal's second screen to itself.
  const lookBack = () => {
    const all = output.join("");
    return all.lastIndexOf("\x1b[?1049h") > all.lastIndexOf("\x1b[?1049l");
  };
  yield* see("> ", 0);
  yield* press("Join for updates", key("pageup"));
  yield* press("Joined for updates", type("j"));
  // Hold the next answer to this operation until `release`.
  const hold = (op: string) => {
    wait.held = op;
  };
  const caught = until(() => wait.held === undefined);
  const clean = () => !readdirSync(dir).some((name) => name.startsWith(".history-"));
  const save = Effect.fnUntraced(function* (path: string) {
    yield* press("JSON Lines", type("e"));
    yield* press("[x] Include", toggle);
    yield* press("Save as", type("t"));
    yield* press("Saving history", type(path), enter);
    yield* until(() => asked.includes("exportRoom"));
  });
  return {
    link,
    peer,
    pin,
    dir,
    keys,
    updates,
    output,
    fiber,
    served,
    release,
    sent,
    until,
    see,
    press,
    hold,
    caught,
    settle,
    clean,
    save,
    lookBack,
  };
});

// The connection waits ten seconds for a reply. `at` is when this one comes.
const arrivals = { before: 9, at: 10, after: 11, never: undefined };
const exits = {
  none: [],
  escape: [escape],
  "ctrl-c": [{ ...key("c"), key: { ...key("c").key, ctrl: true } }],
  closed: "end",
} as const;
for (const [exit, pressed] of Object.entries(exits))
  for (const stage of ["queued", "sent", "failed", "saving"] as const)
    it.effect.prop(
      "E16 the joined terminal " +
        (exit === "closed" ? "leaves no staged file" : "reads and saves again") +
        " after " +
        exit +
        " during an export that is " +
        stage,
      inputs,
      (draw) =>
        Effect.gen(function* () {
          // Also leave after the save has told its end, so both orders are always covered.
          const times: [string, number | undefined][] = Object.entries(arrivals);
          if (stage === "saving") times.unshift(["saved", undefined]);
          for (const [when, at] of times) {
            // A reply before the limit leaves no failure to follow.
            if (stage === "failed" && when === "before") continue;
            const s = yield* joined(draw);
            const { link, peer, pin, dir, keys, updates, output, fiber, served, release, sent } = s;
            const { see, press, settle, clean } = s;
            const out = join(dir, "out");
            const lost = () => (existsSync(out) ? ["out"] : []);
            s.hold(stage === "queued" ? "openRoom" : "exportRoom");
            if (stage === "queued") {
              yield* Effect.forkScoped(
                Effect.result(link.exchange({ _tag: "openRoom", path: "/public" })),
              );
              yield* s.caught;
            }
            yield* s.save(out);
            yield* s.caught;
            const leave = pressed === "end" ? Queue.end(keys) : Queue.offerAll(keys, pressed);
            const asking = output.length;
            if (stage === "saving") {
              yield* Deferred.succeed(release, undefined);
              if (when === "saved") yield* see("Saved through", asking);
              else
                yield* Effect.repeat(Effect.yieldNow, {
                  times: { before: 1, at: 20, after: 60, never: 200 }[when]!,
                });
              yield* leave;
            } else if (stage === "failed") {
              const from = output.length;
              yield* TestClock.adjust("10 seconds");
              yield* see("Could not save history", from);
              if (when === "at") yield* Deferred.succeed(release, undefined);
              yield* leave;
              yield* settle;
              yield* TestClock.adjust("1 second");
              if (when === "after") yield* Deferred.succeed(release, undefined);
            } else {
              yield* leave;
              yield* settle;
              if (at === undefined)
                for (let second = 0; second < 21; second++) {
                  yield* TestClock.adjust("1 second");
                  yield* settle;
                }
              else {
                // Both sleeps end on the same tick for `at`.
                yield* Effect.forkScoped(
                  Effect.sleep(at * 1000).pipe(
                    Effect.andThen(Deferred.succeed(release, undefined)),
                  ),
                );
                yield* Effect.yieldNow;
                yield* TestClock.adjust(at * 1000);
              }
            }
            yield* Effect.repeat(Effect.yieldNow, { until: clean });
            if (exit === "closed") {
              // The last read waits for the reply too, but only until its limits.
              for (let second = 0; !fiber.pollUnsafe() && second < 30; second++) {
                yield* settle;
                yield* TestClock.adjust("1 second");
              }
              expect(fiber.pollUnsafe(), when).toBeDefined();
              yield* Deferred.succeed(release, undefined);
              yield* settle;
              expect(clean()).toBe(true);
              if (stage !== "saving") expect(lost(), when).toEqual([]);
              continue;
            }
            // The files are done before the screen says so.
            yield* s.until(() => !output.at(-1)!.includes("Saving history"));
            yield* settle;
            const complete = lost().length > 0;
            if (when === "saved") {
              expect(complete).toBe(true);
              // No save is left to cancel, so this one Escape leaves look-back.
              if (exit !== "closed") expect(s.lookBack(), when).toBe(exit !== "escape");
            }
            if (exit !== "none" && stage !== "saving") expect(complete, when).toBe(false);
            if (exit === "none" && stage === "queued" && at === undefined)
              expect(complete).toBe(false);
            expect(output.at(-1), when).not.toContain("Saving history");
            // A save that beats the key shows its notice until the key is handled.
            const notices = output.slice(asking).join("");
            if (stage === "saving")
              expect(notices).toContain(complete ? "Saved through" : "Canceled");

            // A read that meets the missing reply gives up, and the terminal goes on.
            if (when === "never" && stage !== "saving") {
              yield* Queue.offer(updates, undefined);
              yield* settle;
              yield* TestClock.adjust("20 seconds");
              yield* settle;
              expect(fiber.pollUnsafe()).toBeUndefined();
            }
            yield* Deferred.succeed(release, undefined);
            const words = " peer" + when + draw.id;
            yield* peer.submit(pin, delivery("peer-" + when), words);
            // The editor shows new rows. Look-back keeps the page it opened on.
            // An Escape that came after the save has already left look-back, or is about to.
            if (s.lookBack()) yield* Queue.offer(keys, escape);
            yield* s.until(() => !s.lookBack() && output.at(-1)!.includes("> "));
            const from = output.length;
            yield* Queue.offer(updates, undefined);
            yield* see(words, from);
            yield* press("e Export history", key("pageup"));
            const offered = yield* press("JSON Lines", type("e"));
            expect(offered).toContain("[ ] Include my private replies");
            yield* press("Save as", type("t"));
            const again = join(dir, "again");
            yield* press("Saved through", type(again), enter);
            expect(readFileSync(again, "utf8")).toContain(words);
            expect(readdirSync(dir).sort()).toEqual(["again", ...lost()]);
            const reached = stage !== "queued" || (exit === "none" && when !== "never");
            expect(sent, when).toEqual([...(reached ? ["texttrue"] : []), "textfalse"]);
            expect(served.pollUnsafe()).toBeUndefined();
            yield* Queue.end(keys);
            yield* Fiber.join(fiber);
          }
        }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
      // Each run walks four joined sessions, and the draw only changes the words.
      { arbitrary: { runs: 1 } },
    );

const second = TestClock.adjust("1 second");
const tag = (exit: Exit.Exit<unknown, unknown> | undefined) => {
  if (!exit) return "running";
  if (Exit.isSuccess(exit)) return "clean";
  const cause = Cause.findErrorOption(exit.cause);
  const why = Option.getOrUndefined(cause) as SendFailed | undefined;
  return why?.reason + "/" + why?.connection?.reason;
};
/** Seconds from the held request to the end, with the way it ended. */
const ending = Effect.fnUntraced(function* (
  s: Effect.Success<ReturnType<typeof joined>>,
  events: Record<number, Effect.Effect<unknown>>,
) {
  for (let now = 0; ; now++) {
    yield* s.settle;
    const event = events[now];
    if (event) yield* Effect.andThen(event, s.settle);
    const exit = s.fiber.pollUnsafe();
    if (exit || now === 90) {
      yield* Deferred.succeed(s.release, undefined);
      return now + " s " + tag(exit);
    }
    yield* second;
  }
});

for (const [at, escapes] of [
  [1, false],
  [5, false],
  [11, false],
  [14, false],
  [1, true],
  [11, true],
] as const)
  it.effect.prop(
    "E21 an export never sent delays the end only while it is still wanted, " +
      (escapes ? "canceled" : "closed") +
      " at " +
      at +
      " s",
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const ends = [];
        for (const queued of [false, true]) {
          const s = yield* joined(draw);
          s.hold("membership");
          yield* Queue.offer(s.updates, undefined);
          yield* s.caught;
          if (queued) yield* s.save(join(s.dir, "out"));
          const close = Queue.end(s.keys);
          const leave = queued ? Queue.offer(s.keys, escape) : Effect.void;
          ends.push(yield* ending(s, escapes ? { [at]: leave, [at + 1]: close } : { [at]: close }));
          expect(s.sent).toEqual([]);
          expect(readdirSync(s.dir)).toEqual([]);
        }
        // The export's turn starts when the held read runs out of time, and ends when it is
        // canceled. The next read gets its own limit from there.
        const limit = Duration.toSeconds(yield* ConnectWait);
        const wanted = Math.max(0, at - limit);
        const plain = Number.parseInt(ends[0]!, 10);
        expect(ends).toEqual([plain, plain + wanted].map((n) => n + " s unavailable/temporary"));
        expect(plain).toBe((at < limit ? 2 : 3) * limit);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    { arbitrary: { runs: 1 } },
  );

it.effect.prop(
  "E22 closing during a sent export waits for its reply, and for two limits at most",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const limit = Duration.toSeconds(yield* ConnectWait);
      const late = limit + 1;
      for (const [answer, end] of [
        [late, late + " s clean"],
        [undefined, 2 * limit + " s unavailable/temporary"],
      ] as const) {
        const s = yield* joined(draw);
        s.hold("exportRoom");
        yield* s.save(join(s.dir, "out"));
        yield* s.caught;
        const reply = Deferred.succeed(s.release, undefined);
        const events = { 1: Queue.end(s.keys), ...(answer ? { [answer]: reply } : {}) };
        expect(yield* ending(s, events)).toBe(end);
        yield* s.settle;
        expect(readdirSync(s.dir)).toEqual([]);
        expect(s.sent).toEqual(["texttrue"]);
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { arbitrary: { runs: 1 } },
);
