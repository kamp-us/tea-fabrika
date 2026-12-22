import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import {
  type Cause,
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

import { connect } from "./Connection.ts";
import { delivery } from "./node.test-support.ts";
import { history, inputs, interrupt } from "./Posts.test-support.ts";
import { network, wire } from "./Routing.test-support.ts";
import { inTerminal } from "./Terminal.ts";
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
