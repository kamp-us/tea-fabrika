import { expect, it } from "@effect/vitest";
import { Effect, Option, Schema } from "effect";

import { connect } from "./Connection.ts";
import { projectHost } from "./Gateway.ts";
import { mentionRows } from "./MentionRows.ts";
import { setup } from "./Mentions.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { inputs } from "./Posts.test-support.ts";
import { laptop } from "./Project.test-support.ts";
import { wire } from "./Routing.test-support.ts";
import { fingerprint, PostAttempt } from "./RoutingLedger.ts";
import { read, wrap } from "./Send.test-support.ts";
import { depth } from "./Tree.test-support.ts";

const lives = ["live", "down", "ended", "ends after the post"] as const;
const targets = ["a job", "the writer's own flow"] as const;
const rights = ["none", "in later", "out later"] as const;
const mask = (value: unknown, name: string) =>
  JSON.stringify(value)
    .replaceAll(name, "NAME")
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gu, "ID")
    .replace(/[\w-]{40,}/gu, "HASH");

type World = Effect.Success<ReturnType<typeof setup>>;
const drawn = { id: 1, word: 1, order: true };
const requires = (rooms: string[]) => ({ _tag: "program", requires: rooms }) as const;
/** A flow that stands for this person, so a post that names it counts as a mention of them. */
const flowOf = (f: World, name: string) =>
  f.start(name, f.room, f.good.registration, true, {
    _tag: "personal",
    human: f.member,
    requires: [],
  });
const allow = (f: World, relations: string[], type: "Write" | "Delete" = "Write") =>
  Effect.forEach(relations, (relation) => f.grant(f.room, relation, f.them, type));

// Every case is listed, since one draw alone would miss some of them.
// Plant: look the name up and forget the writer.
for (const target of targets)
  for (const right of rights)
    it.effect.prop(
      `M10 property: a name that found ${target} in a room closed to the writer reads like a name that nobody holds (rights: ${right})`,
      inputs,
      (draw) =>
        Effect.gen(function* () {
          const own = target !== "a job";
          for (const life of lives)
            for (const removed of [false, true]) {
              const twins: string[][] = [];
              for (const held of [true, false]) {
                const f = yield* setup(draw);
                yield* f.add("public", f.room, f.room, "own");
                // Both sides make the same facts, so nothing but the name differs.
                const actor = yield* own ? flowOf(f, "shutter") : f.start("shutter", f.room);
                if (life === "down") yield* actor.down;
                if (life === "ended") yield* actor.end;
                const name = held ? "shutter" : "nobodyy";
                const may = (type: "Write" | "Delete") => allow(f, ["reader", "user"], type);
                if (right === "out later") yield* may("Write");
                const { request, remove } = yield* f.post("@" + name + " " + draw.text);
                if (held && life !== "ended")
                  expect(request.mentions[0]?.target).toMatchObject({
                    to: actor.to,
                    ...(own ? { addressee: f.member } : {}),
                  });
                const seen: string[] = [];
                /** What the author reads about the mentions: in the room, the page with its reports, the export and the screen's lines. */
                const look = Effect.gen(function* () {
                  const { view, run, client } = yield* f.session();
                  const rows = yield* view();
                  const read = yield* run(client.open("/public"));
                  const page = yield* run(
                    client.page({ _tag: "history", read, after: 0 as never }),
                  );
                  const files = yield* Effect.forEach(["text", "jsonl"] as const, (format) =>
                    run(client.exportRoom(read, { format, includeMine: true })),
                  );
                  const all = [
                    [rows, page.rows, page.reports].map((list) =>
                      list.map((row) =>
                        row._tag === "posted" ? [row.mentions, row.mentioned] : [],
                      ),
                    ),
                    rows.flatMap(mentionRows).map(({ text }) => text),
                    files.map(({ body }) => body),
                  ];
                  seen.push(mask(all, name));
                });
                if (right === "out later") yield* may("Delete");
                yield* look;
                if (life === "ends after the post") yield* actor.end;
                if (removed) {
                  yield* remove;
                  yield* look;
                }
                yield* f.settle(request);
                yield* look;
                yield* f.settle(request);
                yield* look;
                if (right === "in later" && held && life !== "ended") {
                  yield* may("Write");
                  // A post keeps what it found, so a person who is let in sees it then.
                  const row = (yield* f.view())[0];
                  expect(JSON.stringify(row), life).toContain('"_tag":"found"');
                  if (own && !removed) expect(row).toMatchObject({ mentioned: true });
                }
                twins.push(seen);
              }
              expect(twins[0], [life, removed].join(" ")).toEqual(twins[1]);
            }
        }).pipe(Effect.scoped),
      { ...depth, timeout: 60_000 },
    );

const denied = { _tag: "failed", reason: "denied" };
/** What a caller hears when it asks for a send by its id alone. */
const asked = <A, E extends { readonly reason: string }, R>(call: Effect.Effect<A, E, R>) =>
  Effect.match(call, {
    onSuccess: (answer): unknown => answer,
    onFailure: ({ reason }): unknown => ({ _tag: "failed", reason }),
  });

// Plant: answer from the send's own row, which exists for some names only.
it.effect.prop(
  "M10 property: the result of a mention is read beside its post alone, and asking for it as a send is denied whatever its name found",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      yield* f.add("public", f.room, f.room, "own");
      yield* f.start("open");
      yield* f.start("shut", f.room);
      const plain = yield* f.start("plain", "public", "json");
      const guests = [[f.guest], [yield* f.neighbor], [f.host]] as const;
      const people = yield* Effect.forEach(guests, (chain) => f.install(chain));
      // A post from before intents were saved is known by its link alone.
      const older = yield* f.install(
        [f.guest],
        wrap(f.ledger, (tx) => ({
          ...tx,
          get: (stream, key) =>
            stream === "os/post-intents" ? Option.none() : tx.get(stream, key),
        })),
      );
      for (const removed of [false, true]) {
        const { request, remove } = yield* f.post("@open @shut @nobody" + draw.text);
        expect(request.mentions.map((m) => m.target._tag)).toEqual(["found", "found", "missing"]);
        const ask = (callers: readonly (typeof older)[], step: string) =>
          Effect.forEach(callers, ({ p, run }) =>
            Effect.forEach(request.mentions, ({ name, send }) =>
              Effect.gen(function* () {
                const label = name + " " + step;
                expect(yield* asked(run(p.lookup(send))), label).toEqual(denied);
                expect(yield* asked(run(p.result(send))), label).toEqual(denied);
              }),
            ),
          );
        yield* ask(people, "waiting");
        if (removed) yield* remove;
        yield* f.settle(request);
        yield* ask([...people, older], "settled");
      }
      const send = { issuer: f.root, local: f.local };
      expect(yield* f.run(f.p.lookup(send))).toEqual({ _tag: "pending" });
      expect(yield* f.run(f.p.result(send))).toBeUndefined();
      const saved = yield* f.run(f.p.submit(plain.to, f.local, draw.text));
      expect(saved).toMatchObject({ _tag: "accepted" });
      expect(yield* f.run(f.p.lookup(send))).toEqual(saved);
      // Accepted and not yet done, so it has no outcome, and asking is no failure.
      expect(yield* f.run(f.p.result(send))).toBeUndefined();
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "M10 property: a joined laptop that asks for the result of a mention is denied whatever its name found",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      yield* f.add("public", f.room, f.room, "own");
      yield* f.start("open");
      yield* f.start("shut", f.room);
      const host = yield* projectHost(
        f.ledger,
        f.computer,
        f.root,
        f.programs,
        { rooms: f.rooms, options: f.options },
        f.content,
      );
      const { home } = yield* laptop(f.member);
      const prepared = yield* home.prepare(f.project, f.member, f.other);
      const { issuer } = yield* host.register(prepared);
      const { exchange } = yield* connect(
        yield* wire(host),
        prepared,
        yield* home.signer(prepared),
      );
      const opened = yield* exchange({ _tag: "openRoom", path: "/public" });
      if (opened._tag !== "openedRoom") return expect.fail("open");
      const names = ["open", "shut", "nobody"];
      const words = names.map((name) => "@" + name).join(" ") + draw.text;
      const send = { local: f.local, issuer };
      const ready = yield* exchange({
        _tag: "preparePost",
        read: opened.read,
        send,
        names,
        content: fingerprint([send, words]),
      });
      if (ready._tag !== "preparedPost") return expect.fail("prepare");
      expect(yield* exchange({ _tag: "post", request: ready.request, words })).toMatchObject({
        decision: { _tag: "posted" },
      });
      const [row] = yield* read(f.ledger, "os/post-decisions");
      const { request } = Schema.decodeUnknownSync(Schema.Struct({ request: PostAttempt }))(
        row?.body,
      );
      for (const step of ["waiting", "settled"]) {
        if (step === "settled") yield* f.settle(request);
        for (const { name, send } of request.mentions)
          expect(yield* exchange({ _tag: "readResult", send }), name + " " + step).toEqual(denied);
      }
      const unknown = { issuer, local: delivery(crypto.randomUUID()) };
      expect(yield* exchange({ _tag: "readResult", send: unknown })).toEqual({
        _tag: "sendResult",
      });
    }).pipe(Effect.scoped),
  depth,
);

/** The results the writer reads beside their first post. */
const results = (f: World) =>
  Effect.map(f.view(), ([row]) => (row?._tag === "posted" ? row.mentions : undefined));

it.effect(
  "M10 scenario: a writer who may use the process's room but not read it reads the send and its state alone",
  () =>
    Effect.gen(function* () {
      const f = yield* setup(drawn);
      yield* f.add("public", f.room, f.room, "own");
      yield* f.start("taker", f.room);
      yield* f.start("other", f.room, f.wrong.registration);
      yield* allow(f, ["user"]);
      const { request } = yield* f.post("@taker @other");
      const short = (states: string[]) =>
        states.map((state, i) => ({ send: request.mentions[i]!.send, state }));
      expect(yield* results(f)).toEqual(short(["waiting", "waiting"]));
      yield* f.settle(request);
      expect(yield* results(f)).toEqual(short(["received", "refused"]));
    }).pipe(Effect.scoped),
);

it.effect(
  "M10 scenario: a received mention stays received after its writer loses their access",
  () =>
    Effect.gen(function* () {
      const f = yield* setup(drawn);
      yield* f.add("public", f.room, f.room, "own");
      yield* f.start("taker", f.room);
      yield* allow(f, ["reader", "user"]);
      const { request } = yield* f.post("@taker");
      yield* f.settle(request);
      expect(yield* results(f)).toMatchObject([{ name: "taker", result: { _tag: "received" } }]);
      yield* allow(f, ["reader", "user"], "Delete");
      expect(yield* results(f)).toEqual([{ send: request.mentions[0]!.send, state: "received" }]);
    }).pipe(Effect.scoped),
);

it.effect(
  "M10 scenario: a writer who may read the process's room but not another room it requires reads the send and its state alone",
  () =>
    Effect.gen(function* () {
      const f = yield* setup(drawn);
      yield* f.add("public", f.room, f.room, "own");
      yield* f.add("public", "second", "second", "own");
      yield* f.start("taker", f.room, f.good.registration, false, requires(["second"]));
      yield* allow(f, ["reader"]);
      const { request } = yield* f.post("@taker");
      const { send } = request.mentions[0]!;
      expect(yield* results(f)).toEqual([{ send, state: "waiting" }]);
      yield* f.settle(request);
      expect(yield* results(f)).toEqual([{ send, state: "refused" }]);
    }).pipe(Effect.scoped),
);

it.effect(
  "M10 scenario: a post by someone else still says that it mentions the reader, whose flow is in a room they may not enter",
  () =>
    Effect.gen(function* () {
      const f = yield* setup(drawn);
      yield* f.add("public", f.room, f.room, "own");
      yield* flowOf(f, "mine");
      yield* (yield* f.session([f.host])).post("@mine");
      const [row] = yield* f.view();
      expect(row).toMatchObject({ mentioned: true });
      expect(row).not.toHaveProperty("mentions");
    }).pipe(Effect.scoped),
);

it.effect(
  "M10 scenario: another sender of a post reads a refused name by their own access, not by its author's",
  () =>
    Effect.gen(function* () {
      const f = yield* setup(drawn);
      yield* f.add("public", f.room, f.room, "own");
      yield* f.start("other", f.room, f.wrong.registration);
      const { request } = yield* (yield* f.session([f.host, f.guest])).post("@other");
      const { name, send, target } = request.mentions[0]!;
      expect(target).toMatchObject({ _tag: "found" });
      yield* f.settle(request);
      const missing = { _tag: "missing" };
      const refused = { _tag: "refused", reason: "NoProcess" };
      expect(yield* results(f)).toEqual([{ name, send, target: missing, result: refused }]);
      // Only their own access changes, and now they read what the author reads.
      yield* allow(f, ["reader", "user"]);
      const denied = { _tag: "refused", reason: "denied" };
      expect(yield* results(f)).toEqual([{ name, send, target, result: denied }]);
    }).pipe(Effect.scoped),
);
