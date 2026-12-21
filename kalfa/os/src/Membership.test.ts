import { expect, it } from "@effect/vitest";
import { AgentId, Change, ProjectId } from "@kalfa/identity";
import { EntryId, Position, Revision } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Effect, Stream } from "effect";

import { delivery } from "./node.test-support.ts";
import { memoryContent } from "./PostContent.ts";
import { history, inputs, interrupt, reject } from "./Posts.test-support.ts";
import { postClient, projectPosts } from "./Posts.ts";
import type { Read } from "./Read.ts";
import { network } from "./Routing.test-support.ts";
import type { RoomOutcome } from "./RoutingLedger.ts";
import { id, lab, read, wrap } from "./Send.test-support.ts";
import { depth } from "./Tree.test-support.ts";

const zero = Revision.make(0);
const away = { _tag: "away", revision: zero };
const receipts = "os/room-membership";
const stream = "os/rooms/public";
const join = (read: Read, sentAt: number) =>
  ({ _tag: "join", read, local: delivery("join-" + sentAt), expected: zero, sentAt }) as const;

it.effect.prop(
  "R4 signed-in humans and agents join only as themselves with every contributor authorized",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, A, a, B, b, make, host, left, right, open, project } = yield* network(draw);
      const agent = yield* f.summon;
      const link = yield* open(a);
      const human = A.remote(link).posts;
      const other = B.remote(yield* open(b)).posts;
      const assistant = make(a.ledger, left, [], agent).remote(link).posts;
      const pin = yield* assistant.open("/public");
      const attempt = join(pin, draw.id);
      const { local, ...details } = attempt;
      const change = { ...details, send: { issuer: left.issuer, local } };
      const op = { _tag: "changeMembership", change, agent } as const;
      for (const patch of [
        { issuer: id() },
        { root: id() },
        { project: ProjectId.make("other") },
        { sender: right.sender },
      ])
        expect(yield* host.exchange({ ...left, ...patch }, op)).toMatchObject({ _tag: "failed" });
      for (const patch of [
        { agent: { ...agent, id: AgentId.make("bad") } },
        { agent: { ...agent, actsFor: f.owner } },
        { change: { ...change, member: f.owner } },
        { change: { ...change, send: { issuer: right.issuer, local } } },
        { change: { ...change, read: yield* human.open("/public") } },
      ])
        expect(yield* host.exchange(left, { ...op, ...patch })).toMatchObject({ _tag: "failed" });
      expect(yield* read(f.ledger, receipts)).toEqual([]);
      const result = yield* assistant.change(attempt);
      expect(result).toMatchObject({
        _tag: "kept",
        state: { _tag: "joined", revision: 1, start: 1 },
      });
      for (const posts of [human, other])
        expect((yield* posts.membership(yield* posts.open("/public"))).state).toEqual(away);
      expect((yield* read(f.ledger, stream))[0]?.metadata.identity).toEqual({
        _tag: "stamped",
        senders: [agent, left.sender],
      });
      const content = memoryContent();
      const installed = Effect.fnUntraced(function* (chain: Parameters<typeof projectPosts>[3]) {
        const { run, runner } = yield* f.install(chain);
        return { run, client: projectPosts(runner, f.computer, project, chain, content).client };
      });
      const localAgent = yield* installed([agent, f.guest]);
      const localPin = yield* localAgent.run(localAgent.client.open("/public"));
      expect((yield* localAgent.run(localAgent.client.membership(localPin))).state).toEqual(
        result.state,
      );
      yield* f.add("public", f.room, f.path.slice(8), "own");

      yield* f.grant(f.room, "reader");
      const mixed = yield* installed([f.guest, f.host]);
      yield* Effect.flip(mixed.run(mixed.client.open(f.path)));
      yield* Effect.flip(assistant.open(f.path));
      yield* f.grant(f.room, "agentReader", "agent:" + encodeURIComponent(agent.id));
      const own = join(yield* assistant.open(f.path), draw.id + 1);
      yield* assistant.change(own);
      yield* f.grant(f.room, "reader", f.them, "Delete");
      yield* Effect.flip(assistant.change(own));
      yield* f.submit(Change.Revoked.make({ project: f.project, key: left.sender.key }), f.other);
      expect(yield* host.exchange(left, op)).toMatchObject({ _tag: "failed" });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R5 retries restore their own outcome while only real transitions advance the member revision",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, A, a, open, project } = yield* network(draw);
      const broken = interrupt(yield* open(a), "changeMembership", true);
      const lost = A.remote(broken.link).posts;
      const pin = yield* lost.open("/public");
      const first = join(pin, draw.word);
      yield* Effect.flip(lost.change(first));
      const reconnect = Effect.fnUntraced(function* () {
        return A.remote(yield* open(a)).posts;
      });
      const remote = yield* reconnect();
      const result = yield* remote.change(first);
      expect(result).toMatchObject({ _tag: "kept", state: { _tag: "joined", revision: 1 } });
      const neighbor = yield* f.neighbor;
      const next = yield* f.install([neighbor]);
      const content = memoryContent();
      const local = projectPosts(next.runner, f.computer, project, [neighbor], content).client;
      const own = yield* next.run(local.open("/public"));
      expect((yield* next.run(local.membership(own))).state).toEqual(result.state);
      const second = yield* remote.open("/private");
      for (const patch of [
        { sentAt: draw.word + 1 },
        { read: second },
        { expected: Revision.make(1) },
        { _tag: "leave" as const },
      ]) {
        expect((yield* Effect.flip(remote.change({ ...first, ...patch }))).reason).toBe("conflict");
      }
      expect((yield* Effect.flip(remote.submit(pin, first.local, draw.text))).reason).toBe(
        "conflict",
      );
      const repeated = { ...first, local: delivery("again"), expected: result.state.revision };
      expect(yield* remote.change(repeated)).toEqual(result);
      const late = { ...first, local: delivery("late") };
      expect(yield* remote.change(late)).toEqual({ _tag: "obsolete", state: result.state });
      const leaves = ["one", "two"].map((name) => ({
        ...repeated,
        _tag: "leave" as const,
        local: delivery(name),
        read: own,
      }));
      const race = yield* Effect.all(
        leaves.map((op) => next.run(local.change(op))),
        { concurrency: "unbounded" },
      );
      expect(race.map((r) => r._tag).sort()).toEqual(["kept", "obsolete"]);
      const left = { _tag: "away", revision: Revision.make(2) };
      expect(race.map((r) => r.state)).toEqual([left, left]);
      const reopened = yield* reconnect();
      expect(yield* reopened.change(first)).toEqual(result);
      expect(yield* reopened.change(late)).toEqual({ _tag: "obsolete", state: result.state });
      expect((yield* reopened.membership(pin)).state).toEqual(left);
      const again = yield* reopened.change({
        ...first,
        local: delivery("new"),
        expected: left.revision,
      });
      expect(again.state).toMatchObject({ _tag: "joined", revision: 3, start: 3 });
      expect(again.state).not.toMatchObject({ join: "join" in result.state && result.state.join });
      expect(
        yield* reopened.change({ ...repeated, _tag: "leave", local: delivery("old") }),
      ).toEqual({ _tag: "obsolete", state: again.state });
      expect((yield* read(f.ledger, stream)).map((r) => r.type)).toEqual([
        "joined",
        "left",
        "joined",
      ]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R6 pages cover the frozen stream including hidden changes, repeated words and removals",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const source = wrap(f.ledger, (tx) => ({
        ...tx,
        read: (name, after, options) =>
          name !== stream
            ? tx.read(name, after, options)
            : tx.read(name, after, { limit: Math.min(options?.limit ?? 2, draw.order ? 1 : 2) }),
      }));
      const { runner, run } = yield* f.install([f.guest], source);
      const origin = { _tag: "project", project: f.project, root: f.root } as const;
      const { client, exchange } = projectPosts(
        runner,
        f.computer,
        origin,
        [f.guest],
        memoryContent(),
      );
      const pin = yield* run(client.open("/public"));
      const all = { _tag: "history", read: pin, after: zero } as const;
      expect(yield* run(client.page(all))).toMatchObject({ through: 0, head: 0, rows: [] });
      const before = yield* run(client.submit(pin, f.local, draw.text));
      expect(before).toMatchObject({ _tag: "posted", revision: 1 });
      const { state } = yield* run(client.change(join(pin, draw.word)));
      if (!("join" in state)) return expect.fail("joined");
      const pull = { _tag: "updates", read: pin, after: state.start, join: state.join } as const;
      yield* run(client.submit(pin, delivery("same"), draw.text));
      yield* run(client.remove(pin.room, { issuer: f.root, local: f.local }));
      const frozen = (yield* run(client.membership(pin))).head;
      yield* run(client.submit(pin, delivery("tail"), draw.text));
      const beforeRead = yield* history(f.ledger);
      const pages = yield* run(Stream.runCollect(client.pages({ ...all, head: frozen })));
      expect(pages.map((page) => page.through)).toEqual(draw.order ? [1, 2, 3, 4] : [2, 4]);
      const rows = pages.flatMap((page) => page.rows);
      expect(rows).toMatchObject([{ revision: 1 }, { revision: 3 }, { revision: 1 }]);
      expect(rows.map((r) => r.words)).toEqual([undefined, draw.text, undefined]);
      expect(rows[0]?.removed).toBe(rows[2]?.removed);
      expect(rows[0]?.removed).toBeDefined();
      const recent = yield* run(Stream.runCollect(client.pages(pull)));
      expect(recent.flatMap((p) => p.rows).map((r) => r.send.local)).toEqual([
        "same",
        f.local,
        "tail",
      ]);
      expect(yield* history(f.ledger)).toEqual(beforeRead);
      const distort = (patch: (r: Extract<RoomOutcome, { _tag: "roomPage" }>) => RoomOutcome) =>
        postClient(runner, origin, [f.guest], (op) =>
          exchange(op).pipe(Effect.map((r) => (r._tag === "roomPage" ? patch(r) : r))),
        );
      const request = { ...pull, head: frozen };
      const wrong = Revision.make(99);
      for (const patch of [
        { through: zero },
        { through: state.start },
        { through: wrong },
        { head: wrong },
        { request: all },
        { request: { ...request, after: zero } },
        { request: { ...request, after: wrong } },
        { request: { ...request, join: EntryId.make("other") } },
        { request: { ...request, read: { ...pin, since: Position.make(0) } } },
        { request: { ...request, read: { ...pin, room: "private" } } },
        {
          request: {
            ...request,
            read: { ...pin, readers: [{ _tag: "human" as const, id: f.owner }] as const },
          },
        },
      ])
        yield* Effect.flip(
          run(distort((r) => ({ ...r, ...patch })).page({ ...pull, head: frozen })),
        );
      let previous: Extract<RoomOutcome, { _tag: "roomPage" }> | undefined;
      let repeated = false;
      const retry = distort((r) => {
        if (previous && !repeated) {
          repeated = true;
          return previous;
        }
        previous = r;
        return r;
      });
      expect(yield* run(Stream.runCollect(retry.pages({ ...all, head: frozen })))).toEqual(pages);
      expect(repeated).toBe(true);
      yield* Effect.flip(run(client.page({ ...pull, head: wrong })));
      yield* Effect.flip(run(client.page({ ...pull, join: EntryId.make("other") })));
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R7 a delayed page cannot cross Leave or an interrupted read period",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, A, a, B, b, open } = yield* network(draw);
      yield* f.add("public", f.room, f.path.slice(8), "own");
      yield* f.setup(f.room);
      yield* f.add(f.room, "child", "child");
      const role = "role:" + f.room + "/team";
      const fact = (
        relation: string,
        subject: string,
        type: Permissions.Change["type"] = "Write",
      ) => f.send(Permissions.STREAM, { type, body: { object: role, relation, subject } });
      yield* fact("owner", f.me, "First");
      yield* f.grant(f.room, "readRole", role);
      yield* fact("member", f.them);
      yield* f.grant(f.room, "reader");
      const link = yield* open(a);
      const client = A.remote(link).posts;
      const peer = B.remote(yield* open(b)).posts;
      const path = f.path + "/child";
      const pin = yield* client.open(path);
      const first = join(pin, draw.id);
      expect(yield* client.submit(pin, delivery("refused"), draw.text)).toMatchObject({
        _tag: "refused",
      });
      const { state } = yield* client.change(first);
      if (!("join" in state)) return expect.fail("joined");
      yield* peer.submit(yield* peer.open(path), f.local, draw.text);
      const pull = { _tag: "updates", read: pin, join: state.join, after: state.start } as const;
      yield* f.grant(f.room, "reader", f.them, "Delete");
      expect(
        (yield* client.page(pull)).rows.filter((r) => r._tag === "posted").map((r) => r.words),
      ).toEqual([draw.text]);
      const leave = {
        ...first,
        _tag: "leave" as const,
        expected: state.revision,
        local: delivery("left"),
      };
      const delay = (action: Effect.Effect<unknown, unknown>) =>
        A.remote({
          ...link,
          exchange: (op) =>
            link
              .exchange(op)
              .pipe(
                Effect.tap((result) =>
                  result._tag === "roomPage" ? Effect.orDie(action) : Effect.void,
                ),
              ),
        }).posts;
      yield* Effect.flip(delay(client.change(leave)).page(pull));
      const left = (yield* client.membership(pin)).state;
      expect(left._tag).toBe("away");
      const own = yield* Stream.runCollect(
        client.pages({ _tag: "personal", read: pin, after: zero }),
      );
      expect(own.flatMap((page) => page.rows).map((row) => row._tag)).toEqual(["refused"]);
      const next = yield* client.change({
        ...first,
        expected: left.revision,
        local: delivery("new"),
      });
      if (!("join" in next.state)) return expect.fail("joined");
      yield* Effect.flip(client.page(pull));
      const broken = delay(
        Effect.gen(function* () {
          yield* fact("member", f.them, "Delete");
          yield* fact("member", f.them);
        }),
      );
      yield* Effect.flip(broken.page({ ...pull, join: next.state.join, after: next.state.start }));
      yield* Effect.flip(client.change(first));
      yield* Effect.flip(client.membership(pin));
      const fresh = yield* client.open(path);
      expect(fresh.since).toBeGreaterThan(pin.since);
      expect((yield* client.membership(fresh)).state).toEqual(next.state);
      expect(
        (yield* client.page({ _tag: "history", read: fresh, after: zero })).rows
          .filter((r) => r._tag === "posted")
          .map((r) => r.words),
      ).toEqual([draw.text]);
      expect((yield* client.membership(yield* client.open("/public"))).state).toEqual(away);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R8 both writes are atomic and every mixed room entry and receipt must agree",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const scope = { _tag: "project", project: f.project, root: f.root } as const;
      const store = memoryContent();
      const server = (ledger = f.runner) =>
        projectPosts(ledger, f.computer, scope, [f.guest], store).client;
      const client = server();
      const pin = yield* f.run(client.open("/public"));
      const request = join(pin, draw.id);
      yield* Effect.flip(
        f.client.append(receipts, EntryId.make("bad"), { type: "membership", body: {} }),
      );
      for (const name of [stream, receipts]) {
        yield* Effect.flip(f.run(server(reject(f.runner, name)).change(request)));
        for (const target of [stream, receipts]) expect(yield* read(f.ledger, target)).toEqual([]);
      }
      const kept = yield* f.run(client.change(request));
      yield* f.run(client.submit(pin, f.local, draw.text));
      yield* f.run(client.remove(pin.room, { issuer: f.root, local: f.local }));
      expect(yield* f.run(server().change(request))).toEqual(kept);
      expect(yield* f.run(server().read(pin.room))).toMatchObject([{ revision: 2 }]);
      for (const name of [stream, receipts]) {
        const [row] = yield* read(f.ledger, name);
        for (const patch of [
          { id: EntryId.make("other") },
          { type: "unknown" },
          { body: {} },
          { position: Position.make(1) },
          { revision: Revision.make(9) },
          { metadata: { ...row!.metadata, writer: { _tag: "client" } } },
          { metadata: { ...row!.metadata, identity: { _tag: "stamped", senders: [f.host] } } },
        ]) {
          const broken = wrap(f.runner, (tx) => ({
            ...tx,
            read: (s, after, options) => {
              const page = tx.read(s, after, options);
              return s !== name
                ? page
                : {
                    ...page,
                    entries: page.entries.map((r) => (r.revision === 1 ? { ...r, ...patch } : r)),
                  };
            },
          }));
          expect((yield* Effect.flip(f.run(server(broken).read(pin.room)))).reason).toBe(
            "unavailable",
          );
          expect((yield* Effect.flip(f.run(server(broken).change(request)))).reason).toBe(
            "unavailable",
          );
        }
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R7 a removal while a page is in flight erases its words before display",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const scope = { _tag: "project", project: f.project, root: f.root } as const;
      const { client, exchange } = projectPosts(
        f.runner,
        f.computer,
        scope,
        [f.guest],
        memoryContent(),
      );
      const pin = yield* f.run(client.open("/public"));
      const { state } = yield* f.run(client.change(join(pin, draw.id)));
      if (!("join" in state)) return expect.fail("joined");
      for (const pull of [
        { _tag: "history" as const },
        { _tag: "personal" as const },
        { _tag: "updates" as const, join: state.join },
      ]) {
        const local = delivery(pull._tag);
        const after = (yield* f.run(client.membership(pin))).head;
        const posted = yield* f.run(client.submit(pin, local, draw.text));
        if (!("revision" in posted)) return expect.fail("posted");
        const held = postClient(f.runner, scope, [f.guest], (op) =>
          exchange(op).pipe(
            Effect.tap((reply) =>
              reply._tag === "roomPage"
                ? client.remove(pin.room, { issuer: f.root, local })
                : Effect.void,
            ),
          ),
        );
        const pages = yield* f.run(
          Stream.runCollect(held.pages({ ...pull, read: pin, after, head: posted.revision })),
        );
        const rows = pages.flatMap((page) => page.rows);
        expect(rows.map((row) => row.words)).toEqual([undefined]);
        expect(rows[0]?.removed).toBeDefined();
        expect(pages.at(-1)?.through).toBe(posted.revision);
      }
    }).pipe(Effect.scoped),
  depth,
);
