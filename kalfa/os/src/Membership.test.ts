import { expect, it } from "@effect/vitest";
import { AgentId, Change, ProjectId } from "@kalfa/identity";
import { EntryId, Position, Revision } from "@kalfa/ledger";
import { Effect, Schema } from "effect";

import { delivery } from "./node.test-support.ts";
import { memoryContent } from "./PostContent.ts";
import { inputs, interrupt, join, reject } from "./Posts.test-support.ts";
import { projectPosts } from "./Posts.ts";
import { network } from "./Routing.test-support.ts";
import { fingerprint } from "./RoutingLedger.ts";
import { id, lab, read, wrap } from "./Send.test-support.ts";
import { depth } from "./Tree.test-support.ts";

const zero = Revision.make(0);
const away = { _tag: "away", revision: zero };
const receipts = "os/room-membership";
const stream = "os/rooms/public";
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
      const link = yield* open(a);
      for (const patch of [
        { read: second },
        { send: { issuer: id(), local: first.local } },
        { expected: result.state.revision },
      ]) {
        const changed = A.remote({
          ...link,
          exchange: (op) =>
            link
              .exchange(op)
              .pipe(
                Effect.map((reply) =>
                  reply._tag === "changedMembership"
                    ? { ...reply, change: { ...reply.change, ...patch } }
                    : reply,
                ),
              ),
        }).posts;
        expect((yield* Effect.flip(changed.change(first))).reason).toBe("unavailable");
      }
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
      const record = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Json));
      for (const name of [stream, receipts]) {
        const [row] = yield* read(f.ledger, name);
        const body = record(row!.body);
        const saved = name === receipts ? record(body.request) : body;
        const change = record(saved.change);
        const changed = { ...saved, change: { ...change, sentAt: draw.id + 1 } };
        for (const patch of [
          ...(name === receipts
            ? [
                { body: { ...body, fingerprint: fingerprint(draw.text) } },
                { body: { ...body, request: changed } },
              ]
            : [{ body: changed }]),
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
