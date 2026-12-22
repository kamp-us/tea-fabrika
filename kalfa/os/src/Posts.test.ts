import { expect, it } from "@effect/vitest";
import { mentions } from "@kalfa/fabsh";
import { AgentId, Change, ProjectId } from "@kalfa/identity";
import { EntryId, Revision } from "@kalfa/ledger";
import { Deferred, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

import { connect } from "./Connection.ts";
import { setup } from "./Fabsh.test-support.ts";
import { projectHost } from "./Gateway.ts";
import { SendDoor } from "./index.ts";
import { delivery } from "./node.test-support.ts";
import { memoryContent } from "./PostContent.ts";
import { history, inputs, interrupt, reject } from "./Posts.test-support.ts";
import { projectPosts } from "./Posts.ts";
import { laptop } from "./Project.test-support.ts";
import { network, place, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import { fingerprint } from "./RoutingLedger.ts";
import { id, lab, read, wrap } from "./Send.test-support.ts";
import { keyOf } from "./Send.ts";
import { depth } from "./Tree.test-support.ts";

it.effect.prop(
  "P2 offline and failed saves send nothing, a fresh Enter posts again",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, A, a, left, open, make } = yield* network(draw);
      const link = yield* open(a);
      const line = "#" + draw.text;
      for (const cut of ["openRoom", "preparePost", "post"] as const) {
        const offline = cut !== "post";
        const calls = offline ? A : make(reject(a.ledger, "os/post-attempts"), left, []);
        const broken = interrupt(link, cut, false);
        const shell = f.p.fabsh({ remote: calls.remote(broken.link) });
        const prompt = yield* f.run(shell.prompt("/public"));
        for (const reply of [yield* prompt.line(line), yield* f.run(shell.exec("/public", line))])
          expect(reply).toMatchObject({
            _tag: "refused",
            fault: offline
              ? { code: "offline", explanation: "Offline · nothing sent" }
              : { code: "unavailable" },
          });
        expect(broken.sent.some((op) => op._tag === "post")).toBe(false);
      }
      yield* A.sync(link);
      expect(yield* read(a.ledger, "os/post-attempts")).toEqual([]);
      const observed = interrupt(link, "receive", false);
      const remote = A.remote(observed.link);
      const shell = f.p.fabsh({ remote });
      const p = yield* f.run(shell.prompt("/public"));
      const first = yield* p.line(line, f.local);
      expect(first).toMatchObject({ _tag: "accepted" });
      expect(yield* p.line(line, f.local)).toEqual(first);
      expect(yield* f.run(shell.exec("/public", line))).toMatchObject({ _tag: "accepted" });
      const rows = yield* remote.posts.read("public");
      expect(rows.map((r) => r.words)).toEqual([draw.text, draw.text]);
      expect(rows[0]?.send).not.toEqual(rows[1]?.send);
      expect(observed.sent.filter((op) => op._tag === "post")).toHaveLength(2);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P3 only verified chains reserve numbers, write denial stays private and final",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, host, left, right, first } = yield* network(draw);
      const agent = yield* f.summon;
      yield* f.add("public", f.room, f.path.slice(8), "own");
      yield* f.setup(f.room);
      yield* f.grant(f.room, "reader");
      const installed = yield* f.install([f.host, f.guest]);
      const shell = installed.p.fabsh({});
      for (const senders of [[], [f.host], [f.guest, f.host]]) {
        const check = (yield* f.bind(senders)).sendDoor;
        expect(
          yield* shell.exec(f.path, "#" + draw.text).pipe(Effect.provideService(SendDoor, check)),
        ).toMatchObject({ _tag: "refused" });
      }
      const opened = yield* host.exchange(left, { _tag: "openRoom", path: "/public" });
      if (opened._tag !== "openedRoom") return expect.fail("open");
      const send = { issuer: left.issuer, local: f.local };
      const prepare = {
        _tag: "preparePost",
        read: opened.read,
        send,
        names: [],
        content: fingerprint([send, draw.text]),
      } as const;
      for (const invalid of [
        { issuer: id() },
        { root: id() },
        { project: ProjectId.make("other") },
        { sender: right.sender },
      ])
        expect(yield* host.exchange({ ...left, ...invalid }, prepare)).toMatchObject({
          _tag: "failed",
        });
      for (const invalid of [
        { send: { ...send, issuer: right.issuer } },
        { agent: { ...agent, id: AgentId.make("other") } },
        { agent: { ...agent, actsFor: f.owner } },
      ])
        expect(yield* host.exchange(left, { ...prepare, ...invalid })).toMatchObject({
          _tag: "failed",
        });
      expect(yield* read(f.ledger, "os/post-prepared")).toHaveLength(0);
      const valid = yield* host.exchange(left, prepare);
      if (valid._tag !== "preparedPost") return expect.fail("prepare");
      expect(valid.request.origin).toEqual(first);
      yield* f.submit(Change.Revoked.make({ project: f.project, key: left.sender.key }), f.other);
      expect(
        yield* host.exchange(left, { _tag: "post", request: valid.request, words: draw.text }),
      ).toMatchObject({ _tag: "failed" });
      expect(yield* read(f.ledger, "os/post-decisions")).toHaveLength(0);
      const p = yield* installed.run(shell.prompt(f.path));
      const line = "#" + draw.text;
      expect(yield* p.line(line, f.local)).toMatchObject({
        _tag: "refused",
        fault: { code: "denied" },
      });
      yield* f.grant(f.room, "writer");
      expect(yield* p.line(line, f.local)).toMatchObject({
        _tag: "refused",
        fault: { code: "denied" },
      });
      expect(yield* read(f.ledger, "os/rooms/" + f.room)).toEqual([]);
      expect(yield* read(f.ledger, "os/post-decisions")).toHaveLength(1);
      expect(yield* p.line(line)).toMatchObject({ _tag: "accepted" });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P4 write alone keeps exact intents through path and process reuse without starting a flow",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      yield* f.add("public", f.room, f.path.slice(8), "own");
      yield* f.setup(f.room);
      for (const relation of ["reader", "writer"]) yield* f.grant(f.room, relation);
      let actor = yield* f.register("alias" + draw.word, f.binding.registration, f.room);
      const original = actor.to;
      const name = "Scout_" + draw.word + "-q";
      const prose = [
        'Ask "@' + name + '" to read.',
        'Say "hi", then ask "@' + name + '" to read.',
        "Ask '@" + name + "' to read!",
        "Ask (@" + name + "), please.",
        "Ask [@" + name + "]?",
        "Ask *@" + name + "*.",
      ];
      for (const phrase of prose) expect(mentions(phrase)).toEqual([name]);
      const addresses = [
        '"room @' + draw.word + '"@example.net',
        '"Ada ' + draw.id + ' Lovelace"@example.org',
        ...Array.from(
          "!#$%&'*+/=?^_`{|}~-",
          (mark) => "alerts" + draw.word + mark + "@example.net",
        ),
      ];
      const line =
        "# @" +
        name +
        ", (@missing) somebody@host.org " +
        prose.join(" ") +
        " " +
        addresses.join(", ") +
        " @" +
        name +
        "!" +
        draw.text;
      const p = yield* f.prompt(f.path, {
        local: (_, alias) => (alias === name ? { ...f.binding, to: actor.to } : undefined),
      });
      yield* f.change({ _tag: "renamed", parent: "public", room: f.room, name: "renamed" });
      yield* f.add("public", "replacement", f.path.slice(8));
      const before = yield* history(f.ledger);
      const answer = yield* p.line(line, f.local);
      expect(answer).toMatchObject({ _tag: "accepted", stream: "os/rooms/" + f.room });
      expect(
        (yield* history(f.ledger)).filter((r) => /^(inbox|processes)\//u.test(r.stream)),
      ).toEqual(before.filter((r) => /^(inbox|processes)\//u.test(r.stream)));
      yield* actor.end;
      actor = yield* f.register(original.name, f.binding.registration, f.room);
      expect(yield* p.line(line, f.local)).toEqual(answer);
      const [entry] = yield* read(f.ledger, "os/post-decisions");
      const found = { name, target: { _tag: "found", to: original } };
      expect(entry?.body).toMatchObject({
        request: {
          room: f.room,
          mentions: [
            found,
            { name: "missing", target: { _tag: "missing" } },
            ...prose.map(() => found),
            found,
          ],
        },
      });
      expect(JSON.stringify(entry?.body)).not.toContain("addressee");
      expect(f.routeCalls).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P5 every changed field or body conflicts before a duplicate can return",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, A, a, open, host, left, right } = yield* network(draw);
      const recorder = interrupt(yield* open(a), "receive", false);
      const remote = A.remote(recorder.link);
      const words = draw.text + " @x @y";
      const p = yield* f.run(f.p.fabsh({ remote }).prompt("/public"));
      expect(yield* p.line("#" + words)).toMatchObject({ _tag: "accepted" });
      const op = recorder.sent.find((o) => o._tag === "post")!;
      const { request } = op;
      yield* f.add("public", f.room, f.path.slice(8), "own");
      yield* f.setup(f.room);
      for (const relation of ["reader", "writer"]) yield* f.grant(f.room, relation);
      const second = yield* remote.posts.open(f.path);
      expect(
        yield* Effect.result(remote.posts.submit(second, request.send.local, words)),
      ).toMatchObject({
        _tag: "Failure",
        failure: { reason: "conflict" },
      });
      expect(yield* remote.posts.read(f.room)).toEqual([]);
      expect(recorder.sent.some((op) => op._tag === "settle")).toBe(false);
      const [x, y] = request.mentions;
      expect(new Set([x!.send, y!.send, request.send].map(keyOf)).size).toBe(3);
      const valid = yield* host.exchange(left, op);
      expect(valid).toMatchObject({ _tag: "postResult", decision: { _tag: "posted" } });
      for (const patch of [
        { content: fingerprint([request.send, words + " "]) },
        { room: "bin" },
        { owner: id() },
        { project: ProjectId.make("other") },
        { origin: { ...request.origin, root: id() } },
        { senders: [right.sender] },
        { operation: "other" },
        { version: 2 },
        { extra: 1 },
        { mentions: [y, x] },
        { mentions: [{ ...x, target: { _tag: "found", to: (yield* f.start()).to } }, y] },
        { mentions: [{ ...x, target: { _tag: "unavailable" } }, y] },
        { mentions: [{ ...x, send: y!.send }, y] },
        { send: { issuer: id(), local: f.local } },
        { send: { issuer: left.issuer, local: delivery("other") } },
      ]) {
        const changed = { ...op, request: { ...request, ...patch } };
        // @ts-expect-error malformed arrivals can come from an old or faulty client
        expect(yield* host.exchange(left, changed)).toMatchObject({ _tag: "failed" });
      }
      for (const invalid of [
        { ...op, words: words + " " },
        { ...op, extra: true },
        { ...op, _tag: "settle" as const },
      ])
        expect(yield* host.exchange(left, invalid)).toMatchObject({ _tag: "failed" });
      expect(yield* host.exchange(left, op)).toEqual(valid);
      expect(yield* read(f.ledger, "os/post-decisions")).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P6 only the issuer settles, either arrival wins through restart and reply loss",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, A, open, host, left } = yield* network(draw);
      const link = yield* open(a);
      const replacement = yield* laptop(f.member);
      const next = yield* host.register(
        yield* replacement.home.prepare(f.project, f.member, f.other),
      );
      const restored = routing({
        ledger: a.ledger,
        computer: { project: f.project, place },
        root: left.issuer,
        binding: left,
        programs: [],
        senders: [left.sender],
        outgoingOnly: true,
      });
      for (const posted of [true, false]) {
        const lost = interrupt(link, "post", posted);
        const remote = A.remote(lost.link);
        const answer = yield* Effect.scoped(
          f.run(f.p.fabsh({ remote }).exec("/public", "#" + draw.text)),
        );
        expect(answer).toEqual({ _tag: "pending" });
        const original = lost.sent.find((c) => c._tag === "post")!;
        const { request } = original;
        const lookup = { _tag: "lookupPost", room: "public", send: request.send } as const;
        expect(yield* host.exchange(next, lookup)).toMatchObject(
          posted ? { decision: { _tag: "posted" } } : { _tag: "pending" },
        );
        expect(yield* host.exchange(next, { _tag: "settle", request })).toMatchObject({
          _tag: "failed",
        });
        const rows = yield* remote.posts.read("public");
        expect(rows.filter((r) => r.send.local === request.send.local)).toMatchObject([
          { _tag: posted ? "posted" : "pending" },
        ]);
        const broken = interrupt(link, "settle", true);
        expect((yield* Effect.flip(restored.sync(broken.link))).reason).toBe("temporary");
        const retry = interrupt(link, "post", false);
        yield* restored.sync(retry.link);
        expect(retry.sent).toEqual([{ _tag: "settle", request }]);
        const final = yield* host.exchange(next, lookup);
        expect(final).toMatchObject({ decision: { _tag: posted ? "posted" : "notPosted" } });
        expect(yield* host.exchange(left, original)).toEqual(final);
        expect(yield* host.exchange(left, { _tag: "settle", request })).toEqual(final);
      }
      expect(yield* read(f.ledger, "os/rooms/public")).toHaveLength(1);
      expect(yield* read(f.ledger, "os/post-decisions")).toHaveLength(2);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P7 echoes merge by send, private results require current access and replies match",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, A, B, b, open, host, right } = yield* network(draw);
      yield* f.add("public", f.room, f.path.slice(8), "own");
      yield* f.setup(f.room);
      yield* f.grant(f.room, "reader");
      yield* f.grant(f.room, "writer");
      const reader = B.remote(yield* open(b)).posts;
      const link = yield* open(a);
      const lost = interrupt(link, "post", false);
      const remote = A.remote(lost.link);
      const p = yield* f.run(f.p.fabsh({ remote }).prompt(f.path));
      const line = "#" + draw.text;
      expect(yield* p.line(line, f.local)).toEqual({ _tag: "pending" });
      const request = lost.sent.find((op) => op._tag === "post")!.request;
      expect(yield* reader.read(f.room)).toEqual([]);
      expect(
        yield* host.exchange(right, { _tag: "lookupPost", send: request.send, room: f.room }),
      ).toMatchObject({ _tag: "failed" });
      yield* A.sync(link);
      const active = A.remote(link);
      const prompt = yield* f.run(f.p.fabsh({ remote: active }).prompt(f.path));
      const first = yield* prompt.line(line, f.local);
      expect(first).toMatchObject({ _tag: "accepted" });
      expect(yield* prompt.line(line)).toMatchObject({ _tag: "accepted" });
      expect((yield* active.posts.read(f.room)).map((r) => r._tag).sort()).toEqual([
        "notPosted",
        "posted",
        "posted",
      ]);
      expect((yield* reader.read(f.room)).map((r) => r._tag)).toEqual(["posted", "posted"]);
      for (const rewrite of [
        (s: string) => s.replace('"ref":"', '"ref":"other'),
        (s: string) => s.replace('"lookupPost"', '"removePost"'),
      ]) {
        const bad = yield* open(a, rewrite);
        expect(
          (yield* Effect.flip(
            bad.exchange({ _tag: "lookupPost", send: request.send, room: f.room }),
          )).reason,
        ).toBe("trust");
      }
      yield* f.grant(f.room, "reader", f.them, "Delete");
      yield* Effect.flip(active.posts.read(f.room));
      yield* Effect.flip(active.posts.lookup(f.room, request.send));
      expect(yield* prompt.line(line, f.local)).toMatchObject({ _tag: "refused" });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P8 removal erases the only words and a late copy cannot restore them",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, b, A, B, left, right } = yield* network(draw);
      const content = memoryContent();
      const host = yield* projectHost(
        f.ledger,
        { project: f.project, place: f.computer },
        f.root,
        [],
        undefined,
        content,
      );
      const echoes: string[] = [];
      const open = Effect.fnUntraced(function* (which: typeof a) {
        const saved = yield* which.home.saved;
        return yield* connect(
          yield* wire(host, (s) => {
            echoes.push(s);
            return s;
          }),
          saved,
          yield* which.home.signer(saved),
        );
      });
      const recording = interrupt(yield* open(a), "receive", false);
      const remote = A.remote(recording.link);
      const prompt = yield* f.run(f.p.fabsh({ remote }).prompt("/public"));
      const line = "#" + draw.text + " @unknown";
      const result = yield* prompt.line(line, f.local);
      expect(result).toMatchObject({ _tag: "accepted" });
      const op = recording.sent.find((op) => op._tag === "post")!;
      const { send, content: key } = op.request;
      expect(content.get(key)).toBe(op.words);
      expect(echoes.join("")).not.toContain("unique-sentinel");
      yield* Effect.flip(B.remote(yield* open(b)).posts.remove("public", send));
      yield* Effect.flip(remote.posts.remove("bin", send));
      expect((yield* remote.posts.read("public"))[0]?.words).toBe(op.words);
      const unconfigured = yield* projectHost(
        f.ledger,
        { project: f.project, place: f.computer },
        f.root,
        [],
        undefined,
        content,
      );
      expect(
        yield* unconfigured.exchange(right, { _tag: "removePost", room: "public", send }),
      ).toMatchObject({ _tag: "failed" });
      yield* remote.posts.remove("public", send);
      yield* remote.posts.remove("public", send);
      expect(yield* prompt.line(line, f.local)).toEqual(result);
      expect(yield* host.exchange(left, op)).toMatchObject({ decision: { _tag: "posted" } });
      expect(content.get(key)).toBeUndefined();
      const [removed] = yield* remote.posts.read("public");
      expect(removed?.words).toBeUndefined();
      expect(removed?.removed).toBeGreaterThan(0);
      for (const ledger of [a.ledger, f.ledger])
        expect(JSON.stringify(yield* history(ledger))).not.toContain("unique-sentinel");
      expect(yield* read(f.ledger, "os/rooms/public")).toHaveLength(2);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P9 invalid evidence fails closed and every append or content failure rolls back",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, left } = yield* network(draw);
      const store = memoryContent();
      const project = { project: f.project, place: f.computer };
      const build = (ledger = f.ledger, content = store) =>
        projectHost(ledger, project, f.root, [], undefined, content);
      const host = yield* build();
      const send = { issuer: left.issuer, local: f.local };
      const room = "public";
      const opened = yield* host.exchange(left, { _tag: "openRoom", path: "/public" });
      if (opened._tag !== "openedRoom") return expect.fail("open");
      const content = fingerprint([send, draw.text]);
      const ready = yield* host.exchange(left, {
        _tag: "preparePost",
        read: opened.read,
        send,
        content,
        names: [],
      });
      if (ready._tag !== "preparedPost") return expect.fail("prepare");
      const post = { _tag: "post", request: ready.request, words: draw.text } as const;
      const unavailable = { _tag: "failed", reason: "unavailable" };
      const crash = () => {
        throw new Error("storage");
      };
      const stream = "os/rooms/public";
      const decisions = "os/post-decisions";
      for (const name of [
        stream,
        decisions,
        "os/post-prepared",
        "os/post-attempts",
        "os/post-answers",
      ])
        yield* Effect.flip(f.client.append(name, EntryId.make("bad"), { type: "bad", body: {} }));
      for (const server of [
        yield* build(reject(f.ledger, stream)),
        yield* build(reject(f.ledger, decisions)),
        yield* build(f.ledger, { ...store, put: crash }),
      ]) {
        expect(yield* server.exchange(left, post)).toEqual(unavailable);
        expect(store.get(content)).toBeUndefined();
        expect(yield* read(f.ledger, stream)).toEqual([]);
        expect(yield* read(f.ledger, decisions)).toEqual([]);
      }
      expect(yield* host.exchange(left, post)).toMatchObject({ decision: { _tag: "posted" } });
      for (const server of [
        yield* build(reject(f.ledger, stream)),
        yield* build(f.ledger, { ...store, remove: crash }),
      ]) {
        expect(yield* server.exchange(left, { _tag: "removePost", room, send })).toEqual(
          unavailable,
        );
        expect(store.get(content)).toBe(draw.text);
        expect(yield* read(f.ledger, stream)).toHaveLength(1);
      }
      for (const name of [stream, decisions, "os/post-prepared"]) {
        for (const patch of [
          { metadata: {} },
          { body: {} },
          { revision: 2 },
          { id: EntryId.make("bad") },
        ]) {
          const broken = wrap(f.ledger, (tx) => ({
            ...tx,
            read: (s, r, o) => {
              const page = tx.read(s, r, o);
              return s === name
                ? {
                    ...page,
                    entries: page.entries.map((row) => ({
                      ...row,
                      ...patch,
                      revision:
                        patch.revision === undefined ? row.revision : Revision.make(patch.revision),
                    })),
                  }
                : page;
            },
          }));
          expect(yield* (yield* build(broken)).exchange(left, post)).toEqual(unavailable);
        }
      }
      for (const get of [() => undefined, () => "altered"]) {
        const server = yield* build(f.ledger, { ...store, get });
        expect(yield* server.exchange(left, post)).toEqual(unavailable);
        expect(yield* server.exchange(left, { _tag: "readPosts", room })).toEqual(unavailable);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P11 an offline draft needs a fresh Enter and a lost room grant cannot stall other settlements",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, A, a, open } = yield* network(draw);
      yield* f.add("public", f.room, f.path.slice(8), "own");
      yield* f.setup(f.room);
      for (const relation of ["reader", "writer"]) yield* f.grant(f.room, relation);
      const link = yield* open(a);
      const offline = interrupt(link, "openRoom", false);
      const unknown = interrupt(link, "post", false);
      let current = offline.link;
      const remote = A.remote({ ...link, exchange: (op) => current.exchange(op) });
      const shell = f.p.fabsh({ remote });
      const line = "#" + draw.text;
      const prompt = yield* f.run(shell.prompt("/public"));
      expect(yield* prompt.line(line)).toMatchObject({
        _tag: "refused",
        fault: { code: "offline" },
      });
      current = unknown.link;
      yield* A.sync(link);
      expect(yield* remote.posts.read("public")).toEqual([]);
      expect(yield* f.run(shell.exec(f.path, line))).toEqual({ _tag: "pending" });
      expect(yield* prompt.line(line)).toEqual({ _tag: "pending" });
      yield* f.grant(f.room, "reader", f.them, "Delete");
      yield* A.sync(link);
      expect(yield* remote.posts.read("public")).toMatchObject([{ _tag: "notPosted" }]);
      yield* Effect.flip(remote.posts.read(f.room));
      yield* f.grant(f.room, "reader");
      yield* A.sync(link);
      expect(yield* remote.posts.read(f.room)).toMatchObject([{ _tag: "notPosted" }]);
      expect(unknown.sent.filter((c) => c._tag === "post")).toHaveLength(2);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P12 only this room's owner or the author who can still read can remove by id",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, A, a, B, b, open } = yield* network(draw);
      const author = A.remote(yield* open(a)).posts;
      const owner = B.remote(yield* open(b)).posts;
      const write = Effect.fnUntraced(function* (room: string, local: string) {
        const path = "/public/" + room;
        const target = yield* author.open(path);
        const send = { issuer: (yield* a.home.saved).issuer, local: delivery(local) };
        expect(yield* author.submit(target, send.local, draw.text)).toMatchObject({
          _tag: "posted",
        });
        return send;
      });
      const first = f.room;
      yield* f.add("public", first, first, "own");
      yield* f.setup(first);
      for (const relation of ["reader", "writer"]) yield* f.grant(first, relation);
      const one = yield* write(first, "one");
      const two = yield* write(first, "two");
      yield* f.grant(first, "writer", f.them, "Delete");
      yield* author.remove(first, one);
      yield* f.grant(first, "reader", f.them, "Delete");
      yield* Effect.flip(author.remove(first, two));
      expect((yield* owner.read(first)).map((row) => row.words)).toEqual([undefined, draw.text]);
      yield* owner.remove(first, two);
      const hidden = "hidden" + draw.word;
      yield* f.add("public", hidden, hidden, "own");
      for (const relation of ["reader", "writer"]) yield* f.grant(hidden, relation);
      const three = yield* write(hidden, "three");
      // The installer owns the project and a different room. Neither grants removal.
      yield* Effect.flip(owner.remove(hidden, three));
      yield* f.seal(hidden);
      yield* Effect.flip(owner.read(hidden));
      yield* owner.remove(hidden, three);
      yield* Effect.flip(owner.read(hidden));
      expect((yield* author.read(hidden))[0]?.removed).toBeGreaterThan(0);
      const other = "other" + draw.word;
      yield* f.add("public", other, other, "own");
      for (const subject of [f.me, f.them])
        for (const relation of ["reader", "writer"]) yield* f.grant(other, relation, subject);
      yield* f.seal(other, f.them);
      const four = yield* write(other, "four");
      yield* Effect.flip(owner.remove(other, four));
      expect((yield* owner.read(other))[0]?.words).toBe(draw.text);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P13 every contributor must independently be able to remove that post",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const content = memoryContent();
      const origin = { _tag: "project", project: f.project, root: f.root } as const;
      const connect = Effect.fnUntraced(function* (chain: Parameters<typeof projectPosts>[3]) {
        const { run, runner } = yield* f.install(chain);
        return { run, posts: projectPosts(runner, f.computer, origin, chain, content).client };
      });
      const author = yield* connect([f.guest]);
      const agent = yield* f.summon;
      yield* f.add("public", f.room, f.room, "own");
      yield* f.setup(f.room);
      for (const relation of ["reader", "writer"]) yield* f.grant(f.room, relation);
      for (const room of ["public", f.room]) {
        const read = yield* author.run(
          author.posts.open(room === "public" ? "/public" : "/public/" + room),
        );
        const local = delivery("request-" + room);
        const send = { issuer: f.root, local };
        expect(yield* author.run(author.posts.submit(read, local, draw.text))).toMatchObject({
          _tag: "posted",
        });
        const chain = room === "public" ? ([f.guest, f.host] as const) : ([f.host, agent] as const);
        const mixed = yield* connect(chain);
        expect((yield* Effect.result(mixed.run(mixed.posts.remove(room, send))))._tag).toEqual(
          "Failure",
        );
        expect((yield* author.run(author.posts.read(room)))[0]?.words).toBe(draw.text);
        yield* author.run(author.posts.remove(room, send));
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P14 an unverified reply never turns a saved post into a refusal",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, A, a, open } = yield* network(draw);
      const corrupt = yield* open(a, (s) =>
        s.includes('"postResult"') ? s.replace('"ref":"', '"ref":"other') : s,
      );
      const remote = A.remote(corrupt);
      const prompt = yield* f.run(f.p.fabsh({ remote }).prompt("/public"));
      const line = "#" + draw.text;
      expect(yield* prompt.line(line, f.local)).toEqual({ _tag: "pending" });
      expect(yield* read(f.ledger, "os/rooms/public")).toHaveLength(1);
      expect(yield* prompt.line(line, f.local)).toEqual({ _tag: "pending" });
      expect((yield* Effect.flip(A.sync(corrupt))).reason).toBe("trust");
      expect(yield* read(a.ledger, "os/post-answers")).toEqual([]);
      const retry = interrupt(yield* open(a), "post", false);
      yield* A.sync(retry.link);
      expect(retry.sent.filter((op) => op._tag === "settle")).toHaveLength(1);
      expect(retry.sent.some((op) => op._tag === "post")).toBe(false);
      expect(yield* A.remote(retry.link).posts.read("public")).toMatchObject([
        { _tag: "posted", words: draw.text },
      ]);
    }).pipe(Effect.scoped),
  depth,
);

// The client's limit is 10 seconds. The held request is one ahead of the
// post, the post's preparation, or the post itself.
for (const held of ["readPosts", "preparePost", "post"] as const)
  it.effect.prop(
    "L2 a post around a late " + held + " is never sent again as new work",
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const { f, a, A, host } = yield* network(draw);
        const release = yield* Deferred.make<void>();
        const seen: string[] = [];
        const slow: typeof host = {
          ...host,
          exchange: (binding, op) =>
            Effect.suspend(() => {
              const first = op._tag === held && !seen.includes(held);
              seen.push(op._tag);
              return first ? Deferred.await(release) : Effect.void;
            }).pipe(Effect.andThen(host.exchange(binding, op))),
        };
        const p = yield* a.home.saved;
        const link = yield* connect(yield* wire(slow), p, yield* a.home.signer(p));
        const { posts } = A.remote(link);
        const room = yield* posts.open("/public");
        const words = " late" + draw.id;
        const during = <X, E>(work: Effect.Effect<X, E>) =>
          Effect.gen(function* () {
            const fiber = yield* Effect.forkChild(Effect.result(work));
            yield* Effect.repeat(Effect.yieldNow, { until: () => seen.includes(held) });
            yield* TestClock.adjust("10 seconds");
            return yield* Fiber.join(fiber);
          });
        const temporary = { failure: { connection: { reason: "temporary" } } };
        const send = posts.submit(room, f.local, words);
        if (held === "readPosts") {
          expect(yield* during(posts.read("public"))).toMatchObject(temporary);
          // The post waits behind the late reply, so nothing of it is sent.
          const fiber = yield* Effect.forkChild(Effect.result(send));
          yield* TestClock.adjust("10 seconds");
          expect(yield* Fiber.join(fiber)).toMatchObject(temporary);
          expect(seen).not.toContain("preparePost");
        } else if (held === "preparePost") expect(yield* during(send)).toMatchObject(temporary);
        else expect(yield* during(send)).toMatchObject({ success: { _tag: "pending" } });
        yield* Deferred.succeed(release, undefined);
        // The same id again. The project saw the post only when it was held itself.
        const again = yield* send;
        expect(again).toMatchObject({ _tag: "posted" });
        expect(yield* send).toEqual(again);
        yield* A.sync(link);
        expect(seen.filter((tag) => tag === "post")).toHaveLength(1);
        expect(seen.filter((tag) => tag === "settle").length).toBeGreaterThan(0);
        const rows = yield* read(f.ledger, "os/rooms/public");
        expect(rows.filter((row) => row.type === "posted")).toHaveLength(1);
      }).pipe(Effect.scoped),
    depth,
  );
