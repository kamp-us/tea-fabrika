import { expect, it } from "@effect/vitest";
import { ProjectId } from "@kalfa/identity";
import { Position, Revision } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import {
  Deferred,
  Effect,
  Exit,
  Fiber,
  Option,
  type PlatformError,
  Result,
  Schema,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";
import { vi } from "vitest";

import { saver } from "./AccessSetup.ts";
import { agentRooms } from "./AgentRoom.ts";
import { connect } from "./Connection.ts";
import { setup as setupShell } from "./Fabsh.test-support.ts";
import { requests, picture } from "./Follow.test-support.ts";
import { projectHost } from "./Gateway.ts";
import * as HostSettings from "./HostSettings.ts";
import { SendDoor, SendFailed, Tree } from "./index.ts";
import { setup as setupJobs } from "./JobRows.test-support.ts";
import { setup } from "./Mentions.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { terminal } from "./node.ts";
import { history, inputs, interrupt, join } from "./Posts.test-support.ts";
import { projectPosts } from "./Posts.ts";
import { laptop } from "./Project.test-support.ts";
import { storage } from "./ProjectFile.ts";
import { missingReply } from "./Requests.test-support.ts";
import { decisions } from "./RoomFlow.test-support.ts";
import { network, place, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import type { JobRow } from "./RoutingLedger.ts";
import { send as sinkRoute } from "./ScriptOrder.test-support.ts";
import { lab, read, wrap } from "./Send.test-support.ts";
import { enter, key, screen, type } from "./Terminal.test-support.ts";
import type { inTerminal } from "./Terminal.ts";
import { depth } from "./Tree.test-support.ts";

const select = { ...key("right"), key: { ...key("right").key, shift: true } };

type Screen = Effect.Success<ReturnType<typeof screen>>;
const joinRoom = Effect.fnUntraced(function* (s: Screen) {
  yield* s.send(key("pageup"));
  expect(yield* s.see("\x1b[?1049h")).toContain("Join for updates");
  yield* s.send(key("j", "j"));
  yield* s.see("Joined for updates");
  yield* s.send(key("escape"));
  yield* s.see("> ");
});

it.effect.prop(
  "T8 two posters, offline retry, both lost replies and a live job",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, b, A, B, open, left, third } = yield* network(draw);
      const link = yield* open(a);
      const other = B.remote(yield* open(b)).posts;
      const room = yield* other.open("/public");
      const words = " post" + draw.id;
      const line = "#" + words;
      const recorded = interrupt(link, "receive", false);
      const offline = interrupt(recorded.link, "preparePost", false);
      const before = interrupt(recorded.link, "post", false);
      const after = interrupt(recorded.link, "post", true);
      let active = offline.link;
      const hold = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const remote = A.remote({
        ...link,
        exchange: (op) => Effect.suspend(() => active.exchange(op)),
      });
      const controls: string[] = [];
      const s = yield* screen(
        f,
        f.p.fabsh({
          remote,
          control: (line) =>
            Effect.sync(() => {
              controls.push(line.source);
              return { _tag: "confirmationRequired" };
            }),
        }),
      );
      yield* joinRoom(s);
      const draft = "stop @t" + draw.word;
      yield* s.send(type(draft));
      yield* s.see(draft);
      for (const ledger of [a.ledger, f.ledger])
        expect(JSON.stringify(yield* history(ledger))).not.toContain(draft);
      yield* s.send(key("c", undefined, true), type(line), enter);
      expect(yield* s.see("Offline")).toContain("> " + line);
      expect(recorded.sent.some((op) => op._tag === "post")).toBe(false);
      active = {
        ...recorded.link,
        exchange: (op) =>
          recorded.link
            .exchange(op)
            .pipe(
              Effect.tap(() =>
                op._tag === "post"
                  ? Deferred.succeed(hold, undefined).pipe(Effect.andThen(Deferred.await(release)))
                  : Effect.void,
              ),
            ),
      };
      yield* s.send(enter);
      yield* Deferred.await(hold);
      yield* s.wake();
      yield* s.see("#  " + words);
      yield* Deferred.succeed(release, undefined);
      yield* other.submit(room, f.local, words);
      yield* s.wake();
      yield* s.see("#  " + words);
      active = after.link;
      yield* s.send(type(line), enter);
      yield* s.see("#  " + words);
      yield* A.sync(link);
      active = before.link;
      yield* s.send(type(line), enter);
      yield* s.see("pending");
      yield* A.sync(link);
      active = recorded.link;
      yield* s.wake();
      yield* s.see("not posted");
      const retry = before.sent.find((op) => op._tag === "post")!.request;
      expect(yield* remote.posts.submit(retry.read, retry.send.local)).toMatchObject({
        _tag: "notPosted",
      });
      yield* s.wake();
      yield* s.send(type("stop @x"), enter);
      yield* s.see("No such job");
      expect(controls).toEqual([]);
      yield* s.send(type("// quiet"), enter, type("stop --request r1"), enter);
      yield* s.see("confirm");
      yield* s.send(type("use bad"), enter);
      yield* s.see("to you");
      yield* s.send(
        type(draft),
        key("escape"),
        key("c", undefined, true),
        key("d", undefined, true),
      );
      yield* Fiber.join(s.fiber);
      expect(controls).toEqual(["stop --request r1"]);
      expect(s.log.filter((row) => row.includes("to you"))).toHaveLength(5);
      expect(s.log.filter((row) => row.includes("#  "))).toHaveLength(3);
      expect(s.log.join("")).not.toContain(left.sender.key);
      expect(s.log.join("")).not.toContain("accepted");
      expect(recorded.sent.filter((op) => op._tag === "openRoom")).toHaveLength(1);
      expect(after.sent.filter((op) => op._tag === "post")).toHaveLength(1);
      expect(before.sent.filter((op) => op._tag === "post")).toHaveLength(1);
      expect(recorded.sent.filter((op) => op._tag === "post")).toHaveLength(2);
      const roomLog = yield* read(f.ledger, "os/rooms/public");
      expect(roomLog).toHaveLength(4);
      expect(roomLog.filter((row) => row.type === "posted")).toHaveLength(3);
      expect(roomLog.filter((row) => row.type === "joined")).toHaveLength(1);
      expect(yield* f.run(f.p.submit(third.to, f.local, { value: draw.id }))).toMatchObject({
        _tag: "accepted",
      });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "T8 a bound reader sees each event and private refusal once until access ends",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, b, A, B, open, third } = yield* network(draw);
      yield* f.add("public", f.room, f.path.slice(8), "own");
      yield* f.setup(f.room);
      yield* f.grant(f.room, "reader");
      const remote = A.remote(yield* open(a));
      const pin = yield* remote.posts.open(f.path);
      const other = B.remote(yield* open(b)).posts;
      const second = yield* other.open(f.path);
      const s = yield* screen(f, f.p.fabsh({ remote }), f.path);
      yield* joinRoom(s);
      yield* s.send(type("# refused" + draw.id), enter);
      yield* s.see("to you");
      const reply = {
        _tag: "updated",
        id: f.local,
        target: third.to.id,
        through: f.local,
        steps: [],
        changes: ["one", "two"].map(
          (occurrence) =>
            ({
              _tag: "event",
              source: third.to.id,
              occurrence,
              event: { _tag: "event", name: "passed", data: occurrence },
            }) as const,
        ),
      } as const;
      const update = {
        read: pin,
        reply,
        describe: ({ occurrence }: { occurrence: string }) => ({
          at: 0,
          senders: [{ name: "flow", id: "job" }] as const,
          text: occurrence,
        }),
      } as const;
      yield* s.wake({ ...update, read: second, describe: () => expect.fail("wrong reader") });
      yield* s.wake(update);
      yield* s.wake(update);
      yield* s.see("·  two");
      yield* other.submit(second, f.local, " marker");
      yield* s.wake();
      yield* s.see("marker");
      expect(s.log.filter((row) => row.includes("to you"))).toHaveLength(1);
      expect(s.log.filter((row) => row.includes("flow")).map((row) => row.slice(-6))).toEqual([
        "·  one",
        "·  two",
      ]);
      yield* s.wake({
        ...update,
        reply: { ...reply, changes: [{ ...reply.changes[0]!, occurrence: "typed" }] },
        describe: (event) => ({ ...update.describe(event), kind: "line" as const }),
      });
      expect(yield* s.see("typed")).toContain(">  typed");
      expect((yield* other.read(f.room)).map((row) => row._tag)).toEqual(["posted"]);
      yield* f.grant(f.room, "reader", f.them, "Delete");
      yield* s.wake();
      expect(yield* Effect.flip(Fiber.join(s.fiber))).toMatchObject({ reason: "denied" });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "T8 installed posts reach redirected output before EOF closes the prompt",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f } = yield* network(draw);
      for (const interactive of [true, false]) {
        const s = yield* screen(f, f.p.fabsh({}), "/public", interactive);
        const source = "# post" + draw.word;
        yield* s.send(type(source), enter, type(source), enter, type("tail"));
        yield* s.end;
        yield* Fiber.join(s.fiber);
        const count = interactive ? 2 : 4;
        expect(yield* read(f.ledger, "os/rooms/public")).toHaveLength(count);
        expect(s.log).toHaveLength(count);
        for (const row of s.log) expect(row).toContain("#   post" + draw.word);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "T8 a post without a reply stays pending across a temporary read outage",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, A, open } = yield* network(draw);
      const link = yield* open(a);
      const lost = interrupt(link, "post", true);
      const offline = interrupt(link, "page", false);
      const missed = yield* Deferred.make<void>();
      let online = false;
      const remote = A.remote({
        ...link,
        exchange: (op) =>
          Effect.suspend(() => {
            if (!online && op._tag === "page" && lost.sent.some((input) => input._tag === "post")) {
              return Deferred.succeed(missed, undefined).pipe(
                Effect.andThen(offline.link.exchange(op)),
              );
            }
            return lost.link.exchange(op);
          }),
      });
      const s = yield* screen(f, f.p.fabsh({ remote }));
      const text = "saved" + draw.id;
      yield* s.send(type("# " + text), enter);
      yield* s.see(text);
      yield* s.see("> ");
      yield* Deferred.await(missed);
      expect(yield* s.see("> ")).toContain("pending");
      yield* s.send(type("next"));
      expect(yield* s.see("> next")).toContain("pending");
      online = true;
      yield* s.wake();
      expect(yield* s.see("#   " + text)).not.toContain("pending");
      yield* s.send(key("c", undefined, true), key("d", undefined, true));
      yield* Fiber.join(s.fiber);
      expect(s.log).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

for (const copy of [false, true])
  it.effect.prop(
    copy
      ? "T8 copying a post leaves missed outcomes for the next permitted typed line"
      : "T8 a restored read shows missed outcomes before the next permitted typed line",
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const { f, a, A, open, third } = yield* network(draw);
        const link = yield* open(a);
        const outage = interrupt(link, "page", false);
        const read = yield* A.remote(link).posts.open("/public");
        const initial = yield* Deferred.make<void>();
        const missed = yield* Deferred.make<void>();
        let online = true;
        const remote = A.remote({
          ...link,
          exchange: (op) =>
            Effect.suspend(() => {
              if (op._tag !== "page") return link.exchange(op);
              return online
                ? link.exchange(op).pipe(Effect.tap(() => Deferred.succeed(initial, undefined)))
                : Deferred.succeed(missed, undefined).pipe(
                    Effect.andThen(outage.link.exchange(op)),
                  );
            }),
        });
        const s = yield* screen(f, f.p.fabsh({ remote }));
        yield* Deferred.await(initial);
        const update = (occurrence: string, typed: boolean) => {
          const fields = {
            at: 0,
            senders: [{ id: "job", name: "flow" }] as const,
            text: occurrence,
          };
          return {
            read,
            reply: {
              _tag: "updated",
              id: f.local,
              target: third.to.id,
              through: f.local,
              steps: [],
              changes: [
                {
                  _tag: "event",
                  source: third.to.id,
                  occurrence,
                  event: { _tag: "event", name: "passed", data: occurrence },
                },
              ],
            },
            describe: () => {
              expect(online).toBe(true);
              return typed
                ? { ...fields, kind: "line" as const }
                : { ...fields, result: "failed" as const };
            },
          } as const;
        };
        const failure = update("broken" + draw.id, false);
        const line = update("again" + draw.word, true);
        if (copy) {
          yield* remote.posts.submit(read, f.local, " marker");
          yield* s.wake();
          yield* s.see("#   marker");
          yield* s.send(key("pageup"), select);
          yield* s.see("[#]");
        }
        const start = copy ? s.log.length : 0;
        online = false;
        yield* s.wake(failure);
        yield* Deferred.await(missed);
        expect(s.log.slice(start)).toEqual([]);
        online = true;
        if (copy) {
          const before = s.output.length;
          yield* s.send(type("c"), key("escape"));
          yield* s.see("\x1b]52;c;");
          const view = yield* s.see("[#]");
          yield* s.see("> ");
          expect(s.output.slice(before)).toHaveLength(3);
          expect(s.log.slice(start)).toEqual(view.split(/\r?\n/u).slice(0, -1));
          expect(view).not.toContain("broken" + draw.id);
        }
        const after = copy ? s.log.length : 0;
        yield* s.wake(line);
        yield* s.see("again");
        expect(s.log.slice(after)).toHaveLength(2);
        expect(s.log[after]).toContain("!  failed broken" + draw.id);
        expect(s.log[after + 1]).toContain(">  again" + draw.word);
        yield* s.wake(failure);
        yield* s.wake(line);
        yield* s.wake(update("end", true));
        yield* s.see("end");
        expect(s.log.slice(after)).toHaveLength(3);
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "The replacement prompt finds a lost reply without resending",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, source, local, again } = yield* missingReply(draw);
      const { recorded, remote } = yield* again;
      const s = yield* screen(local, local.p.fabsh({ remote }), f.path);
      const draft = "draft" + draw.word;
      yield* s.send(type(draft), key("pageup"));
      expect(yield* s.see("\x1b[?1049h")).toContain("My requests");
      yield* s.resize(36, 12);
      yield* s.send(type("m"), type("/"), type("after"), enter);
      yield* s.see(source);
      const pin = yield* remote.posts.open(f.path);
      yield* remote.posts.submit(pin, f.key, draw.text);
      yield* s.wake();
      yield* s.resize(100, 6);
      yield* s.send(key("escape"));
      expect(yield* s.see("> " + draft)).toContain("> " + draft);
      yield* s.send(key("pageup"), type("m"), type("r"));
      const line = yield* s.see("> " + source);
      expect(line).toContain("changed");
      yield* s.end;
      yield* Fiber.join(s.fiber);
      expect(recorded.sent.filter((op) => op._tag === "inspect").length).toBeGreaterThanOrEqual(4);
      expect(
        recorded.sent.filter((op) => ["prepare", "commit", "route", "receive"].includes(op._tag)),
      ).toEqual([]);
      expect(f.starts).toEqual([draw.id, draw.id + 1]);
      expect(f.inputs).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "Reusing by old id warns about a renamed target and checks again on Enter",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, source, local, again } = yield* missingReply(draw);
      const { child, recorded, remote } = yield* again;
      const s = yield* screen(local, local.p.fabsh({ remote }), f.path);
      yield* s.send(key("pageup"), type("/"), type(child.to.id), enter, type("r"));
      expect(yield* s.see("> " + source)).toContain("changed");
      expect((yield* local.exec("@after finish"))._tag).toBe("accepted");
      yield* Effect.repeat(local.registry.whereis(child.to.name), { until: Option.isNone });
      expect((yield* local.exec(f.line(draw.id + 2)))._tag).toBe("accepted");
      yield* decisions(f.ledger, 3);
      yield* s.send(enter);
      yield* s.end;
      yield* Fiber.join(s.fiber);
      expect(
        s.output.filter((frame) => frame.includes("changed") && frame.includes("> " + source))
          .length,
      ).toBeGreaterThanOrEqual(2);
      expect(
        recorded.sent.filter((op) => ["prepare", "commit", "route", "receive"].includes(op._tag)),
      ).toEqual([]);
      expect(f.starts).toEqual([draw.id, draw.id + 1, draw.id + 2]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C2 public declarations follow the prompt selection and never load handlers",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setupShell(draw);
      const path = "/packs/demo" + draw.id;
      yield* f.add("packs", "demo", "demo" + draw.id);
      yield* f.installEntry(path, "demo", "child", { ["other" + draw.word]: Schema.String });
      const target = path + "/child";
      const saved = f.direct.get(target)!;
      const s = yield* screen(
        f,
        f.shell({
          actorNames: () => ["after", "missing"],
          packs: new Map([["sample", { ...f.pack, resolve: () => Effect.die("unexpected load") }]]),
        }),
        "/public",
        true,
        { open: "word" },
      );
      yield* s.send(type("child --"));
      expect(yield* s.latest).toContain("--ticket");
      const clear = key("c", undefined, true);
      const builtin = f.direct.get("/bin/child")!;
      yield* s.send(key("tab"), type(" 7"));
      expect(yield* s.latest).toContain("child --ticket 7");
      f.direct.delete("/bin/child");
      yield* s.send(enter);
      yield* s.see("to you");
      expect(f.routeCalls).toEqual([]);
      f.direct.set("/bin/child", builtin);
      yield* s.send(clear, type("from " + path + " use child"), enter, type("child --"));
      expect(yield* s.latest).toContain("--other" + draw.word);
      for (const changed of [
        { ...saved, version: saved.version + draw.id },
        { ...saved, room: "bin" },
        { ...saved, declaration: f.pair.declaration },
      ]) {
        f.direct.set(target, changed);
        yield* s.wake();
        expect(yield* s.latest).not.toMatch(/--ticket|--other/u);
      }
      f.direct.set(target, saved);
      yield* s.send(clear, type("from /gone use child"), enter, type("child --"));
      yield* s.see("to you");
      expect(yield* s.latest).not.toMatch(/--ticket|--other/u);
      yield* s.send(clear, type("@after ch"));
      expect(yield* s.latest).toContain("check");
      yield* s.send(clear, type("stop @"));
      expect(yield* s.latest).toContain("@after");
      expect(yield* s.latest).not.toContain("@missing");
      expect(f.calls).toEqual([]);
      expect(yield* f.mail()).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C6 pin and recheck each line while keeping guesses off the wire and ledgers",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, b, A, B, open, third } = yield* network(draw);
      const sent: string[] = [];
      const link = interrupt(yield* open(a), "post", false);
      const remote = A.remote(link.link);
      const pin = yield* remote.posts.open("/public");
      const second = yield* B.remote(yield* open(b)).posts.open("/public");
      const s = yield* screen(
        f,
        f.p.fabsh({
          remote: {
            ...remote,
            prepare: (prompt, path, line, pin) => {
              sent.push(line.source);
              return remote.prepare(prompt, path, line, pin);
            },
          },
          control: () => Effect.die("installed stop must not use the optional callback"),
        }),
      );
      const source = "stop @test" + draw.id;
      const update = {
        read: pin,
        reply: {
          _tag: "updated",
          id: f.local,
          target: third.to.id,
          through: f.local,
          steps: [],
          changes: [
            {
              _tag: "event",
              source: third.to.id,
              occurrence: "job",
              event: { _tag: "event", name: "passed", data: "job" },
            },
          ],
        },
        describe: () =>
          ({
            kind: "line",
            at: 0,
            senders: [{ name: "user", id: "other" }],
            text: source,
          }) as const,
      } as const;
      for (const read of [
        { ...pin, readers: second.readers },
        { ...pin, project: ProjectId.make(f.project + "x") },
        { ...pin, room: f.room },
      ]) {
        yield* s.wake({ ...update, read, describe: () => expect.fail("different reader") });
      }
      yield* s.wake(update);
      yield* s.see(">  " + source);
      const draft = source.slice(0, -1);
      yield* s.send(type(draft));
      expect(yield* s.see("> " + draft)).toContain("user");
      expect(sent).toEqual([]);
      for (const ledger of [f.ledger, a.ledger])
        expect(JSON.stringify(yield* history(ledger))).not.toContain(draft);
      expect(JSON.stringify(link.sent)).not.toContain(draft);
      yield* s.send(enter);
      yield* s.see("to you");
      expect(sent).toEqual([draft]);
      expect(link.sent.filter((op) => op._tag === "prepareControl")).toMatchObject([
        { source: draft },
      ]);
    }).pipe(Effect.scoped),
  depth,
);

const connected = Effect.fnUntraced(function* (f: Effect.Success<ReturnType<typeof setup>>) {
  const host = yield* projectHost(
    f.ledger,
    f.computer,
    f.root,
    f.programs,
    { rooms: f.rooms, options: f.options },
    f.content,
  );
  const { home, ledger } = yield* laptop(f.member);
  const prepared = yield* home.prepare(f.project, f.member, f.other);
  const binding = yield* host.register(prepared);
  const client = routing({
    ledger,
    computer: { project: f.project, place },
    root: binding.issuer,
    binding,
    programs: [],
    senders: [binding.sender],
    outgoingOnly: true,
  });
  const open = Effect.gen(function* () {
    const link = yield* connect(yield* wire(host), prepared, yield* home.signer(prepared));
    const recorded = interrupt(link, "receive", false);
    const remote = client.remote(recorded.link);
    const s = yield* screen(f, f.p.fabsh({ remote }));
    return { ...s, remote, sent: recorded.sent };
  });
  return open;
});

it.effect.prop(
  "M8 private results refresh without a room change or a second Enter",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      yield* f.add("public", f.room, f.room, "own");
      yield* f.setup(f.room);
      yield* f.grant(f.room, "reader");
      yield* f.grant(f.room, "user");
      const actor = yield* f.start("ready", f.room);
      const open = yield* connected(f);
      const s = yield* open;
      const text = "case" + draw.word;
      yield* s.send(type("# " + text + " @ready @ready @unknown"), enter);
      yield* s.see("#   " + text);
      yield* s.see("@unknown waiting");
      yield* s.send(type("draft"));
      yield* s.see("> draft");
      expect(s.log.filter((line) => line.includes("@ready waiting"))).toHaveLength(2);
      expect(s.log.filter((line) => line.includes("@unknown waiting"))).toHaveLength(1);
      const post = s.sent.find((o) => o._tag === "post")!.request;
      const recover = (i: number) => f.worker().recover(post.send, post.mentions[i]!.send);
      yield* recover(0);
      yield* recover(2);
      const reads = () => s.sent.filter((op) => op._tag === "page").length;
      const before = reads();
      yield* TestClock.adjust("11 seconds");
      expect(reads()).toBeGreaterThan(before);
      expect(yield* s.see("@ready received")).toContain("> draft");
      yield* s.see("@unknown refused.");
      expect(s.log.filter((line) => line.includes("@ready received"))).toHaveLength(1);
      expect(
        s.log.filter((line) => line.includes("@unknown refused. No recipient. Check the name.")),
      ).toHaveLength(1);
      yield* s.wake();
      yield* s.wake();
      expect(yield* recover(1)).toMatchObject({ _tag: "received" });
      yield* s.wake();
      expect(yield* s.see("@ready received")).toContain("> draft");
      expect(s.log.filter((line) => line.includes("@ready received"))).toHaveLength(2);
      expect(s.log.filter((line) => line.includes("#   " + text))).toHaveLength(1);
      expect(s.log.filter((line) => line.includes("to you"))).toHaveLength(6);
      expect(s.sent.filter((o) => o._tag === "post")).toHaveLength(1);
      expect(yield* read(f.ledger, "os/rooms/public")).toHaveLength(1);
      expect(yield* read(f.ledger, actor.inbox)).toHaveLength(2);
      yield* f.grant(f.room, "reader", f.them, "Delete");
      yield* s.wake();
      expect(yield* s.see("Mention 2 received")).toContain("> draft");
      yield* s.send(key("c", undefined, true), key("d", undefined, true));
      yield* Fiber.join(s.fiber);
      const next = yield* open;
      yield* next.see("@unknown refused");
      expect(next.log.filter((line) => line.includes("@ready received"))).toHaveLength(0);
      expect(next.log.filter((line) => line.includes("to you"))).toHaveLength(3);
      yield* next.remote.posts.remove("public", post.send);
      yield* next.wake();
      yield* next.see("Mention 3 refused");
      yield* next.end;
      yield* Fiber.join(next.fiber);
      const removed = yield* open;
      yield* removed.see("Mention 3 refused");
      expect(removed.log.join("")).not.toContain(text);
      expect(removed.log.join("")).not.toContain("@unknown");
      expect(removed.sent.some((o) => o._tag === "post")).toBe(false);
      yield* removed.end;
      yield* Fiber.join(removed.fiber);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "M8 a temporary first read after posting recovers without another submission",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, A, open } = yield* network(draw);
      const link = yield* open(a);
      const outage = interrupt(link, "page", false);
      const missed = yield* Deferred.make<void>();
      let posts = 0;
      let reads = 0;
      const remote = A.remote({
        ...link,
        exchange: (op) =>
          Effect.suspend(() => {
            if (op._tag === "post")
              return link.exchange(op).pipe(
                Effect.tap(() =>
                  Effect.sync(() => {
                    posts++;
                  }),
                ),
              );
            if (op._tag === "page" && posts > 0 && ++reads === 1)
              return Deferred.succeed(missed, undefined).pipe(
                Effect.andThen(outage.link.exchange(op)),
              );
            return link.exchange(op);
          }),
      });
      const s = yield* screen(f, f.p.fabsh({ remote }));
      const text = "case" + draw.id + " @missing";
      yield* s.send(type("# " + text), enter);
      yield* Deferred.await(missed);
      expect(reads).toBe(1);
      expect(s.log).toEqual([]);
      yield* s.send(type("draft"));
      yield* s.see("> draft");
      yield* TestClock.adjust("11 seconds");
      expect(reads).toBeGreaterThan(1);
      expect(yield* s.see("@missing waiting")).toContain("> draft");
      yield* s.end;
      yield* Fiber.join(s.fiber);
      expect(posts).toBe(1);
      expect(s.log.filter((line) => line.includes("#   " + text))).toHaveLength(1);
      expect(s.log.filter((line) => line.includes("@missing waiting"))).toHaveLength(1);
      expect(yield* read(f.ledger, "os/rooms/public")).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "M8 a contributor sees only the later refusal without another room change",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      yield* f.start("ready");
      const author = yield* f.session([f.host, f.guest]);
      const { request } = yield* author.post("@ready @missing" + draw.text);
      const open = yield* connected(f);
      const s = yield* open;
      yield* s.see("#  @ready @missing");
      expect(s.log.filter((line) => line.includes("to you"))).toEqual([]);
      const reads = () => s.sent.filter((op) => op._tag === "page").length;
      const before = reads();
      yield* s.send(type("draft"));
      yield* s.see("> draft");
      expect(yield* f.settle(request)).toMatchObject([
        { _tag: "received" },
        { _tag: "refused", reason: "NoProcess" },
      ]);
      yield* TestClock.adjust("11 seconds");
      expect(reads()).toBeGreaterThan(before);
      expect(yield* s.see("@missing refused")).toContain("> draft");
      yield* s.end;
      yield* Fiber.join(s.fiber);
      expect(s.log.filter((line) => line.includes("to you"))).toHaveLength(1);
      expect(s.log.filter((line) => line.includes("#  @ready @missing"))).toHaveLength(1);
      expect(s.sent.some((op) => op._tag === "post")).toBe(false);
      expect(yield* read(f.ledger, "os/rooms/public")).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R2 two tabs keep their draft, cursor and original destination through rename and reopen",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, A, a, B, b, open } = yield* network(draw);
      yield* f.add("public", f.room, f.path.slice(8));
      const remote = A.remote(yield* open(a));
      const shell = f.p.fabsh({ remote });
      const peer = B.remote(yield* open(b)).posts;
      const pin = yield* peer.open(f.path);
      const draft = "# old界é" + draw.word;
      const other = "# next🌿" + draw.id;
      const first = yield* screen(f, shell, f.path);
      const second = yield* screen(f, shell, f.path);
      yield* first.send(type(draft));
      yield* second.send(type(other), key("left"));
      expect(yield* first.see(draft)).toContain(f.room);
      expect(yield* second.see(other)).toContain(f.room);
      yield* joinRoom(first);
      for (const ledger of [a.ledger, f.ledger])
        for (const text of [draft, other])
          expect(JSON.stringify(yield* history(ledger))).not.toContain(text);
      yield* f.change({ _tag: "renamed", parent: "public", room: f.room, name: "renamed" });
      const replacement = f.room + "b";
      yield* f.add("public", replacement, f.path.slice(8));
      const third = yield* screen(f, shell, f.path);
      yield* third.send(type("# separate"));
      expect(yield* third.see("# separate")).toContain(replacement);
      yield* first.end;
      yield* Fiber.join(first.fiber);
      expect((yield* read(f.ledger, "os/rooms/" + f.room)).map((row) => row.type)).toEqual([
        "joined",
      ]);
      const tail = "tail" + draw.word;
      yield* peer.submit(pin, f.local, tail);
      yield* second.wake();
      const frame = yield* second.see(tail);
      expect(frame).toContain(other);
      expect(frame).toContain(f.room);
      yield* second.send(key("pageup"));
      expect(yield* second.see("Joined for updates")).toContain(tail);
      yield* second.resize(36);
      yield* second.send(key("escape"));
      yield* second.send(type("!"), enter);
      const edited = other.slice(1, -1) + "!" + other.slice(-1);
      yield* second.see("#  " + edited);
      const reopened = yield* screen(f, shell, "/public/renamed");
      expect(yield* reopened.see(edited)).not.toContain(draft);
      expect((yield* peer.read(f.room)).map((row) => row.words)).toEqual([tail, edited]);
      expect(yield* peer.read(replacement)).toEqual([]);
      for (const tab of [reopened, third, second]) {
        yield* tab.end;
        yield* Fiber.join(tab.fiber);
      }
    }).pipe(Effect.scoped),
  depth,
);

/** The line a person types on, as it stands once this letter is in it. */
const promptLine = Effect.fnUntraced(function* (s: Screen) {
  yield* s.send(type("x"));
  const frame = yield* s.see("> x");
  return frame
    .replaceAll(/\p{Cc}\[[\d;?]*[a-z]/giu, "")
    .split(/[\r\n]/u)
    .at(-1);
});

it.effect.prop(
  "R2 property: the prompts of an agent's room and the rooms above it show their paths and not their random ids, and none can be renamed meanwhile",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, A, a, open } = yield* network(draw);
      const agent = yield* f.summon;
      const id = yield* agentRooms(f.ledger, { project: f.project, sender: f.host })(agent.id);
      const person = "/users/" + agent.actsFor;
      const path = person + "/agents/" + agent.name;
      const remote = A.remote(yield* open(a));
      const { posts } = remote;
      const shell = f.p.fabsh({ remote });
      // The rooms above it have random ids too.
      for (const above of [person, person + "/agents"]) {
        const tab = yield* screen(f, shell, above);
        expect(yield* promptLine(tab)).toBe(above + "> x");
        yield* tab.end;
        yield* Fiber.join(tab.fiber);
      }
      const s = yield* screen(f, shell, path);
      expect(yield* promptLine(s)).toBe(path + "> x");
      yield* s.send(key("pageup"));
      expect(yield* s.see("Posting in ")).toContain("Posting in " + path + "\r\n");
      const words = "post" + draw.id;
      yield* s.send(key("escape"), key("c", undefined, true), type("#" + words), enter);
      yield* s.see("#  " + words);
      expect((yield* posts.read(id)).map((row) => row.words)).toEqual([words]);
      expect(s.output.join("")).not.toContain(id);

      // The prompt read its room's name once, so no writer of the project may change it now.
      const save = yield* saver(f.project, f.host);
      const name = "new" + draw.word;
      const rename = (parent: string, room: string) =>
        f.ledger
          .transaction((tx) => {
            const body = { _tag: "renamed", parent, room, name } as const;
            return Result.succeed(save(tx)(Tree.stream, { type: "changed", body }));
          })
          .pipe(Effect.exit, Effect.map(Exit.isSuccess));
      const { route } = yield* posts.open(path);
      const [, users, home, agents] = route;
      expect(route).toEqual(["root", "users", home, agents, id]);
      const renamed: string[] = [];
      if (yield* rename(users!, home!)) renamed.push("home");
      if (yield* rename(home!, agents!)) renamed.push("agents");
      if (yield* rename(agents!, id)) renamed.push("room");
      expect(renamed).toEqual([]);
      expect((yield* posts.open(path)).room).toBe(id);
      // The same call renames a room whose prompt shows its id.
      yield* f.add("public", f.room, f.path.slice(8));
      expect(yield* rename("public", f.room)).toBe(true);
      expect((yield* posts.open("/public/" + name)).room).toBe(f.room);
      yield* s.end;
      yield* Fiber.join(s.fiber);
    }).pipe(Effect.scoped),
  depth,
);

it.effect("R2 pinned: every room that is not under /users/ shows its id", () =>
  Effect.gen(function* () {
    const { f, A, a, open } = yield* network({ id: 1, word: 2, order: true });
    yield* f.add("public", f.room, f.path.slice(8));
    const shell = f.p.fabsh({ remote: A.remote(yield* open(a)) });
    const shown: Record<string, string | undefined> = {};
    const rooms = {
      "/": "root",
      "/users": "users",
      "/public": "public",
      "/bin": "bin",
      "/packs": "packs",
      "/proc": "proc",
      "/etc": "etc",
      "/private": "private",
      [f.path]: f.room,
    };
    for (const path of Object.keys(rooms)) {
      const s = yield* screen(f, shell, path);
      shown[path] = yield* promptLine(s);
      yield* s.end;
      yield* Fiber.join(s.fiber);
    }
    expect(shown).toEqual(
      Object.fromEntries(Object.entries(rooms).map(([path, id]) => [path, id + "> x"])),
    );
  }).pipe(Effect.scoped),
);

it.effect.prop(
  "R3 before Join, show own posts and drain all history pages on reopen",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const source = wrap(f.ledger, (tx) => ({
        ...tx,
        read: (name, after, options) =>
          name === "os/rooms/public"
            ? tx.read(name, after, { limit: 1 })
            : tx.read(name, after, options),
      }));
      const reader = yield* f.install([f.guest], source, undefined, undefined, false, 1);
      const author = yield* f.install([f.host]);
      const shell = reader.p.fabsh({});
      const post = (text: string) => author.run(author.p.fabsh({}).exec("/public", "#" + text));
      const earlier = "history" + draw.id;
      const silent = "silent" + draw.word;
      const mine = "mine" + draw.id;
      expect(yield* post(earlier)).toMatchObject({ _tag: "accepted" });
      const tab = yield* screen(reader, shell);
      yield* tab.see(earlier);
      expect(yield* post(silent)).toMatchObject({ _tag: "accepted" });
      yield* tab.wake();
      yield* tab.send(type("# " + mine), enter);
      yield* tab.see("#   " + mine);
      yield* tab.end;
      yield* Fiber.join(tab.fiber);
      expect(tab.log.join("")).not.toContain(silent);
      const next = yield* screen(reader, shell);
      yield* next.see(silent);
      yield* next.see(mine);
      yield* next.end;
      yield* Fiber.join(next.fiber);
      expect(next.log.filter((row) => row.includes("#  "))).toHaveLength(3);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R7 Leave in another prompt drops updates held behind history until an explicit read",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const author = yield* f.install([f.host]);
      const shell = f.p.fabsh({});
      const post = (text: string) => author.run(author.p.fabsh({}).exec("/public", "#" + text));
      const next = yield* screen(f, shell);
      yield* joinRoom(next);
      const also = yield* screen(f, shell);
      const caught = "missed" + draw.id;
      expect(yield* post(caught)).toMatchObject({ _tag: "accepted" });
      yield* TestClock.adjust("11 seconds");
      for (const t of [next, also]) yield* t.see(caught);
      for (const t of [next, also]) {
        yield* t.send(key("pageup"));
        yield* t.see("Joined for updates");
      }
      const held = "held" + draw.word;
      expect(yield* post(held)).toMatchObject({ _tag: "accepted" });
      yield* TestClock.adjust("11 seconds");
      yield* next.send(key("l", "l"));
      yield* next.see("Join for updates");
      for (const t of [next, also]) {
        yield* t.send(key("escape"));
        yield* t.see("> ");
      }
      const later = "later" + draw.word;
      expect(yield* post(later)).toMatchObject({ _tag: "accepted" });
      yield* TestClock.adjust("11 seconds");
      for (const t of [next, also]) {
        expect(t.log.join("")).not.toContain(held);
        expect(t.log.join("")).not.toContain(later);
      }
      yield* also.send(key("pageup"));
      yield* also.see("Join for updates");
      yield* also.send(key("h", "h"), key("escape"));
      yield* also.see(later);
      for (const t of [next, also]) {
        yield* t.end;
        yield* Fiber.join(t.fiber);
      }
      expect(next.log.join("")).not.toContain(later);
      expect((yield* read(f.ledger, "os/rooms/public")).map((entry) => entry.type)).toEqual([
        "joined",
        "posted",
        "posted",
        "left",
        "posted",
      ]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R9 history changes keep the displayed revision and leave line input and the post pin alone",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, A, open } = yield* network(draw);
      const link = yield* open(a);
      const lost = interrupt(link, "changeMembership", true);
      let lose = true;
      const retried = interrupt(link, "receive", false);
      const remote = A.remote({
        ...link,
        exchange: (op) => {
          if (lose && op._tag === "changeMembership") {
            lose = false;
            return lost.link.exchange(op);
          }
          return retried.link.exchange(op);
        },
      });
      const shell = f.p.fabsh({ remote });
      const tab = yield* screen(f, shell);
      const prefix = "# " + draw.id;
      yield* tab.send(
        type(prefix),
        key("j", "j"),
        key("paste-start"),
        key("l", "l"),
        key("paste-end"),
      );
      yield* tab.see(prefix + "jl");
      yield* tab.send(
        key("pageup"),
        key("paste-start"),
        key("j", "j"),
        key("paste-end"),
        key("escape"),
      );
      yield* tab.see("> " + prefix + "jl");
      expect(lost.sent).toHaveLength(0);
      yield* joinRoom(tab);
      const original = lost.sent.find((op) => op._tag === "changeMembership");
      expect(original).toBeDefined();
      expect(retried.sent.filter((op) => op._tag === "changeMembership")).toEqual([original]);
      yield* tab.send(enter);
      yield* tab.see("#   " + draw.id + "jl");
      const prompt = yield* f.run(shell.prompt("/public"));
      const view = yield* f.run(prompt.display);
      if (!view.membership || !view.change || !view.page)
        return yield* Effect.die("missing room controls");
      const state = (yield* f.run(view.membership(view.pin))).state;
      expect(yield* f.run(view.resolve("."))).toEqual(view.pin);
      const elsewhere = yield* f.run(view.resolve("/private"));
      expect(elsewhere.room).toBe("private");
      const changed = yield* f.run(
        view.change({
          _tag: "join",
          read: elsewhere,
          expected: Revision.make(0),
          local: delivery("other"),
          sentAt: draw.id,
        }),
      );
      expect(changed.state._tag).toBe("joined");
      expect(yield* f.run(Effect.flip(view.resolve("private")))).toMatchObject({
        reason: "invalid",
      });
      expect(state._tag).toBe("joined");
      const result = yield* f.run(
        view.change({
          _tag: "leave",
          read: view.pin,
          expected: Revision.make(0),
          local: f.local,
          sentAt: draw.word,
        }),
      );
      expect(result).toEqual({ _tag: "obsolete", state });
      yield* prompt.line("join");
      yield* prompt.line("@lookalike leave --room .");
      expect(retried.sent.filter((op) => op._tag === "changeMembership")).toHaveLength(3);
      expect((yield* f.run(view.membership(view.pin))).state).toEqual(state);
      expect((yield* remote.posts.read(view.pin.room)).map((r) => r.words)).toEqual([
        prefix.slice(1) + "jl",
      ]);
      yield* tab.end;
      yield* Fiber.join(tab.fiber);
    }).pipe(Effect.scoped),
  depth,
);

const readers = Effect.fnUntraced(function* (draw: Parameters<typeof lab>[0], short = false) {
  const f = yield* lab(draw);
  const author = yield* f.install([f.host]);
  const { client } = projectPosts(
    author.runner,
    f.computer,
    { _tag: "project", project: f.project, root: f.root },
    [f.host],
    f.postContent,
  );
  const pin = yield* author.run(client.open("/public"));
  const reader = short
    ? yield* f.install(
        [f.guest],
        wrap(f.ledger, (tx) => ({
          ...tx,
          read: (name, after, options) =>
            name === "os/rooms/public"
              ? tx.read(name, after, { limit: 1 })
              : tx.read(name, after, options),
        })),
        undefined,
        undefined,
        false,
        1,
      )
    : f;
  const shell = reader.p.fabsh({});
  const prompt = yield* reader.run(shell.prompt("/public"));
  const display = yield* reader.run(prompt.display);
  const { membership, change, page } = display;
  if (!membership || !change || !page) return yield* Effect.die("missing room controls");
  const view = { ...display, membership, change, page };
  const leave = reader.run(
    Effect.gen(function* () {
      const { state } = yield* view.membership(view.pin);
      expect(state._tag).toBe("joined");
      yield* view.change({
        _tag: "leave",
        read: view.pin,
        expected: state.revision,
        local: delivery("leave"),
        sentAt: draw.id,
      });
      expect((yield* view.membership(view.pin)).state._tag).toBe("away");
    }),
  );
  return {
    reader,
    shell,
    prompt,
    view,
    leave,
    post: (text: string) => author.run(client.submit(pin, delivery(text), text)),
    remove: (text: string) =>
      author.run(client.remove(pin.room, { issuer: f.root, local: delivery(text) })),
  };
});

it.effect.prop(
  "R7 a slow display rechecks the join between peer posts on one page",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { reader, shell, post, leave } = yield* readers(draw);
      const release = yield* Deferred.make<void>();
      const first = "first" + draw.word;
      const withheld = "withheld" + draw.id;
      const tab = yield* screen(reader, shell, "/public", true, {}, (bytes) =>
        bytes.includes(first) ? Deferred.await(release) : Effect.void,
      );
      yield* joinRoom(tab);
      yield* post(first);
      yield* post(withheld);
      yield* tab.wake();
      yield* tab.see(first);
      yield* leave;
      yield* Deferred.succeed(release, undefined);
      yield* tab.send(type("resume"));
      yield* tab.see("> resume");
      yield* tab.end;
      yield* Fiber.join(tab.fiber);
      expect(tab.log.join("")).not.toContain(withheld);
    }).pipe(Effect.scoped),
  depth,
);

for (const last of [false, true])
  it.effect.prop(
    last
      ? "R7 EOF rechecks buffered peer posts after the last page"
      : "R7 EOF drops buffered peer posts when a later page loses the join",
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const { reader, prompt, view, post, leave } = yield* readers(draw, true);
        let left = false;
        const display = Effect.succeed({
          ...view,
          page: (pull: Parameters<typeof view.page>[0]) =>
            view.page(pull).pipe(
              Effect.tap((part) => {
                if (pull._tag !== "updates" || (part.through === part.head) !== last)
                  return Effect.void;
                left = true;
                return leave;
              }),
            ),
        });
        const tab = yield* screen(reader, { prompt: () => Effect.succeed({ ...prompt, display }) });
        yield* joinRoom(tab);
        const text = "buffered" + draw.word;
        yield* post(text + "A");
        yield* post(text + "B");
        yield* tab.end;
        yield* Fiber.join(tab.fiber);
        expect(left).toBe(true);
        expect(tab.log.join("")).not.toContain(text);
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "R3 look-back applies a removal beyond a held short page without losing the held post",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { reader, shell, post, remove } = yield* readers(draw, true);
      const removed = "gone" + draw.id;
      const held = "held" + draw.word;
      yield* post(removed);
      const tab = yield* screen(reader, shell);
      yield* tab.see(removed);
      yield* joinRoom(tab);
      yield* tab.send(key("pageup"));
      expect(yield* tab.see("Joined for updates")).toContain(removed);
      yield* post(held);
      yield* remove(removed);
      yield* TestClock.adjust("11 seconds");
      yield* tab.resize(96);
      const frame = yield* tab.see("Joined for updates");
      expect(frame).not.toContain(removed);
      expect(frame).not.toContain(held);
      yield* tab.send(key("escape"));
      yield* tab.see(held);
      yield* tab.end;
      yield* Fiber.join(tab.fiber);
      expect(tab.log.filter((line) => line.includes(held))).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R3 a separate snapshot shell keeps initial history and personal outcomes without peer updates",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { reader, shell, post, view } = yield* readers(draw);
      const separate = {
        prompt: (path: string) =>
          Effect.map(shell.prompt(path), (prompt) => ({
            ...prompt,
            display: Effect.map(prompt.display, ({ pin, issuer, answered, read }) => ({
              pin,
              issuer,
              answered,
              read,
            })),
          })),
      };
      const earlier = "earlier" + draw.id;
      const later = "later" + draw.word;
      const mine = "mine" + draw.id;
      yield* post(earlier);
      const tab = yield* screen(reader, separate);
      yield* tab.see(earlier);
      yield* post(later);
      yield* tab.wake();
      yield* tab.send(type("# " + mine), enter);
      yield* tab.see("#   " + mine);
      yield* tab.end;
      yield* Fiber.join(tab.fiber);
      expect(tab.log.join("")).not.toContain(later);
      expect((yield* reader.run(view.read)).map((row) => row.words)).toEqual([
        earlier,
        later,
        " " + mine,
      ]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R3 a remote with only the original post operations can still open, read and post",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, b, A, B, open } = yield* network(draw);
      const remote = A.remote(yield* open(a));
      const { issuer, lookup, open: enterRoom, read, submit, remove, sync } = remote.posts;
      const shell = f.p.fabsh({
        remote: {
          ...remote,
          posts: { issuer, lookup, open: enterRoom, read, submit, remove, sync },
        },
      });
      const peer = B.remote(yield* open(b)).posts;
      const pin = yield* peer.open("/public");
      const earlier = "earlier" + draw.id;
      const later = "later" + draw.word;
      const mine = "mine" + draw.id;
      yield* peer.submit(pin, delivery("earlier"), earlier);
      const tab = yield* screen(f, shell);
      yield* tab.see(earlier);
      yield* peer.submit(pin, delivery("later"), later);
      yield* tab.wake();
      yield* tab.send(type("# " + mine), enter);
      yield* tab.see("#   " + mine);
      yield* tab.end;
      yield* Fiber.join(tab.fiber);
      expect(tab.log.join("")).not.toContain(later);
      const prompt = yield* f.run(shell.prompt("/public"));
      const view = yield* f.run(prompt.display);
      expect((yield* f.run(view.read)).map((row) => row.words)).toEqual([
        earlier,
        later,
        " " + mine,
      ]);
    }).pipe(Effect.scoped),
  depth,
);

for (const first of ["membership", "readPosts"] as const)
  it.effect.prop(
    "R3 a temporary first " + first + " keeps the draft and the initial history request",
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const { f, a, b, A, B, open } = yield* network(draw);
        yield* f.add("public", f.room, f.path.slice(8), "own");
        yield* f.setup(f.room);
        yield* f.grant(f.room, "reader");
        yield* f.grant(f.room, "writer");
        const link = yield* open(a);
        const interrupted = interrupt(link, first, false);
        let online = false;
        let pins = 0;
        const remote = A.remote({
          ...link,
          exchange: (op) =>
            Effect.suspend(() => {
              if (op._tag === "openRoom") pins++;
              return !online && op._tag === first
                ? interrupted.link.exchange(op)
                : link.exchange(op);
            }),
        });
        const { issuer, lookup, open: enterRoom, read, submit, remove, sync } = remote.posts;
        const shell = f.p.fabsh({
          remote:
            first === "membership"
              ? remote
              : {
                  ...remote,
                  posts: { issuer, lookup, open: enterRoom, read, submit, remove, sync },
                },
        });
        const peer = B.remote(yield* open(b)).posts;
        const pin = yield* peer.open(f.path);
        const earlier = "earlier" + draw.id;
        const later = "later" + draw.word;
        const mine = "mine" + draw.id;
        yield* peer.submit(pin, delivery("earlier"), earlier);
        const tab = yield* screen(f, shell, f.path);
        yield* tab.send(type("# " + mine));
        yield* tab.see("> # " + mine);
        expect(interrupted.sent.length).toBeGreaterThan(0);
        expect(tab.log).toEqual([]);
        online = true;
        yield* tab.wake();
        expect(yield* tab.see(earlier)).toContain("> # " + mine);
        yield* peer.submit(pin, delivery("later"), later);
        yield* tab.wake();
        yield* tab.send(enter);
        yield* tab.see("#   " + mine);
        yield* f.grant(f.room, "reader", f.them, "Delete");
        yield* tab.wake();
        expect(yield* Effect.flip(Fiber.join(tab.fiber))).toMatchObject({ reason: "denied" });
        expect(pins).toBe(1);
        expect(tab.log.filter((line) => line.includes(earlier))).toHaveLength(1);
        expect(tab.log.join("")).not.toContain(later);
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "F1 the original shell display paints, delivers each line once and closes",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, A, a, open } = yield* network(draw);
      const called: string[] = [];
      const shell = f.p.fabsh({ remote: A.remote(yield* open(a)) });
      const original = {
        prompt: (path: string) =>
          shell.prompt(path).pipe(
            Effect.map((p) => ({
              ...p,
              line: (source: string) =>
                Effect.sync(() => {
                  called.push(source);
                  return { _tag: "local" } as const;
                }),
              display: p.display.pipe(
                Effect.map(({ pin, read, issuer, answered }) => ({ pin, read, issuer, answered })),
              ),
            })),
          ),
      };
      // Construct the exported Node effect. Run the same caller with the test terminal.
      void terminal(original, "/public", Stream.empty);
      const ui = yield* screen(f, original);
      expect(called).toEqual([]);
      const text = "test" + draw.id;
      yield* ui.send(type(text), enter);
      yield* ui.end;
      yield* Fiber.join(ui.fiber);
      expect(called).toEqual([text]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C4 Right rechecks room and accepted own aliases on every binding change",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setupShell(draw);
      const { pin } = yield* f.run((yield* f.prompt()).display);
      let occupied = true;
      const own = "own" + draw.id;
      const s = yield* screen(
        f,
        f.shell({
          local: (room, name) =>
            occupied && room === "public" && (name === "after" || name === own)
              ? f.binding
              : undefined,
        }),
      );
      const source = "child --ticket 7 as after";
      const summonAs = "summon " + f.name + " as";
      const summon = summonAs + " " + own;
      yield* s.wake({
        read: pin,
        reply: {
          _tag: "updated",
          id: f.local,
          through: f.local,
          target: f.actor.to.id,
          steps: [],
          changes: [
            {
              _tag: "event",
              source: f.actor.to.id,
              occurrence: "job",
              event: { _tag: "event", name: "passed", data: "job" },
            },
          ],
        },
        describe: () => ({
          kind: "line",
          at: 0,
          senders: [{ name: "user", id: "other" }],
          text: source,
        }),
      });
      yield* s.see(">  " + source);
      const clear = key("c", undefined, true);
      // The cursor escape bounds the suffix, including any speaker, at its painted end.
      const seeGuess = (prefix: string, suffix: string, speaker = "") =>
        s.see("public> " + prefix + " › " + suffix + speaker + "\x1b[");
      yield* s.send(type(summon));
      yield* s.see("public> " + summon);
      expect(yield* f.mail("root")).toHaveLength(0);
      yield* s.send(enter, type("sum"));
      yield* seeGuess("sum", summonAs.slice(3));
      expect(yield* f.mail("root")).toHaveLength(1);
      for (const [round, taken] of [true, false, true].entries()) {
        if (taken !== occupied) {
          occupied = taken;
          yield* s.wake();
        }
        for (const word of [source, summon]) {
          const prefix = word.slice(0, 3);
          const result = taken ? word.slice(0, word.lastIndexOf(" ")) : word;
          // Consume earlier paints even when a prior round showed the very same guess.
          const marker = "// reset " + round + " " + prefix;
          yield* s.send(clear, type(marker));
          yield* s.see("public> " + marker);
          yield* s.send(clear, type(prefix));
          yield* seeGuess(prefix, result.slice(prefix.length), word === source ? "  user" : "");
          yield* s.send(key("right"));
          expect((yield* s.see("public> " + result)).split("> ").at(-1)).toBe(result);
        }
      }
      yield* s.end;
      yield* Fiber.join(s.fiber);
      expect(yield* f.mail("root")).toHaveLength(1);
      expect(yield* f.mail()).toHaveLength(0);
    }).pipe(Effect.scoped),
  depth,
);

it.effect(
  "C6 the Node terminal carries a settings failure through SendFailed before opening a prompt",
  () =>
    Effect.gen(function* () {
      const connection = storage();
      const setting = vi
        .spyOn(HostSettings, "settings", "get")
        .mockReturnValue(Effect.fail(connection));
      const shell = { prompt: () => Effect.die("unexpected prompt") };
      const call: Effect.Effect<void, PlatformError.PlatformError | SendFailed, SendDoor> =
        terminal(shell, "/work", Stream.empty);
      const failure = yield* call.pipe(
        Effect.provideService(SendDoor, () => expect.fail("unexpected admission")),
        Effect.flip,
        Effect.ensuring(Effect.sync(() => setting.mockRestore())),
      );
      expect(failure).toMatchObject({ _tag: "SendFailed", reason: "unavailable", connection });
    }),
);

it.effect.prop(
  "C6 F12 the previous three-argument terminal accepts a display without a projection or starts",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setupShell(draw);
      const current = f.shell();
      const legacy = {
        prompt: (path: string) =>
          current.prompt(path).pipe(
            Effect.map((prompt) => ({
              ...prompt,
              display: Effect.map(prompt.display, ({ pin, read, issuer, answered }) => ({
                pin,
                read,
                issuer,
                answered,
              })),
            })),
          ),
      };
      for (const shell of [current, legacy]) {
        const call: Effect.Effect<void, PlatformError.PlatformError | SendFailed, SendDoor> =
          terminal(shell, "/public", Stream.empty);
        expect(Effect.isEffect(call)).toBe(true);
      }
      const s = yield* screen(f, legacy);
      const post = "sent" + draw.id;
      yield* s.send(type("# " + post), enter);
      expect(yield* s.see("#   " + post)).toContain("public> ");
      yield* s.end;
      yield* Fiber.join(s.fiber);
      expect(yield* read(f.ledger, "os/rooms/public")).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C2 generic ActorName lists every visible binding in a mixed room",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setupShell(draw);
      yield* f.installEntry("/bin", "bin", "land", {
        ticket: Schema.Int,
        builder: Program.ActorName,
        note: Schema.String,
      });
      const visible = ["scout", "forge", "t7", "t8", "t9"];
      const hidden = "hidden" + draw.id;
      const s = yield* screen(
        f,
        f.shell({
          actorNames: () => [...visible, hidden],
          local: (room, name) =>
            name === hidden
              ? { ...f.binding, to: { ...f.binding.to, room: "other" } }
              : room === "public" && visible.includes(name)
                ? f.binding
                : undefined,
        }),
        "/public",
        true,
        { open: "at" },
      );
      const clear = key("c", undefined, true);
      yield* s.send(type("land --ticket 7 --builder @"));
      const frame = yield* s.latest;
      expect(frame).toContain("@forge  @scout  @t7  @t8  @t9  (5)");
      expect(frame).not.toContain(hidden);
      yield* s.send(clear, type("stop @t"));
      expect(yield* s.latest).toContain("@t7  @t8  @t9  (3)");
      yield* s.send(clear, type("land --ticket 7 --note @"));
      expect(yield* s.latest).not.toContain("@forge");
      expect(f.routeCalls).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "Ordinary history rechecks the selected occurrence, source and current job",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, local, again } = yield* missingReply(draw);
      const { remote } = yield* again;
      const to = (yield* local.rooms.local(f.room, "after"))!.to;
      const read = yield* remote.posts.open(f.path);
      const follow = requests(to);
      const first = picture(yield* local.run(local.p.follow(follow.open)));
      const text = "@after verify";
      expect((yield* local.exec(text))._tag).toBe("accepted");
      yield* Effect.repeat(local.registry.whereis(to.name), { until: Option.isNone });
      const reply = picture(yield* local.run(local.p.follow(follow.next(first.through))));
      expect((yield* local.exec(f.line(draw.id + 2)))._tag).toBe("accepted");
      yield* decisions(f.ledger, 3);
      let visible = true;
      const s = yield* screen(
        local,
        local.p.fabsh({
          remote: {
            ...remote,
            inspect: (query) =>
              remote
                .inspect(query)
                .pipe(
                  Effect.map((snapshot) =>
                    visible
                      ? snapshot
                      : { ...snapshot, team: snapshot.team.filter((item) => item.job !== to.id) },
                  ),
                ),
          },
        }),
        f.path,
      );
      yield* s.wake({
        read,
        reply,
        describe: () => ({
          kind: "line",
          at: 0,
          senders: [{ id: "person", name: "person" }],
          text,
        }),
      });
      // The project tells the line as well, under its sender's own name. The caller's row comes last, so it is the one selected.
      yield* s.see("person   >  " + text);
      yield* s.send(key("pageup"), select, type("c"), type("r"));
      expect(yield* s.see("> " + text)).toContain("changed");
      expect(s.output.join("").split("\x1b]52;c;")).toHaveLength(2);
      visible = false;
      yield* s.send(enter);
      expect(yield* s.see("unavailable")).toContain("> " + text);
      yield* s.send(key("c", undefined, true), key("pageup"), select);
      yield* s.see("[@]");
      yield* s.send(type("c"), type("r"), key("escape"), type("# unrelated"), enter);
      yield* s.end;
      yield* Fiber.join(s.fiber);
      expect(s.log.filter((row) => row.includes("#   unrelated"))).toHaveLength(1);
      expect(s.output.join("").split("\x1b]52;c;")).toHaveLength(2);
      expect(s.output.filter((frame) => frame.includes("> " + text))).toHaveLength(2);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S10 peer posts held behind a private choice still need the current join",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { reader, prompt, view, post, leave } = yield* readers(draw, true);
      let active = false;
      const question = {
        offer: "offer" + draw.id,
        reference: "reference" + draw.word,
        requester: "me",
        agent: "scout",
        path: "~/bin/land.fab",
        revision: "v1",
        session: "pending",
        text: "private-body",
      };
      const questions = {
        read: Effect.sync(() => (active ? [question] : [])),
        answer: () => Effect.die("unexpected answer"),
      };
      // The next page cannot start until the terminal acknowledges the first.
      const held = "behind" + draw.id;
      const applied = yield* Deferred.make<void>();
      let fetched = false;
      const display = Effect.succeed({
        ...view,
        questions,
        page: (pull: Parameters<typeof view.page>[0]) =>
          view.page(pull).pipe(
            Effect.tap((part) => {
              if (fetched) return Deferred.succeed(applied, undefined);
              fetched = part.rows.some((row) => row.words === held);
              return Effect.void;
            }),
          ),
      });
      const tab = yield* screen(reader, { prompt: () => Effect.succeed({ ...prompt, display }) });
      yield* tab.resize(100, 24);
      yield* joinRoom(tab);
      yield* tab.send(type("draft"));
      yield* tab.see("> draft");
      active = true;
      yield* tab.wake();
      expect(yield* tab.see("<tab>")).toContain("> draft");
      yield* tab.send(key("c", undefined, true), key("tab"));
      yield* tab.see(question.text);
      yield* post(held);
      yield* post("later" + draw.word);
      yield* tab.wake();
      yield* Deferred.await(applied);
      if (draw.order) {
        yield* leave;
        active = false;
        yield* tab.wake();
        yield* tab.see("No longer available");
      } else {
        yield* tab.send(key("escape"));
        yield* tab.see(held);
      }
      expect(tab.log.filter((line) => line.includes(held))).toHaveLength(draw.order ? 0 : 1);
      yield* tab.send(key("pageup"));
      const history = yield* tab.see("Posting in public");
      expect(history).not.toContain(question.text);
      if (draw.order) expect(history).not.toContain(held);
      else expect(history).toContain(held);
      yield* tab.send(key("escape"));
      yield* tab.end;
      yield* Fiber.join(tab.fiber);
      if (draw.order) expect(tab.log.join("")).not.toContain(held);
    }).pipe(Effect.scoped),
  depth,
);

const reminder = Effect.fnUntraced(function* (draw: Parameters<typeof network>[0]) {
  const { f, A, a, B, b, open } = yield* network(draw);
  const link = yield* open(a);
  const cut = interrupt(link, "membership", draw.order);
  let offline = false;
  const remote = A.remote({ ...link, exchange: (op) => (offline ? cut.link : link).exchange(op) });
  const posts = A.remote(yield* open(a)).posts;
  const pin = yield* posts.open("/public");
  yield* posts.change({
    _tag: "join",
    read: pin,
    local: delivery("start"),
    expected: Revision.make(0),
    sentAt: draw.id,
  });
  const peer = B.remote(yield* open(b)).posts;
  const other = yield* peer.open("/public");
  const post = (id: string, text: string) => peer.submit(other, delivery(id), text);
  return {
    f,
    remote,
    post,
    shell: f.p.fabsh({ remote }),
    check: posts.unread!(pin)(),
    disconnect: (value: boolean) => {
      offline = value;
    },
  };
});
const back = key("pageup");
const mark = type("M");

it.effect.prop(
  "U3 each prompt must paint all parts of the selected range and receive a deliberate mark",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, shell, post, check } = yield* reminder(draw);
      const columns = 34 + (draw.word % 10);
      const first = "start" + draw.id;
      const long = "middle" + "界🌿é".repeat(30 + (draw.id % 9)) + "\x1b tail";
      const last = "last" + draw.word;
      yield* post("one", first);
      yield* post("two", long);
      yield* post("three", last);
      const tab = yield* screen(f, shell);
      const other = yield* screen(f, shell);
      for (const t of [tab, other]) yield* t.see(last);
      yield* other.resize(100, 18);
      yield* other.send(back);
      expect(yield* other.see("M Mark read")).toContain(first);
      yield* other.send(key("paste-start"), mark, key("paste-end"));
      expect(yield* other.latest).toContain("3 unread");
      yield* tab.resize(columns, 6);
      yield* tab.send(back);
      // The first count can arrive after the view opens. One frame then holds every control.
      const history = yield* tab.see("M Mark read");
      expect(history).toContain("Joined for updates");
      expect(history).toContain("Esc Return  w whole  c copy");
      expect(history).toContain(last);
      expect(history).not.toContain(first);
      expect(yield* check).toMatchObject({ unread: 3 });
      yield* tab.send(mark);
      yield* tab.see("Unread posts above");
      yield* TestClock.adjust("11 seconds");
      expect(yield* tab.latest).toContain("Unread posts above");
      expect(yield* check).toMatchObject({ unread: 3 });
      // Here the chosen post is cut off and an unread one above it was never shown.
      yield* tab.send(key("up"));
      const cut = yield* tab.latest;
      expect(cut).toContain("middle");
      for (const words of ["Unread posts above", "tail", first]) expect(cut).not.toContain(words);
      yield* tab.send(mark);
      expect(yield* tab.see("Unread posts above")).not.toContain("This post has more below");
      yield* tab.send(key("up"));
      yield* tab.see(first);
      yield* tab.send(key("down"));
      const beginning = yield* tab.see("middle");
      expect(beginning).not.toContain("tail");
      yield* tab.send(mark);
      expect(yield* tab.see("This post has more below")).not.toContain("Unread posts above");
      yield* TestClock.adjust("100 millis");
      expect(yield* check).toMatchObject({ unread: 3 });
      // One press shows one more line. The most a draw needs is 13: 38 columns and 37 or 38 repeats, of 34 to 43 and 30 to 38.
      for (let i = 0; i < 13 && !(yield* tab.latest).includes("tail"); i++)
        yield* tab.send(type("]"));
      expect(yield* tab.latest).toContain("tail");
      yield* tab.send(key("down"));
      yield* tab.see(last);
      yield* tab.resize(0, 0);
      yield* TestClock.adjust("100 millis");
      yield* tab.send(mark);
      yield* TestClock.adjust("100 millis");
      expect(yield* check).toMatchObject({ unread: 3 });
      yield* tab.resize(100, 12);
      yield* tab.see("Mark read through here");
      yield* tab.send(mark);
      yield* tab.see("0 unread");
      expect(yield* check).toMatchObject({ unread: 0 });
      for (const t of [tab, other]) {
        yield* t.end;
        yield* Fiber.join(t.fiber);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "U3 Mark read on posts from before the join refuses nothing and moves nothing",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, A, a, B, b, open } = yield* network(draw);
      const peer = B.remote(yield* open(b)).posts;
      const other = yield* peer.open("/public");
      const last = "earlier" + draw.word;
      yield* peer.submit(other, delivery("one"), "first");
      yield* peer.submit(other, delivery("two"), last);
      const remote = A.remote(yield* open(a));
      const pin = yield* remote.posts.open("/public");
      yield* remote.posts.change(join(pin, draw.id));
      const tab = yield* screen(f, f.p.fabsh({ remote }));
      yield* tab.see(last);
      yield* tab.resize(100, 12);
      yield* tab.send(back);
      expect(yield* tab.see("M Mark read")).toContain(last);
      yield* tab.send(mark);
      const after = yield* tab.latest;
      expect(after).toContain("0 unread");
      expect(after).toContain("M Mark read");
      expect(after).not.toMatch(/Unread posts above|more below/u);
      yield* peer.submit(other, delivery("three"), "news");
      expect(yield* remote.posts.unread!(pin)()).toMatchObject({ unread: 1 });
      yield* tab.end;
      yield* Fiber.join(tab.fiber);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "U6 the setting decides which prompt line and single bell a new post gets, never the count",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, shell, post, check, disconnect } = yield* reminder(draw);
      const bells = (...tabs: Screen[]) =>
        tabs.flatMap((t) => t.output).filter((frame) => frame.includes("\x07")).length;
      const a = yield* screen(f, shell);
      const b = yield* screen(f, shell);
      const pipe = yield* screen(f, shell, "/public", false);
      const tabs = draw.order ? [pipe, a, b] : [b, pipe, a];
      const deliver = Effect.fnUntraced(function* (id: string) {
        yield* post(id, id + draw.word);
        for (const t of tabs) {
          yield* t.wake();
          yield* t.see(id + draw.word);
          yield* t.latest;
        }
      });
      const choose = Effect.fnUntraced(function* (mode: string) {
        yield* a.send(back, type("A"));
        const frame = yield* a.see("A " + mode);
        yield* a.send(key("escape"));
        yield* TestClock.adjust("11 seconds");
        yield* b.latest;
        return frame;
      });
      yield* deliver("plain");
      for (const t of [a, b]) expect(yield* t.latest).not.toContain("unread");
      expect(bells(a, b)).toBe(0);
      expect(yield* choose("All")).toContain("1 unread · 0 mentions");
      for (const t of [a, b]) expect(yield* t.latest).toContain("1 unread · 0 mentions\r\n");
      expect(bells(a, b)).toBe(0);
      yield* deliver("loud");
      for (const t of [a, b]) expect(yield* t.latest).toContain("2 unread · 0 mentions\r\n");
      expect(bells(a, b)).toBe(1);
      // Posts that a lost connection missed are catch-up in every prompt.
      disconnect(true);
      yield* post("missed", "missed" + draw.word);
      for (const t of tabs) {
        yield* t.wake();
        yield* t.latest;
      }
      disconnect(false);
      for (const t of tabs) {
        yield* t.wake();
        yield* t.see("missed" + draw.word);
      }
      for (const t of [a, b]) expect(yield* t.latest).toContain("3 unread · 0 mentions\r\n");
      expect(bells(a, b)).toBe(1);
      yield* choose("Quiet");
      yield* deliver("silent");
      for (const t of [a, b]) expect(yield* t.latest).not.toContain("unread");
      expect(bells(a, b)).toBe(1);
      expect(yield* choose("Mentions")).toContain("4 unread");
      // Two quick presses move two settings.
      yield* a.send(back, type("A"), type("A"));
      yield* a.latest;
      expect(yield* check).toMatchObject({ mode: "quiet", unread: 4 });
      yield* a.send(type("A"), type("A"), type("A"), type("A"), type("A"));
      yield* a.latest;
      expect(yield* check).toMatchObject({ mode: "all", unread: 4 });
      // Two choices that waited for the project both land on the first answer.
      disconnect(true);
      yield* a.send(type("A"), type("A"));
      expect(yield* a.latest).toContain("Waiting for the project");
      expect(yield* check).toMatchObject({ mode: "all", unread: 4 });
      disconnect(false);
      yield* a.wake();
      yield* a.latest;
      expect(yield* check).toMatchObject({ mode: "mentions", unread: 4 });
      yield* a.send(type("A"));
      yield* a.latest;
      yield* a.send(key("escape"));
      const late = yield* screen(f, shell);
      expect(yield* late.latest).toContain("4 unread");
      expect(bells(a, b, late)).toBe(1);
      expect(yield* check).toMatchObject({ unread: 4 });
      yield* a.send(back, type("l"));
      expect(yield* a.see("j Join for updates")).not.toMatch(/unread|Mark read/u);
      expect(yield* a.latest).not.toMatch(/unread|Mark read/u);
      expect(bells(pipe)).toBe(0);
      expect(pipe.output.join("")).not.toContain("unread");
      for (const t of [a, b, pipe, late]) {
        yield* t.end;
        yield* Fiber.join(t.fiber);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "U6 a count that loses a race to another opening prompt still rings for the new post",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, A, a, B, b, open } = yield* network(draw);
      const link = yield* open(a);
      const posts = A.remote(yield* open(a)).posts;
      const pin = yield* posts.open("/public");
      yield* posts.change(join(pin, draw.id));
      const peer = B.remote(yield* open(b)).posts;
      const other = yield* peer.open("/public");
      const words = "raced" + draw.word;
      let counting = false;
      let armed = false;
      const remote = A.remote({
        ...link,
        exchange: (op) =>
          Effect.tap(link.exchange(op), () =>
            Effect.suspend(() => {
              if (!counting || !armed || op._tag !== "membership") return Effect.void;
              armed = false;
              // The other prompt saves a newer count while this one still holds the older answer.
              return Effect.andThen(
                peer.submit(other, delivery("raced"), words),
                posts.unread!(pin)(),
              ).pipe(Effect.orDie, Effect.asVoid);
            }),
          ),
      });
      const unread: NonNullable<typeof remote.posts.unread> = (read) => {
        const count = remote.posts.unread!(read);
        return (...args) =>
          Effect.suspend(() => {
            counting = true;
            return count(...args);
          }).pipe(Effect.ensuring(Effect.sync(() => (counting = false))));
      };
      const shell = f.p.fabsh({ remote: { ...remote, posts: { ...remote.posts, unread } } });
      const tab = yield* screen(f, shell);
      yield* tab.send(back);
      yield* tab.see("M Mark read");
      yield* tab.send(type("A"));
      yield* tab.see("A All");
      yield* tab.latest;
      yield* tab.send(key("escape"));
      yield* tab.latest;
      armed = true;
      yield* tab.wake();
      yield* tab.latest;
      expect(armed).toBe(false);
      yield* tab.wake();
      expect(yield* tab.latest).toContain("1 unread");
      expect(tab.output.filter((frame) => frame.includes("\x07"))).toHaveLength(1);
      yield* tab.end;
      yield* Fiber.join(tab.fiber);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "U4 a held arrival and a second post during retry stay unread in both prompts",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, shell, post, check, disconnect } = yield* reminder(draw);
      const chosen = "selected" + draw.id;
      const held = "held" + draw.word;
      yield* post("first", chosen);
      const a = yield* screen(f, shell);
      const b = yield* screen(f, shell);
      for (const t of [a, b]) yield* t.see(chosen);
      yield* a.send(back);
      // The first count can arrive after the view opens.
      expect(yield* a.see("1 unread")).toContain("Joined for updates");
      yield* a.send(type("A"));
      yield* a.see("All");
      yield* post("second", held);
      yield* a.wake();
      const before = yield* a.see("2 unread");
      expect(before).not.toContain(held);
      expect(before).toContain(chosen);
      disconnect(true);
      yield* a.send(mark);
      yield* a.see("Waiting for the project");
      expect(yield* check).toMatchObject({ unread: 2 });
      yield* post("third", "later");
      disconnect(false);
      yield* TestClock.adjust("11 seconds");
      expect(yield* a.latest).toContain("2 unread");
      expect(yield* a.latest).not.toContain("alerted");
      yield* TestClock.adjust("11 seconds");
      expect(yield* b.latest).toContain("2 unread");
      expect(yield* check).toMatchObject({ unread: 2 });
      yield* a.send(key("escape"));
      yield* a.see(held);
      for (const t of [a, b]) {
        yield* t.end;
        yield* Fiber.join(t.fiber);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "U8 live alerts leave the edit, cursor and selected private question intact",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, remote, post, check } = yield* reminder(draw);
      const question = {
        offer: "offer" + draw.word,
        reference: "ref",
        requester: "me",
        agent: "scout",
        path: "~/bin/land.fab",
        revision: "v1",
        session: "pending",
        text: "original private question",
      };
      const shell = f.p.fabsh({
        remote: {
          ...remote,
          questions: () => ({
            read: Effect.succeed([question]),
            answer: () => Effect.die("unexpected answer"),
          }),
        },
      });
      const tab = yield* screen(f, shell);
      yield* tab.resize(100, 20);
      yield* tab.send(type("# draft"), key("left"), back);
      expect(yield* tab.see("Mentions")).toContain("Joined for updates");
      yield* tab.send(type("A"));
      yield* tab.see("All");
      yield* tab.send(key("escape"));
      yield* post("live", "outside");
      yield* tab.wake();
      yield* tab.see("outside");
      yield* tab.send(type("X"));
      expect(yield* tab.see("drafXt")).toContain("public>");
      yield* tab.send(key("c", undefined, true), key("tab"));
      yield* tab.see(question.text);
      yield* post("held", "behind");
      yield* tab.wake();
      yield* TestClock.adjust("11 seconds");
      expect(yield* tab.latest).toContain(question.text);
      expect(yield* tab.latest).not.toContain("behind");
      yield* tab.send(key("escape"));
      yield* tab.see("behind");
      expect(yield* check).toMatchObject({ unread: 2 });
      expect(yield* tab.latest).toContain("2 unread");
      // With room for one row above the prompt, the waiting question has it.
      yield* tab.resize(100, 2);
      const low = yield* tab.latest;
      expect(low).toContain("@scout");
      expect(low).not.toContain("unread");
      expect(low.split("\r\n")).toHaveLength(2);
      yield* tab.end;
      yield* Fiber.join(tab.fiber);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "U9 a project prompt, a snapshot and an earlier room client offer no Mark read",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, A, b, B, open } = yield* network(draw);
      const remote = A.remote(yield* open(a));
      const { unread: _, ...posts } = remote.posts;
      const installed = f.p.fabsh({ remote });
      const snapshot = {
        prompt: (path: string) =>
          Effect.map(installed.prompt(path), (prompt) => ({
            ...prompt,
            display: Effect.map(prompt.display, ({ pin, issuer, answered, read }) => ({
              pin,
              issuer,
              answered,
              read,
            })),
          })),
      };
      const plain = Effect.fnUntraced(function* (
        on: typeof f,
        shell: Parameters<typeof inTerminal>[0],
        header: string,
      ) {
        const tab = yield* screen(on, shell);
        const words = "mine" + draw.word;
        yield* tab.send(type("# " + words), enter);
        yield* tab.see("#   " + words);
        yield* tab.send(key("pageup"));
        const shown = yield* tab.see(header);
        yield* tab.send(type("M"));
        yield* tab.wake();
        const after = yield* tab.latest;
        for (const frame of [shown, after]) {
          expect(frame).toContain(words);
          expect(frame).not.toMatch(/Mark read|unread/u);
        }
        yield* tab.end;
        yield* Fiber.join(tab.fiber);
      });
      const project = yield* network(draw);
      yield* plain(project.f, project.f.p.fabsh({}), "Join for updates");
      yield* remote.posts.change(join(yield* remote.posts.open("/public"), draw.id));
      const peer = B.remote(yield* open(b)).posts;
      yield* peer.submit(yield* peer.open("/public"), delivery("peer"), draw.text);
      yield* plain(f, snapshot, "My requests");
      yield* plain(f, f.p.fabsh({ remote: { ...remote, posts } }), "Joined for updates");
      const saved = yield* history(a.ledger);
      expect(saved.filter((entry) => entry.stream.startsWith("os/post-unread/"))).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

for (const action of ["copy", "whole copy", "reuse", "enter"])
  it.effect.prop(
    "Post " + action + " needs continuous access to the pinned room",
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const { f, a, b, A, B, open } = yield* network(draw);
        yield* f.add("public", f.room, f.path.slice(8), "own");
        yield* f.setup(f.room);
        yield* f.grant(f.room, "reader");
        const probe = interrupt(yield* open(a), "receive", false);
        const remote = A.remote(probe.link);
        const other = B.remote(yield* open(b)).posts;
        const second = yield* other.open(f.path);
        const text = " marker" + draw.id;
        yield* other.submit(second, f.local, text);
        const s = yield* screen(f, f.p.fabsh({ remote }), f.path);
        yield* s.see("#  " + text);
        yield* s.send(key("pageup"), action === "whole copy" ? type("w") : select);
        yield* s.see(action === "whole copy" ? "#[" + text + "]" : "[#]");
        if (action === "enter") {
          yield* s.send(type("r"));
          yield* s.see("> #" + text);
        }
        yield* f.grant(f.room, "reader", f.them, "Delete");
        yield* f.grant(f.room, "reader");
        yield* s.send(action === "enter" ? enter : type(action === "reuse" ? "r" : "c"));
        yield* s.end;
        yield* Effect.result(Fiber.join(s.fiber));
        expect(s.output.some((row) => row.includes("\x1b]52;c;"))).toBe(false);
        if (action !== "enter")
          expect(s.output.some((row) => row.includes("> #" + text))).toBe(false);
        expect(probe.sent.filter((op) => op._tag === "preparePost" || op._tag === "post")).toEqual(
          [],
        );
      }).pipe(Effect.scoped),
    depth,
  );

for (const outage of ["reuse", "enter", "none"])
  it.effect.prop(
    "Local pending checks the exact send and latest binding, outage at " + outage,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const { f, local, old, source, again } = yield* missingReply(draw);
        const { child } = yield* again;
        const offline = interrupt(old.link, "inspect", false);
        let online = true;
        const recorded = interrupt(
          {
            ...old.link,
            exchange: (op) =>
              Effect.suspend(() => (online ? old.link.exchange(op) : offline.link.exchange(op))),
          },
          "receive",
          false,
        );
        const remote = old.calls.remote(recorded.link);
        const s = yield* screen(local, local.p.fabsh({ remote }), f.path);
        yield* s.send(key("pageup"), type("/"), type("after"), enter);
        expect(yield* s.see("Local pending")).toContain(source);
        online = outage !== "reuse";
        yield* s.send(type("r"));
        if (online) {
          expect(yield* s.see("> " + source)).toContain("changed");
          if (outage === "enter") online = false;
          else {
            expect((yield* local.exec("@after finish"))._tag).toBe("accepted");
            yield* Effect.repeat(local.registry.whereis(child.to.name), { until: Option.isNone });
            expect((yield* local.exec(f.line(draw.id + 2)))._tag).toBe("accepted");
            yield* decisions(f.ledger, 3);
          }
          yield* s.send(enter);
        }
        yield* s.end;
        yield* Fiber.join(s.fiber);
        const lines = s.output.filter((row) => row.includes("> " + source));
        if (outage === "reuse") expect(lines).toEqual([]);
        else {
          expect(lines.length).toBeGreaterThanOrEqual(2);
          expect(lines.at(-1)).toContain(outage === "none" ? "changed" : "unavailable");
        }
        expect(
          recorded.sent.filter((op) => ["prepare", "commit", "receive", "route"].includes(op._tag)),
        ).toEqual([]);
      }).pipe(Effect.scoped),
    depth,
  );

for (const held of ["page", "membership", "preparePost", "post"] as const)
  it.effect.prop(
    "L3 the joined terminal goes on after a late " + held + " with its draft and each line once",
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const { f, a, b, A, B, open, host } = yield* network(draw);
        let hold = false;
        let caught = 0;
        const release = yield* Deferred.make<void>();
        const sent: string[] = [];
        const slow: typeof host = {
          ...host,
          exchange: (binding, op) =>
            Effect.suspend(() => {
              sent.push(op._tag);
              if (!hold || op._tag !== held) return Effect.void;
              hold = false;
              caught++;
              return Deferred.await(release);
            }).pipe(Effect.andThen(host.exchange(binding, op))),
        };
        const p = yield* a.home.saved;
        const link = yield* connect(yield* wire(slow), p, yield* a.home.signer(p));
        const other = B.remote(yield* open(b)).posts;
        const room = yield* other.open("/public");
        const s = yield* screen(f, f.p.fabsh({ remote: A.remote(link) }));
        yield* joinRoom(s);
        const say = (n: number) => " peer" + n + "x" + draw.id;
        yield* other.submit(room, delivery("one"), say(1));
        yield* s.wake();
        yield* s.see(say(1));
        const mine = "mine" + draw.id;
        hold = true;
        if (held === "page" || held === "membership") {
          yield* s.send(type("# " + mine));
          yield* s.see("> # " + mine);
          yield* other.submit(room, delivery("two"), say(2));
          yield* s.wake();
        } else yield* s.send(type("# " + mine), enter);
        yield* Effect.repeat(Effect.yieldNow, { until: () => caught === 1 });
        yield* TestClock.adjust("10 seconds");
        if (held === "preparePost") expect(yield* s.see("nothing sent")).toContain("> # " + mine);
        else if (held === "post") expect(yield* s.see("pending")).toContain("> ");
        else expect(yield* s.latest).toContain("> # " + mine);
        expect(s.fiber.pollUnsafe()).toBeUndefined();
        yield* Deferred.succeed(release, undefined);
        if (held !== "page" && held !== "membership")
          yield* other.submit(room, delivery("two"), say(2));
        yield* s.wake();
        yield* TestClock.adjust("10 seconds");
        // A post held at the project is already placed ahead of the second peer line.
        if (held === "post") yield* s.see("#   " + mine);
        yield* s.see(say(2));
        if (held !== "post") {
          yield* s.send(enter);
          yield* s.see("#   " + mine);
        }
        yield* other.submit(room, delivery("three"), say(3));
        yield* s.wake();
        yield* s.see(say(3));
        yield* s.end;
        yield* Fiber.join(s.fiber);
        for (const text of [say(1), say(2), say(3), "#   " + mine])
          expect(s.log.filter((row) => row.includes(text))).toHaveLength(1);
        // Only the line that was refused says so, and no new words appear.
        expect(s.log.filter((row) => row.includes("Offline · nothing sent"))).toHaveLength(
          held === "preparePost" ? 1 : 0,
        );
        expect(caught).toBe(1);
        expect(sent.filter((tag) => tag === "post")).toHaveLength(1);
        const rows = yield* read(f.ledger, "os/rooms/public");
        expect(rows.filter((row) => row.type === "posted")).toHaveLength(4);
      }).pipe(Effect.scoped),
    // Each run walks a whole joined session, and the draw only changes its words.
    { arbitrary: { runs: 2 } },
  );

for (const loses of [false, true])
  it.effect.prop(
    loses
      ? "F4 job rows whose reply is lost print later, once and in their own order, and posts do not wait"
      : "F8 job rows print among posts in order and once, with the draft kept, and again after a reopen",
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* setupJobs(draw, [sinkRoute]);
        const reader = yield* f.reader();
        const author = yield* f.install([f.host]);
        const post = (text: string) => author.run(author.p.fabsh({}).exec("/public", "#" + text));
        const prompt = yield* reader.run(reader.shell.prompt("/public"));
        const view = yield* reader.run(prompt.display);
        const { followJobs } = view;
        if (!followJobs) return yield* Effect.die("missing jobs");
        let asked = 0;
        // The first reply is lost after the project has answered, and then every second one.
        const lossy = Effect.succeed({
          ...view,
          followJobs: (query: Parameters<typeof followJobs>[0]) =>
            followJobs(query).pipe(
              Effect.tap(() =>
                asked++ % 2 === 0 && loses
                  ? Effect.fail(new SendFailed({ reason: "unavailable" }))
                  : Effect.void,
              ),
            ),
        });
        const shell = { prompt: () => Effect.succeed({ ...prompt, display: lossy }) };
        yield* post("before");
        // Another person's job. What it said before the join is history, and is owed until it arrives.
        yield* f.save(f.to, [f.host]);
        yield* f.publish(0, "one", "a");
        yield* TestClock.adjust("10 seconds");
        yield* f.received(1);
        yield* post("middle");
        const first = yield* screen(reader, shell);
        // Lost replies change which comes first, so wait for each in any order. The limit counts what the prompt asks,
        // not the clock, since a busy machine can answer after many steps of it.
        const logged = Effect.fnUntraced(function* (tab: Screen, ...words: string[]) {
          const from = asked;
          while (!words.every((word) => tab.log.some((line) => line.includes(word)))) {
            expect(asked - from).toBeLessThanOrEqual(5);
            yield* TestClock.adjust("11 seconds");
            yield* tab.latest;
          }
        });
        yield* logged(first, "middle", "left: passed", "sink: running");
        yield* first.latest;
        const opening = [...first.log];
        yield* joinRoom(first);
        // The look-back screen draws the same rows again. Only the log is read here.
        first.log.length = 0;
        const draft = "# draft" + draw.word;
        yield* first.send(type(draft));
        yield* first.see(draft);
        yield* post("after");
        yield* f.publish(1, "two", "b");
        yield* TestClock.adjust("10 seconds");
        yield* f.received(2);
        yield* post("end");
        yield* TestClock.adjust("11 seconds");
        expect(yield* first.see("end")).toContain(draft);
        yield* logged(first, "end", "right: passed");
        yield* first.send(key("c", undefined, true));
        const printed = [...opening, ...first.log];
        // Reading the history again finds every row again, and prints none of them twice.
        yield* first.send(key("pageup"));
        yield* first.see("Joined for updates");
        yield* first.send(key("h", "h"));
        yield* first.latest;
        first.log.length = 0;
        yield* first.send(key("escape"));
        yield* first.see("> ");
        yield* TestClock.adjust("22 seconds");
        yield* first.latest;
        const reread = [...first.log];
        yield* first.end;
        yield* Fiber.join(first.fiber);
        // Missed while the prompt is closed.
        yield* f.publish(1, "three", "c");
        const again = yield* screen(reader, shell);
        yield* logged(again, "end", "left: passed", "sink: running");
        yield* again.end;
        yield* Fiber.join(again.fiber);
        const words = ["before", "middle", "after", "end", "left: running", "left: passed"];
        words.push("right: running", "right: passed", "sink: running");
        const shown = (log: readonly string[]) =>
          log.flatMap((line) => words.filter((word) => line.includes(word)));
        const { rows } = yield* reader.all();
        const posts = (yield* history(f.ledger))
          .filter((row) => row.type === "posted")
          .map((row, i) => ({ position: row.position, text: words[i]! }));
        const saved = [...rows, ...posts]
          .toSorted((a, b) => a.position - b.position)
          .map((row) => row.text);
        const jobs = new Set(rows.map((row) => row.text));
        // Posts never wait for a lost reply. Its rows print later, still once and in their own order.
        const parts = (texts: readonly string[]) =>
          loses
            ? [texts.filter((text) => jobs.has(text)), texts.filter((text) => !jobs.has(text))]
            : [texts];
        expect(parts(shown(again.log))).toEqual(parts(saved));
        expect(shown(reread)).toEqual([]);
        expect(parts(shown(printed))).toEqual(parts(saved.slice(0, -1)));
      }).pipe(Effect.scoped),
    depth,
  );

for (const leaves of [false, true])
  it.effect.prop(
    leaves
      ? "F8 another person's job row held behind a choice is dropped by a leave"
      : "F8 another person's job row held behind a choice prints after it, once",
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* setupJobs(draw, [sinkRoute]);
        yield* f.save(f.to, [f.host]);
        const reader = yield* f.reader();
        const prompt = yield* reader.run(reader.shell.prompt("/public"));
        const view = yield* reader.run(prompt.display);
        let active = false;
        const question = {
          offer: "offer" + draw.id,
          reference: "reference" + draw.word,
          requester: "me",
          agent: "scout",
          path: "~/bin/land.fab",
          revision: "v1",
          session: "pending",
          text: "private-body",
        };
        const display = Effect.succeed({
          ...view,
          questions: {
            read: Effect.sync(() => (active ? [question] : [])),
            answer: () => Effect.die("unexpected answer"),
          },
        });
        const tab = yield* screen(reader, { prompt: () => Effect.succeed({ ...prompt, display }) });
        yield* tab.resize(100, 24);
        yield* joinRoom(tab);
        yield* tab.send(type("draft"));
        yield* tab.see("> draft");
        active = true;
        yield* tab.wake();
        yield* tab.see("<tab>");
        yield* tab.send(key("c", undefined, true), key("tab"));
        yield* tab.see("private-body");
        yield* f.publish(0, "one", "a");
        yield* tab.wake();
        yield* tab.latest;
        const row = "left: passed";
        expect(tab.log.join("")).not.toContain(row);
        if (leaves) yield* reader.leave;
        active = false;
        yield* tab.wake();
        yield* tab.see("> ");
        yield* TestClock.adjust("11 seconds");
        if (!leaves) yield* tab.see(row);
        yield* tab.latest;
        yield* tab.end;
        yield* Fiber.join(tab.fiber);
        expect(tab.log.filter((line) => line.includes(row))).toHaveLength(leaves ? 0 : 1);
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "F9 a room with more jobs than one reply opens prints them all before the posts that came later",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setupJobs(draw, [sinkRoute]);
      const more = yield* Effect.forEach(
        Array.from({ length: 8 + (draw.id % 2) }, (_, i) => "j" + i),
        f.launch,
      );
      for (const job of [f, ...more]) {
        yield* f.save(job.to, [f.host]);
        yield* job.publish(0, "say" + job.to.name, "a");
      }
      const author = yield* f.install([f.host]);
      yield* author.run(author.p.fabsh({}).exec("/public", "#after"));
      const reader = yield* f.reader();
      const tab = yield* screen(reader, reader.shell);
      yield* tab.see("after");
      const said = tab.log.filter((line) => line.includes("left: passed"));
      expect(said).toHaveLength(1 + more.length);
      expect(tab.log.at(-1)).toContain("after");
      yield* tab.end;
      yield* Fiber.join(tab.fiber);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F2 a job's question and its result keep their signs on the screen",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setupJobs(draw, [sinkRoute]);
      const reader = yield* f.reader();
      const prompt = yield* reader.run(reader.shell.prompt("/public"));
      const view = yield* reader.run(prompt.display);
      const base = { source: f.to.id, at: 0, job: { id: f.to.id, name: "t7", starter: "ada" } };
      const rows = [
        { ...base, text: "plain" },
        { ...base, text: "Proceed?", question: true },
        { ...base, text: "broke", result: "failed" },
      ] as const;
      const after = { through: Position.make(1), jobs: [] };
      const display = Effect.succeed({
        ...view,
        followJobs: () =>
          Effect.succeed({
            rows: rows.map((row, i) => ({
              ...row,
              occurrence: "row" + i,
              position: Position.make(i + 1),
            })),
            after,
            more: false,
          }),
      });
      const tab = yield* screen(reader, { prompt: () => Effect.succeed({ ...prompt, display }) });
      yield* tab.see("broke");
      yield* tab.end;
      yield* Fiber.join(tab.fiber);
      const lines = rows.map(({ text }) => tab.log.find((line) => line.includes(text))!.trim());
      // A result says its word too, for a reader without color.
      expect(lines.map((line) => line.split("t7")[1]!.trim().split(/ +/u))).toEqual([
        ["·", "plain"],
        ["?", "Proceed?"],
        ["!", "failed", "broke"],
      ]);
    }).pipe(Effect.scoped),
  depth,
);

/** A prompt whose project answers with these rows of one job. */
const told = Effect.fnUntraced(function* (
  draw: Parameters<typeof setupJobs>[0],
  job: string,
  lines: readonly Partial<JobRow>[],
) {
  const f = yield* setupJobs(draw, [sinkRoute]);
  const reader = yield* f.reader();
  const prompt = yield* reader.run(reader.shell.prompt("/public"));
  const view = yield* reader.run(prompt.display);
  const rows = lines.map((line, i) => ({
    text: "",
    ...line,
    source: f.to.id,
    at: 0,
    job: { id: f.to.id, name: job, starter: "ada" },
    occurrence: "row" + i,
    position: Position.make(i + 1),
  }));
  const after = { through: Position.make(1), jobs: [] };
  const display = Effect.succeed({
    ...view,
    followJobs: () => Effect.succeed({ rows, after, more: false }),
  });
  return yield* screen(reader, { prompt: () => Effect.succeed({ ...prompt, display }) });
});

// Plants: put the step's name after the result; say the result again before a text that starts with it; take the result off a longer
// word that begins like it; leave a space after a result with no text.
it.effect.prop(
  "W12 a job's line says whose step it is, then its result once, then the rest",
  { ...inputs, result: Schema.Literals(["running", "passed", "failed", "canceled"]) },
  (draw) =>
    Effect.gen(function* () {
      const { result } = draw;
      const step = "ci";
      const lines = [
        [{ step, result, text: result + " tests" }, "ci: " + result + " tests"],
        [{ step, result, text: "tests" }, "ci: " + result + " tests"],
        [{ step, result, text: "" }, "ci: " + result],
        [{ step, result, text: " " }, "ci: " + result],
        [{ result, text: result + " to land" }, result + " to land"],
        [{ result, text: result + ". Nobody knows why." }, result + ". Nobody knows why."],
        [{ result, text: result + "through ok" }, result + " " + result + "through ok"],
        [{ text: "ci: told" }, "ci: told"],
        [{ text: "ci: Proceed?", question: true }, "ci: Proceed?"],
      ] as const;
      const tab = yield* told(
        draw,
        "t7",
        lines.map(([row]) => row),
      );
      yield* tab.see("Proceed?");
      yield* tab.end;
      yield* Fiber.join(tab.fiber);
      const shown = tab.log.flatMap((line) => /t7 +[·+!?] {2}(.*)$/u.exec(line)?.[1] ?? []);
      expect(shown).toEqual(lines.map(([, line]) => line));
    }).pipe(Effect.scoped),
  depth,
);

// Plants: draw every row with the id of a typed line as one; draw a typed line that names another person; read a typed line for the names that it
// starts; print it as it came.
it.effect.prop(
  "T9 only the reader's own typed line is drawn as one, and its words start, offer and answer nothing, whatever they read as",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setupJobs(draw, [sinkRoute]);
      const reader = yield* f.reader();
      const prompt = yield* reader.run(reader.shell.prompt("/public"));
      const view = yield* reader.run(prompt.display);
      const [me] = reader.pin.readers;
      const root = f.root;
      const base = {
        source: root,
        occurrence: "typed:",
        at: 0,
        job: { id: root, name: "from me", starter: me.id },
      };
      const texts = ["send as zz9", "yes", "#post", "stop @t7", "@t7 a\u001b[2J\u202eb"];
      const own = texts.map((text) => ({ ...base, text }));
      const others: readonly (Partial<JobRow> & { readonly text: string })[] = [
        { ...base, occurrence: "typed", text: "no key" },
        { ...base, source: f.to.id, text: "a job" },
        { ...base, job: { ...base.job, starter: me.id + "x" }, text: "somebody else" },
        { ...base, question: true, text: "a question" },
        { ...base, result: "passed", text: "a result" },
      ];
      const rows = [...own, ...others].map((row, i) => ({
        ...base,
        ...row,
        occurrence: row.occurrence + (row.occurrence === "typed" ? "" : String(i)),
        position: Position.make(i + 1),
      }));
      const after = { through: Position.make(1), jobs: [] };
      const refresh = view.refresh!;
      const asked: string[] = [];
      const display = Effect.succeed({
        ...view,
        refresh: (names: Parameters<typeof refresh>[0]) => {
          asked.push(...names);
          return refresh(names);
        },
        followJobs: () => Effect.succeed({ rows, after, more: false }),
      });
      const before = yield* read(f.ledger, "os/sends");
      const tab = yield* screen(reader, { prompt: () => Effect.succeed({ ...prompt, display }) });
      yield* tab.see("a result");
      const drawn = tab.log.flatMap((line) => /  ([·>?+!])  (.*)$/u.exec(line) ?? []);
      const signs = drawn.flatMap((part, i) =>
        i % 3 === 0 ? [[drawn[i + 1]!, drawn[i + 2]!] as const] : [],
      );
      expect(signs.filter(([sign]) => sign === ">").map(([, text]) => text)).toEqual([
        ...texts.slice(0, -1),
        "@t7 a\\u001b[2J\\u202eb",
      ]);
      expect(signs).toHaveLength(rows.length);
      for (const line of tab.log.filter((line) => line.includes("  >  ")))
        expect(line).toContain(me.id);
      yield* tab.send(type("stop @z"));
      expect(yield* tab.latest).not.toContain("zz9");
      // The prompt asks the project about the names it saw, and this one it never saw as a name.
      expect(asked).toContain(rows[0]!.job.name);
      expect(asked).not.toContain("zz9");
      yield* tab.end;
      yield* Fiber.join(tab.fiber);
      expect(yield* read(f.ledger, "os/sends")).toEqual(before);
    }).pipe(Effect.scoped),
  depth,
);

const unsafe = {
  "\u001b[2J": "\\u001b[2J",
  "\u009b2K": "\\u009b2K",
  "\u0007": "\\u0007",
  "\r": "\\u000d",
  "\n": "\\u000a",
  "\u202e": "\\u202e",
  "\u2066": "\\u2066",
  "\u200f": "\\u200f",
  "\u2028": "\\u2028",
};
// A line can hold a name from outside, such as an account or a commit of a code host. It must not redraw the screen or turn its text around.
// Plant: print the text, the step's name or the job's name as it came.
it.effect.prop(
  "W13 a job's line shows control characters and direction marks as text, in the log and in look-back, and a line break in its words as a new line",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const marks = Object.keys(unsafe);
      for (const [i, mark] of marks.entries()) {
        const other = marks[(i + 1 + (draw.word % (marks.length - 1))) % marks.length]!;
        // Each has its own edges, so that what stands between them can be read back from the screen.
        const outside = (edge: string) => "<" + edge + mark + "x" + other + edge + ">";
        const tab = yield* told(draw, outside("J"), [
          { result: "canceled", text: "canceled by " + outside("A") },
          { step: outside("S"), result: "failed", text: outside("B") },
          { text: outside("N") },
          { text: outside("Q"), question: true },
        ]);
        yield* tab.see("Q>");
        const printed = tab.output.join("");
        tab.output.length = 0;
        yield* tab.send(key("pageup"));
        yield* tab.resize(100, 24);
        yield* tab.see("Join for updates");
        yield* tab.latest;
        const back = tab.output.join("");
        yield* tab.end;
        yield* Fiber.join(tab.fiber);
        // A name stays on one line. The words after it start a new one, set in under a bar.
        const safe = (edge: string) =>
          [mark, other]
            .map((one) =>
              one === "\n" && !"JS".includes(edge) ? one : unsafe[one as keyof typeof unsafe],
            )
            .join("x");
        for (const [screen, edges] of [
          [printed, "JASBNQ"],
          [back, "JASBNQ"],
        ] as const)
          for (const edge of edges) {
            const found = [
              ...screen
                .replaceAll(/\r\n *│ {2}/gu, "\n")
                .matchAll(new RegExp("<" + edge + "(.*?)" + edge + ">", "gsu")),
            ];
            expect(new Set(found.map((match) => match[1])), edge).toEqual(new Set([safe(edge)]));
          }
      }
    }).pipe(Effect.scoped),
  depth,
);
