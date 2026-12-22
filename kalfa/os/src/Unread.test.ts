import { expect, it } from "@effect/vitest";
import type { Sender } from "@kalfa/identity";
import { EntryId, Revision } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Effect, Schema, Stream } from "effect";

import { connect } from "./Connection.ts";
import { projectHost } from "./Gateway.ts";
import { setup } from "./Mentions.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { history, inputs, interrupt, join } from "./Posts.test-support.ts";
import { laptop } from "./Project.test-support.ts";
import { network, place, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import { fingerprint } from "./RoutingLedger.ts";
import { wrap } from "./Send.test-support.ts";
import { keyOf } from "./Send.ts";
import { depth } from "./Tree.test-support.ts";

type Client = ReturnType<Effect.Success<ReturnType<typeof network>>["A"]["remote"]>["posts"];
type Pin = Effect.Success<ReturnType<Client["open"]>>;
const view = (client: Client, pin: Pin) => {
  expect(client.unread).toBeDefined();
  return client.unread!(pin);
};
const choose = (revision: number, through: string, ...displayed: string[]) => ({
  revision,
  through,
  displayed,
});
const post = Effect.fnUntraced(function* (client: Client, pin: Pin, id: string, text: string) {
  const reply = yield* client.submit(pin, delivery(id), text);
  if (reply._tag !== "posted") return expect.fail("post refused");
  return "post:" + reply.entry;
});
const room = Effect.fnUntraced(function* (draw: Parameters<typeof network>[0]) {
  const n = yield* network(draw);
  const link = yield* n.open(n.a);
  const client = n.A.remote(link).posts;
  const peer = n.B.remote(yield* n.open(n.b)).posts;
  const pin = yield* client.open("/public");
  const other = yield* peer.open("/public");
  const { state } = yield* client.change(join(pin, draw.id));
  const send = (id: string, text: string) => post(peer, other, id, text);
  return { ...n, client, peer, pin, link, send, revision: state.revision };
});

it.effect.prop(
  "U1 both prompts count distinct peer posts and remove only the erased occurrence",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, client, peer, pin, send, A, a, open, make, left } = yield* room(draw);
      const tabs = [view(client, pin), view(A.remote(yield* open(a)).posts, pin)];
      const same = "repeat" + draw.id;
      const id = yield* send(same, draw.text);
      expect(yield* send(same, draw.text)).toBe(id);
      yield* post(client, pin, same, draw.text);
      yield* peer.change(join(yield* peer.open("/public"), draw.word));
      yield* send("another" + draw.word, draw.text);
      const agent = yield* f.summon;
      const helper = make(a.ledger, left, [], agent).remote(yield* open(a)).posts;
      yield* post(helper, yield* helper.open("/public"), "helper", draw.text);
      if (draw.order) for (const tab of tabs) expect(yield* tab()).toMatchObject({ unread: 3 });
      yield* peer.remove(pin.room, { issuer: peer.issuer, local: delivery(same) });
      for (const tab of tabs) expect(yield* tab()).toMatchObject({ unread: 2, mentions: 0 });
      expect((yield* client.read(pin.room)).filter((row) => row.words === draw.text)).toHaveLength(
        3,
      );
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "U2 live flags use the verified addressee even after refusal and name reuse",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const target = yield* f.start("mine", "public", f.good.registration, true, {
        _tag: "personal",
        human: f.member,
        requires: [],
      });
      yield* f.start("helper", "public", f.good.registration, false, {
        _tag: "agent",
        agent: yield* f.summon,
        room: "public",
        requires: [],
      });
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
      const link = yield* connect(yield* wire(host), prepared, yield* home.signer(prepared));
      const client = routing({
        ledger,
        computer: { project: f.project, place },
        root: binding.issuer,
        binding,
        programs: [],
        senders: [binding.sender],
      }).remote(link).posts;
      const pin = yield* client.open("/public");
      yield* client.change(join(pin, draw.id));
      const tab = view(client, pin);
      expect(yield* tab()).toMatchObject({ mode: "mentions", unread: 0 });
      const peer = yield* f.session([f.host]);
      const plain = yield* peer.post("@helper @missing @mineToo" + draw.text);
      const asked = yield* peer.post((draw.order ? "@mine @mine" : "@mine") + draw.text);
      yield* target.exit;
      yield* f.start("mine");
      expect(yield* f.settle(asked.request)).toMatchObject(
        asked.request.mentions.map(() => ({ _tag: "refused" })),
      );
      const first = "post:" + keyOf(plain.request.send);
      const second = "post:" + keyOf(asked.request.send);
      expect(yield* tab()).toMatchObject({ unread: 2, mentions: 1, flags: [second], alerts: 1 });
      for (const mode of ["all", "quiet", "mentions"] as const) {
        const flags = mode === "all" ? [first, second] : mode === "quiet" ? [] : [second];
        expect(yield* tab({ mode })).toMatchObject({
          mode,
          flags,
          alerts: 0,
          unread: 2,
          mentions: 1,
        });
        expect(yield* view(client, pin)()).toMatchObject({
          mode,
          flags,
          alerts: 0,
          unread: 2,
          mentions: 1,
        });
      }
      yield* peer.post("@mine");
      expect(yield* tab()).toMatchObject({ unread: 3, mentions: 1, alerts: 0 });
      yield* asked.remove;
      expect(yield* tab()).toMatchObject({ unread: 2, mentions: 0, flags: [] });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "U4 retry checks the original range and cannot overwrite a newer mark",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { client, pin, send, A, link, revision, a } = yield* room(draw);
      const one = yield* send("first", draw.text);
      const two = yield* send("second", draw.text);
      const cut = interrupt(link, "membership", draw.order);
      let offline = false;
      const first = view(
        A.remote({ ...link, exchange: (op) => (offline ? cut.link : link).exchange(op) }).posts,
        pin,
      );
      const second = view(client, pin);
      expect(yield* first()).toMatchObject({ unread: 2 });
      for (const invalid of [
        choose(revision, two, two),
        choose(revision, two, one),
        choose(revision, one + "x", one + "x"),
        choose(revision + 1, one, one),
      ])
        expect(yield* first(invalid)).toMatchObject({ unread: 2, gap: true });
      const choice = choose(revision, two, one, two);
      const later = yield* send("later", draw.text);
      offline = true;
      const before = yield* history(a.ledger);
      yield* Effect.flip(first(choice));
      expect(yield* history(a.ledger)).toEqual(before);
      expect(yield* second()).toMatchObject({ unread: 3 });
      offline = false;
      expect(yield* first(choice)).toMatchObject({ unread: 1 });
      expect(yield* second()).toMatchObject({ unread: 1 });
      yield* second(choose(revision, later, later));
      expect(yield* first(choice)).toMatchObject({ unread: 0 });
      expect(yield* view(client, pin)()).toMatchObject({ unread: 0 });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "U5 one sufficient grant keeps the mark but restoration and rejoin start fresh",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, A, a, B, b, open } = yield* network(draw);
      yield* f.add("public", f.room, f.path.slice(8), "own");
      yield* f.setup(f.room);
      yield* f.add(f.room, "child", "child");
      const role = "role:" + f.room + "/team";
      const grant = (
        relation: string,
        subject: string,
        type: Permissions.Change["type"] = "Write",
      ) => f.send(Permissions.STREAM, { type, body: { object: role, relation, subject } });
      yield* grant("owner", f.me, "First");
      yield* f.grant(f.room, "readRole", role);
      yield* grant("member", f.them);
      yield* f.grant(f.room, "reader");
      const client = A.remote(yield* open(a)).posts;
      const peer = B.remote(yield* open(b)).posts;
      const path = f.path + "/child";
      const pin = yield* client.open(path);
      const other = yield* peer.open(path);
      const send = (id: string) => post(peer, other, id, draw.text);
      const first = join(pin, draw.id);
      const { state } = yield* client.change(first);
      const tab = view(client, pin);
      const firstId = yield* send("one");
      expect(yield* tab()).toMatchObject({ unread: 1 });
      const choice = choose(state.revision, firstId, firstId);
      expect(yield* tab(choice)).toMatchObject({ unread: 0 });
      yield* client.change({ ...first, local: delivery("repeat"), expected: state.revision });
      const direct = f.grant(f.room, "reader", f.them, "Delete");
      const inherited = grant("member", f.them, "Delete");
      yield* draw.order ? direct : inherited;
      expect(yield* tab()).toMatchObject({ unread: 0 });
      yield* send("before");
      expect(yield* tab()).toMatchObject({ unread: 1 });
      yield* draw.order ? inherited : direct;
      yield* send("during");
      yield* f.grant(f.room, "reader");
      yield* send("after");
      yield* Effect.flip(tab(choice));
      const read = yield* client.open(path);
      const fresh = view(client, read);
      expect(yield* fresh()).toMatchObject({ unread: 1, alerts: 0 });
      const left = yield* client.change({
        ...first,
        read,
        local: delivery("leave"),
        _tag: "leave",
        expected: state.revision,
      });
      expect(yield* fresh()).toBeUndefined();
      yield* send("away");
      yield* client.change({
        ...first,
        read,
        local: delivery("back"),
        expected: left.state.revision,
      });
      const last = yield* send("backAgain");
      expect(yield* fresh(choose(state.revision, last, last))).toMatchObject({
        unread: 1,
        gap: true,
      });
      expect(
        (yield* Stream.runCollect(client.pages({ _tag: "history", read, after: Revision.make(0) })))
          .flatMap((page) => page.rows)
          .filter((row) => row.words === draw.text),
      ).toHaveLength(6);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "U6 recovery resumes from the covered page and two connections alert once",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { client, pin, A, a, link, open, send } = yield* room(draw);
      const starts: number[] = [];
      let cut = true;
      const broken = interrupt(link, "page", draw.order);
      const tab = view(
        A.remote({
          ...link,
          exchange: (op) => {
            if (op._tag !== "page") return link.exchange(op);
            starts.push(op.request.after);
            if (cut && starts.length === 2) return broken.link.exchange(op);
            return link.exchange(op).pipe(
              Effect.map((answer) =>
                answer._tag === "roomPage" && answer.entries.length > 1
                  ? {
                      ...answer,
                      entries: answer.entries.slice(0, 1),
                      through: Revision.make(answer.request.after + 1),
                    }
                  : answer,
              ),
            );
          },
        }).posts,
        pin,
      );
      const other = view(A.remote(yield* open(a)).posts, pin);
      yield* view(client, pin)({ mode: "all" });
      expect(yield* tab()).toMatchObject({ unread: 0 });
      starts.length = 0;
      for (const id of ["lost", "second", "final"]) yield* send(id, draw.text);
      yield* Effect.flip(tab());
      cut = false;
      const tabs = draw.order ? [tab, other] : [other, tab];
      for (const refresh of tabs) expect(yield* refresh()).toMatchObject({ unread: 3, alerts: 0 });
      expect(starts.slice(0, 4)).toEqual([1, 2, 2, 3]);
      yield* send("live", draw.text);
      const replies = yield* Effect.all(
        tabs.map((refresh) => refresh()),
        { concurrency: "unbounded" },
      );
      expect(replies.map((r) => r?.alerts).sort()).toEqual([0, 1]);
      yield* other({ mode: "quiet" });
      yield* send("suppressed", draw.text);
      expect(yield* tab()).toMatchObject({ unread: 5, alerts: 0 });
      expect(yield* other({ mode: "all" })).toMatchObject({ unread: 5, alerts: 0 });
      expect(yield* tab()).toMatchObject({ unread: 5, alerts: 0 });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "U7 the personal stamp, scope and exact post link guard a private mark",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { client, pin, A, a, link, send, revision, make, left, f } = yield* room(draw);
      const id = yield* send("only", draw.text);
      const recorded = interrupt(link, "receive", false);
      const tab = view(A.remote(recorded.link).posts, pin);
      const shared = yield* history(f.ledger);
      yield* tab({ mode: "quiet" });
      expect(yield* tab(choose(revision, id, id))).toMatchObject({ unread: 0 });
      expect(yield* history(f.ledger)).toEqual(shared);
      expect(JSON.stringify(recorded.sent)).not.toMatch(/quiet|displayed|through/u);
      const local = (yield* history(a.ledger)).filter((e) =>
        e.stream.startsWith("os/post-unread/"),
      );
      expect(local.length).toBeGreaterThan(0);
      expect(JSON.stringify(local)).not.toContain(draw.text);
      const last = local.at(-1)!;
      const body = Schema.decodeUnknownSync(Schema.JsonObject)(last.body);
      const mark = Schema.decodeUnknownSync(Schema.JsonObject)(body.mark);
      // A record filed under its own valid id must still fit this reader and room.
      const later = (yield* send("later", draw.text)).slice("post:".length);
      const filed = (changed: Schema.JsonObject, writer: Sender = left.sender) => ({
        id: EntryId.make(fingerprint([last.revision, changed, [writer]])),
        body: changed,
      });
      expect(filed(body).id).toBe(last.id);
      const scopes = [
        { ...pin, room: "other" },
        { ...pin, project: "other" },
        { ...pin, computer: "other" },
        { ...pin, readers: [{ _tag: "human", id: f.owner }] },
        { ...pin, since: pin.since + 1 },
      ];
      for (const patch of [
        ...scopes.map((read) => filed({ ...body, read })),
        filed({ ...body, mark: { ...mark, entry: "other" } }),
        filed({ ...body, mark: { ...mark, revision: revision + 2 } }),
        filed({ ...body, mark: { ...mark, revision } }),
        filed({ ...body, mark: { entry: later, revision: revision + 2 } }),
        {
          ...filed(body, f.host),
          metadata: { ...last.metadata, identity: { _tag: "stamped", senders: [f.host] } },
        },
        filed({ ...body, alerted: revision + 2 }),
        { metadata: { ...last.metadata, writer: { _tag: "client" } } },
        { metadata: { ...last.metadata, identity: { _tag: "stamped", senders: [f.host] } } },
        { body: { ...body, mode: "loud" } },
        { body: { ...body, read: { ...pin, room: "other" } } },
        { body: { ...body, read: { ...pin, project: "other" } } },
        { body: { ...body, read: { ...pin, computer: "other" } } },
        { body: { ...body, read: { ...pin, readers: [{ _tag: "human", id: f.owner }] } } },
        { body: { ...body, read: { ...pin, since: pin.since + 1 } } },
        { body: { ...body, join: "other" } },
        { body: { ...body, mark: { ...mark, entry: "other" } } },
        { body: { ...body, mark: { ...mark, revision: revision + 2 } } },
      ]) {
        const ledger = wrap(a.ledger, (tx) => ({
          ...tx,
          read: (stream, after, options) => {
            const page = tx.read(stream, after, options);
            return {
              ...page,
              entries: page.entries.map((e) =>
                e.stream === last.stream && e.id === last.id ? { ...e, ...patch } : e,
              ),
            };
          },
        }));
        const broken = make(ledger, left, []).remote(link).posts;
        expect((yield* Effect.flip(view(broken, pin)())).reason).toBe("unavailable");
      }
      expect(yield* view(client, pin)()).toMatchObject({ unread: 1, mode: "quiet" });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "U4 a range may end at the reader's own reply or at a post erased while the mark waits",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { client, peer, pin, send, revision } = yield* room(draw);
      const tab = view(client, pin);
      const one = yield* send("first", draw.text);
      const two = yield* send("second", draw.text);
      const reply = yield* post(client, pin, "reply", draw.text);
      expect(yield* tab()).toMatchObject({ unread: 2 });
      const end = draw.order ? reply : two;
      expect(yield* tab(choose(revision, end, end))).toMatchObject({ unread: 2, gap: true });
      const last = yield* send("later", draw.text);
      if (!draw.order)
        yield* peer.remove(pin.room, { issuer: peer.issuer, local: delivery("second") });
      const all = draw.order ? [one, two, reply] : [one, two];
      expect(yield* tab(choose(revision, end, ...all))).toMatchObject({ unread: 1, gap: false });
      const other = view(client, pin);
      expect(yield* other()).toMatchObject({ unread: 1 });
      expect(yield* other(choose(revision, last, last))).toMatchObject({ unread: 0, gap: false });
      // A later reply keeps nothing new unread, and moves nothing on its own.
      yield* post(client, pin, "again", draw.text);
      expect(yield* tab()).toMatchObject({ unread: 0 });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "U5 leaving in another prompt during a refresh is not a lost read",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { client, pin, send, A, link, revision } = yield* room(draw);
      let during: Effect.Effect<unknown, unknown> = Effect.void;
      const tab = view(
        A.remote({
          ...link,
          exchange: (op) =>
            op._tag !== "page"
              ? link.exchange(op)
              : draw.order
                ? Effect.andThen(Effect.orDie(during), link.exchange(op))
                : Effect.tap(link.exchange(op), () => Effect.orDie(during)),
        }).posts,
        pin,
      );
      yield* send("first", draw.text);
      expect(yield* tab()).toMatchObject({ unread: 1 });
      yield* send("second", draw.text);
      during = client.change({
        ...join(pin, draw.id),
        _tag: "leave",
        local: delivery("leave"),
        expected: Revision.make(revision),
      });
      expect((yield* Effect.flip(tab())).reason).toBe("unavailable");
      during = Effect.void;
      expect(yield* tab()).toBeUndefined();
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "U6 a live post still alerts once after a lost race or another prompt opening first",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { client, peer, pin, send, A, link } = yield* room(draw);
      yield* send("old", draw.text);
      const other = view(client, pin);
      yield* other({ mode: "all" });
      let during: Effect.Effect<unknown, unknown> = Effect.void;
      const tab = view(
        A.remote({
          ...link,
          exchange: (op) =>
            op._tag !== (draw.order ? "membership" : "page")
              ? link.exchange(op)
              : Effect.gen(function* () {
                  const answer = yield* link.exchange(op);
                  const race = during;
                  during = Effect.void;
                  yield* Effect.orDie(race);
                  return answer;
                }),
        }).posts,
        pin,
      );
      expect(yield* tab()).toMatchObject({ unread: 1, alerts: 0 });
      // The connection holds. Only the answer was overtaken, by a prompt or a removal.
      if (draw.order)
        during = send("race", draw.text).pipe(
          Effect.andThen(other()),
          Effect.tap((seen) => Effect.sync(() => expect(seen).toMatchObject({ alerts: 1 }))),
        );
      else {
        yield* send("live", draw.text);
        during = peer.remove(pin.room, { issuer: peer.issuer, local: delivery("old") });
      }
      expect((yield* Effect.flip(tab())).connection).toBeUndefined();
      if (draw.order) yield* send("live", draw.text);
      expect(yield* tab()).toMatchObject({ alerts: 1 });
      expect(yield* other()).toMatchObject({ alerts: 0 });
      yield* send("next", draw.text);
      // A prompt that opens now shows the post without an alert. The open one still has it.
      const late = view(client, pin);
      expect(yield* late()).toMatchObject({ alerts: 0 });
      expect(yield* tab()).toMatchObject({ alerts: 1 });
      for (const prompt of [other, late, tab]) expect(yield* prompt()).toMatchObject({ alerts: 0 });
      // The setting of a new prompt settles earlier posts for every prompt.
      yield* other({ mode: "quiet" });
      yield* send("hushed", draw.text);
      const setter = draw.order ? other : view(client, pin);
      expect(yield* setter({ mode: "all" })).toMatchObject({
        unread: draw.order ? 5 : 3,
        alerts: 0,
      });
      expect(yield* tab()).toMatchObject({ alerts: 0 });
    }).pipe(Effect.scoped),
  depth,
);
