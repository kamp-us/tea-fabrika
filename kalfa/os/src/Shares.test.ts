import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import { AgentId, ProjectId } from "@kalfa/identity";
import { TreeRefused } from "@kalfa/kernel";
import { EntryId } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Effect, Result, Tracer } from "effect";

import { bin, create, edit, profile } from "./Files.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { history, inputs, interrupt, reject } from "./Posts.test-support.ts";
import { id, wrap } from "./Send.test-support.ts";
import { setup } from "./Shares.test-support.ts";
import { depth } from "./Tree.test-support.ts";
import { SendDoor } from "./Tree.ts";

const ended = { _tag: "ended" };
const waiting = { _tag: "waiting" };
it.effect.prop(
  "S2 only the original laptop can preview, decide and recover each offer",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const s = yield* setup(draw);
      const { binding, preview, run, shares, saved, reference, original, state } = s;
      const { offer } = yield* preview();
      for (const bad of [
        { ...binding, issuer: id() },
        { ...binding, root: id() },
        { ...binding, project: ProjectId.make("another") },
        { ...binding, sender: { ...binding.sender, key: s.f.guest.key } },
      ]) {
        const other = s.attach({ ...s.link, binding: bad });
        for (const op of [
          Effect.asVoid(other.preview(reference, saved)),
          Effect.asVoid(other.choose({ _tag: "share", offer })),
          Effect.asVoid(other.choose({ _tag: "cancel", offer })),
          Effect.asVoid(other.lookup(offer)),
        ])
          expect(yield* Effect.isSuccess(run(op))).toBe(false);
      }
      const agent = yield* s.open({ senders: [original.agent, ...s.senders] });
      yield* Effect.flip(run(agent.shares(s.link, binding).preview(reference, saved), agent.door));
      for (const patch of [{ issuer: id() }, { requester: s.f.owner }, { senders: [s.f.guest] }]) {
        state.current = Object.assign({}, original, patch);
        yield* Effect.flip(preview());
      }
      state.current = { ...original, reference: crypto.randomUUID() };
      const second = yield* preview(state.current.reference);
      expect(yield* s.cancel(second.offer)).toEqual(ended);
      state.current = original;
      yield* Effect.flip(s.cancel(crypto.randomUUID()));
      const excess = { _tag: "share" as const, offer, sender: binding.sender };
      yield* Effect.flip(run(shares.choose(excess)));
      expect(yield* s.choose(offer)).toMatchObject({ _tag: "delivered" });
      expect(yield* s.lookup(second.offer)).toEqual(ended);
      yield* Effect.flip(run(shares.lookup(offer), agent.door));
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S3 changing any part of the pending receiver prevents transfer",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { state, original, preview, choose, sent, consume } = yield* setup(draw);
      for (const patch of [
        { start: id() },
        { agent: { ...original.agent, id: AgentId.make("new") } },
        { session: "new" },
        { turn: "new" },
        { caller: "new" },
        { role: "new" },
        { job: "new" },
        { room: "public" },
        { delivery: delivery("new") },
        { reference: crypto.randomUUID() },
        { name: "other" },
        { issuer: id() },
      ]) {
        state.current = original;
        const { offer } = yield* preview();
        state.current = { ...original, ...patch };
        expect((yield* choose(offer))._tag).not.toBe("delivered");
      }
      state.current = original;
      const { offer } = yield* preview();
      state.current = undefined;
      expect(yield* choose(offer)).toEqual(waiting);
      state.current = original;
      state.live = false;
      expect((yield* choose(offer))._tag).not.toBe("delivered");
      expect(sent.filter((op) => op._tag === "transferShare")).toHaveLength(0);
      expect(yield* consume()).toBeUndefined();
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S4 only the selected revision and named import permit a contribution",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const s = yield* setup(draw);
      const { preview, choose, original, reference, saved, run, session } = s;
      const sibling = yield* s.save(create(bin("other"), draw.text));
      const privateFile = yield* s.save(
        create(profile, draw.order ? "from ~/bin use other" : "from . use land"),
      );
      const excess = { ...saved, text: draw.text };
      for (const file of [
        sibling,
        privateFile,
        excess,
        { ...saved, id: sibling.id },
        { ...saved, revision: sibling.revision },
      ])
        expect(yield* Effect.isSuccess(preview(reference, file))).toBe(false);
      const stale = yield* preview();
      const next = yield* s.save(edit(saved, draw.text));
      expect(yield* choose(stale.offer)).toEqual(ended);
      const old = yield* preview(reference, next);
      yield* run(s.files.remove(delivery("removed"), next));
      const file = yield* s.save(create(bin("land"), draw.order ? "" : draw.text));
      expect(yield* choose(old.offer)).toEqual(ended);
      const p = yield* preview(reference, file);
      const text = draw.order ? "" : draw.text;
      expect(p).toEqual({
        offer: p.offer,
        file,
        text,
        name: "land",
        requester: s.f.member,
        room: "source",
        agent: original.agent.id,
        start: original.start,
        role: original.role,
        job: original.job,
        session: original.session,
        reference,
        delivery: original.delivery,
      });
      const result = yield* choose(p.offer);
      if (result._tag !== "delivered") return yield* Effect.die(result);
      for (const args of [
        [reference, "wrong", original.turn],
        [reference, original.session, "wrong"],
        ["wrong", original.session, original.turn],
      ] as const)
        expect(yield* s.take(args[0], args[1], args[2])).toBeUndefined();
      const wrong = yield* s.install(s.f.ledger, [{ ...s.target, requires: [] }]);
      expect(yield* wrong.take(reference, original.session, original.turn)).toBeUndefined();
      expect(yield* s.consume()).toEqual({ text, name: "land", receipt: result.receipt });
      expect(yield* s.consume()).toBeUndefined();
      s.state.current = undefined;
      const contribution = {
        receipt: result.receipt,
        file,
        script: "land",
        import: "land",
        agent: original.agent.id,
        reference,
      };
      expect(yield* run(session.contribution(contribution))).toEqual([
        original.agent,
        ...original.senders,
      ]);
      for (const patch of [
        { file: saved },
        { script: "other" },
        { import: "other" },
        { reference: "other" },
        { agent: AgentId.make("other") },
        { receipt: "other" },
        { write: true },
        { profile: true },
        { answer: true },
      ]) {
        yield* Effect.flip(run(session.contribution({ ...contribution, ...patch })));
      }
      expect(yield* run(s.files.read(bin("land")))).toEqual({ ...file, text });
      expect(s.starts).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

for (const room of ["source", "settings", "program"])
  it.effect.prop(
    "S5 a gap in read or use ends the offer despite regrant in " + room,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const s = yield* setup(draw);
        const { f, original, state } = s;
        const subject = "agent:" + encodeURIComponent(original.agent.id);
        const role = "role:team" + draw.id;
        yield* f.send(Permissions.STREAM, {
          type: "First",
          body: { object: role, relation: "owner", subject: f.me },
        });
        yield* f.send(Permissions.STREAM, {
          type: "Write",
          body: { object: role, relation: "member", subject: f.them },
        });
        {
          yield* f.add("public", room + "Own", room + "Own", "own");
          const roomId = room + "Own";
          yield* f.setup(roomId);
          for (const relation of ["reader", "user", "agentReader", "agentUser"])
            yield* f.grant(roomId, relation, relation.startsWith("agent") ? subject : f.them);
          const target = {
            ...s.target,
            ...(room === "settings"
              ? { room: roomId }
              : room === "program"
                ? { requires: [roomId] }
                : {}),
          };
          state.current = room === "source" ? { ...original, room: roomId } : original;
          const client = Effect.fnUntraced(function* (ledger = f.ledger) {
            const { host } = yield* s.install(ledger, [target]);
            return s.attach({ ...s.link, exchange: (op) => host.exchange(s.binding, op) });
          });
          const shares = yield* client();
          const preview = s.run(shares.preview(s.reference, s.saved));
          yield* f.grant(roomId, "useRole", role);
          const intact = yield* preview;
          yield* f.grant(roomId, "user", f.them, "Delete");
          expect(yield* s.choose(intact.offer, shares)).toMatchObject({ _tag: "delivered" });
          yield* f.grant(roomId, "user");
          yield* f.grant(roomId, "useRole", role, "Delete");
          for (const relation of ["reader", "user", "agentReader", "agentUser"]) {
            const who = relation.startsWith("agent") ? subject : f.them;
            const complete = yield* preview;
            const lost = yield* preview;
            expect(complete.offer).not.toBe(lost.offer);
            yield* f.grant(roomId, relation, who, "Delete");
            const restored = yield* f.grant(roomId, relation, who);
            // The first answer must see the whole gap, without a prior refusal to replay.
            expect(yield* s.choose(complete.offer, shares)).toEqual(ended);
            const cut = (revision: number) =>
              wrap(f.ledger, (tx) => ({
                ...tx,
                read: (stream, r, o) => {
                  const page = tx.read(stream, r, o);
                  return stream === Permissions.STREAM
                    ? { ...page, entries: page.entries.filter((e) => e.revision !== revision) }
                    : page;
                },
              }));
            expect(yield* s.choose(lost.offer, yield* client(cut(restored.revision)))).toEqual(
              ended,
            );
            expect(yield* s.choose(lost.offer, shares)).toEqual(ended);
            const uncertain = yield* preview;
            expect(yield* s.choose(uncertain.offer, yield* client(cut(2)))).toEqual(waiting);
          }
        }
        state.current = original;
        const p = yield* s.preview();
        yield* f.leave(original.agent.id);
        state.current = undefined;
        expect(yield* s.choose(p.offer)).toEqual(ended);
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "S5 recheck local file and both gates after the project wait",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const s = yield* setup(draw);
      const { offer } = yield* s.preview();
      const door = (reason: "denied" | "unavailable") =>
        SendDoor.of(() =>
          Result.succeed({
            project: s.f.project,
            computer: s.computer.place,
            senders: s.senders,
            gate: {
              check: (_, action) =>
                action === "write" ? Result.fail(new TreeRefused({ reason })) : Result.void,
            },
          }),
        );
      const choose = s.shares.choose({ _tag: "share", offer });
      expect(yield* s.run(choose, door("unavailable"))).toEqual(waiting);
      expect(yield* s.run(choose, door("denied"))).toEqual(ended);
      expect(yield* s.choose(offer)).toEqual(ended);
      const fresh = yield* s.preview();
      s.state.before = s.save(edit(s.saved, draw.text)).pipe(Effect.orDie, Effect.asVoid);
      expect(yield* s.choose(fresh.offer)).toEqual(ended);
      expect(s.sent.filter((op) => op._tag === "transferShare")).toHaveLength(0);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S6 one choice survives rollback, duplicate sends, delayed arrival, lost reply and restart",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const s = yield* setup(draw);
      const { choose, cancel, preview, lookup, sent, state, link } = s;
      const race = yield* preview();
      const results = yield* Effect.all(
        draw.order
          ? [cancel(race.offer), choose(race.offer)]
          : [choose(race.offer), cancel(race.offer)],
        { concurrency: "unbounded" },
      );
      const outcome = yield* lookup(race.offer);
      expect(
        results.filter((r) => r._tag !== "waiting").every((r) => r._tag === outcome._tag),
      ).toBe(true);
      if (outcome._tag === "delivered") expect(yield* s.consume()).toBeDefined();
      for (const failure of ["drop", "abort", "ack"]) {
        state.current = { ...s.original, delivery: delivery(failure) };
        const { offer } = yield* preview();
        const cut = interrupt(link, "transferShare", failure === "ack");
        const broken = (yield* s.install(reject(s.f.ledger, "os/shares"))).host;
        const before = s.content.keys().length;
        const attempt = s.attach(
          failure === "abort"
            ? {
                ...link,
                exchange: (op) =>
                  op._tag === "transferShare" ? broken.exchange(s.binding, op) : link.exchange(op),
              }
            : cut.link,
        );
        expect(yield* choose(offer, attempt)).toEqual(waiting);
        const restart = s.attach(link, yield* s.open());
        const packet = cut.sent.find((op) => op._tag === "transferShare");
        if (failure !== "ack") {
          expect(yield* s.consume()).toBeUndefined();
          expect(s.content.keys().length).toBe(before);
          expect(yield* lookup(offer, restart)).toEqual(ended);
          if (packet)
            expect(yield* s.host.exchange(s.binding, packet)).toMatchObject({ result: ended });
          expect(yield* s.consume()).toBeUndefined();
        } else {
          expect(yield* s.consume()).toBeDefined();
          state.current = undefined;
          yield* s.save(edit(s.saved, "changed"));
          const receipt = yield* lookup(offer, restart);
          expect(receipt._tag).toBe("delivered");
          expect(yield* choose(offer, restart)).toEqual(receipt);
          expect(yield* lookup(offer)).toEqual(receipt);
        }
      }
      expect(sent.filter((op) => op._tag === "transferShare")).toHaveLength(
        outcome._tag === "delivered" ? 2 : 1,
      );
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S7 signed handoff keeps text out of generic mail, history, replies, errors and spans",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const delegate = yield* Tracer.Tracer;
      const traces: Tracer.Span[] = [];
      const tracer = Tracer.make({
        span: (options) => {
          const span = delegate.span(options);
          traces.push(span);
          return span;
        },
      });
      const s = yield* setup(draw).pipe(Effect.withTracer(tracer));
      const before = traces.length;
      const { offer } = yield* s.preview().pipe(Effect.withTracer(tracer));
      const results = yield* Effect.all([s.choose(offer), s.choose(offer)], {
        concurrency: "unbounded",
      }).pipe(Effect.withTracer(tracer));
      const receipt = yield* s.lookup(offer);
      expect(receipt._tag).toBe("delivered");
      expect(results).toContainEqual(receipt);
      const transfers = s.sent.filter((op) => op._tag === "transferShare");
      expect(transfers).toHaveLength(1);
      const invalid = yield* s.link.exchange({ ...transfers[0]!, text: draw.text + "!" });
      expect(invalid._tag).toBe("failed");
      const bad = yield* Effect.flip(s.lookup(draw.text));
      const key = EntryId.make(crypto.randomUUID());
      yield* Effect.flip(s.f.client.append("os/shares", key, { type: "offered", body: {} }));
      yield* Effect.flip(s.f.ledger.append("os/shares", key, { type: "offered", body: {} }));
      const raw = [yield* history(s.f.ledger), yield* history(s.runner)];
      const bytes = Buffer.from(draw.text);
      const observed = inspect(
        [
          raw,
          s.responses,
          bad,
          invalid,
          traces.slice(before).map((span) => [span.name, [...span.attributes], span.status]),
        ],
        { depth: null, maxArrayLength: null, maxStringLength: null },
      );
      for (const marker of [
        "unique-sentinel",
        bytes.toString("base64"),
        bytes.toString("base64url"),
        bytes.toString("hex"),
      ])
        expect(observed.includes(marker)).toBe(false);
      expect(JSON.stringify(raw)).not.toContain("land.fab");
      expect(yield* s.consume()).toMatchObject({ text: draw.text });
      expect(JSON.stringify(s.content.keys().map((key) => s.content.get(key)))).not.toContain(
        "unique-sentinel",
      );
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S6 concurrent previews of the same revision share one receipt and inbox item",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const s = yield* setup(draw);
      const first = yield* s.preview();
      const second = yield* s.preview();
      const [one, two] = yield* Effect.all([s.choose(first.offer), s.choose(second.offer)], {
        concurrency: "unbounded",
      });
      expect(one).toMatchObject({ _tag: "delivered" });
      expect(two).toEqual(one);
      expect(yield* s.consume()).toBeDefined();
      expect(yield* s.consume()).toBeUndefined();
      const third = yield* s.preview();
      const before = s.sent.length;
      expect(yield* s.choose(third.offer)).toEqual(one);
      expect(s.sent.slice(before).some((op) => op._tag === "transferShare")).toBe(false);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S6 damaged or missing private evidence cannot be replayed as a new delivery",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const s = yield* setup(draw);
      const { offer } = yield* s.preview();
      const delivered = yield* s.choose(offer);
      if (delivered._tag !== "delivered") return yield* Effect.die(delivered);
      const packet = s.sent.find((op) => op._tag === "transferShare")!;
      const [key] = s.content.keys();
      const saved = s.content.get(key!)!;
      for (const word of [
        s.target.room,
        s.original.session,
        delivered.receipt,
        "unique-sentinel",
        offer,
      ]) {
        const damaged = saved.replace(word, "changed");
        expect(damaged).not.toBe(saved);
        s.content.remove(key!);
        expect((yield* s.link.exchange(packet))._tag).toBe("failed");
        s.content.put(key!, damaged);
        expect((yield* s.link.exchange(packet))._tag).toBe("failed");
        s.content.remove(key!);
        s.content.put(key!, saved);
      }
      for (const change of ["stamp", "order", "key"]) {
        const damaged = wrap(s.f.ledger, (tx) => ({
          ...tx,
          read: (name, r, o) => {
            const page = tx.read(name, r, o);
            return name !== "os/shares"
              ? page
              : {
                  ...page,
                  entries: page.entries.map((entry, index) =>
                    index
                      ? entry
                      : change === "stamp"
                        ? { ...entry, metadata: {} }
                        : change === "order"
                          ? { ...entry, position: page.entries.at(-1)!.position }
                          : { ...entry, id: EntryId.make("changed") },
                  ),
                };
          },
        }));
        const { host } = yield* s.install(damaged);
        expect((yield* host.exchange(s.binding, packet))._tag).toBe("failed");
      }
      expect(yield* s.consume()).toBeDefined();
      expect(yield* s.consume()).toBeUndefined();
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S6 a definite wait at admission lets the same choice finish after proof returns",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const s = yield* setup(draw);
      const { offer } = yield* s.preview();
      const client = s.attach({
        ...s.link,
        exchange: (op) => {
          if (op._tag === "transferShare") s.state.current = undefined;
          return s.link.exchange(op);
        },
      });
      expect(yield* s.choose(offer, client)).toEqual(waiting);
      s.state.current = s.original;
      expect(yield* s.choose(offer)).toMatchObject({ _tag: "delivered" });
      expect(yield* s.consume()).toBeDefined();
      expect(yield* s.consume()).toBeUndefined();
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S2 the attached requester needs local read and write for each additional sender",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const s = yield* setup(draw);
      const { original, state, f } = s;
      state.current = { ...original, senders: [f.host, ...original.senders] };
      // Both commands can use this project. Only the requester's other command can use this home.
      expect((yield* s.link.exchange({ _tag: "openShare", reference: s.reference }))._tag).toBe(
        "shareOffer",
      );
      expect(yield* Effect.isSuccess(s.preview())).toBe(false);
      expect(s.sent.some((op) => op._tag === "transferShare")).toBe(false);
      state.current = { ...original, senders: [f.guest, ...original.senders] };
      const { offer } = yield* s.preview();
      expect(yield* s.choose(offer)).toMatchObject({ _tag: "delivered" });
      expect(yield* s.consume()).toMatchObject({ text: draw.text });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S5 known local withdrawal wins over a missing project answer",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const s = yield* setup(draw);
      for (const mode of ["offline", "missing"] as const) {
        const { offer } = yield* s.preview();
        let allowed = true;
        const gate = SendDoor.of(() =>
          Result.succeed({
            project: s.f.project,
            computer: s.computer.place,
            senders: s.senders,
            gate: {
              check: (_room, action) =>
                allowed || action !== (draw.order ? "read" : "write")
                  ? Result.void
                  : Result.fail(new TreeRefused({ reason: "denied" })),
            },
          }),
        );
        s.state.before = Effect.sync(() => {
          allowed = false;
          s.state.current = undefined;
        });
        const shares =
          mode === "offline" ? s.attach(interrupt(s.link, "verifyShare", true).link) : s.shares;
        const first = yield* s.run(shares.choose({ _tag: "share", offer }), gate);
        s.state.before = Effect.void;
        s.state.current = s.original;
        allowed = true;
        const second = yield* s.choose(offer);
        expect([first, second]).toEqual([ended, ended]);
        expect(s.sent.some((op) => op._tag === "transferShare")).toBe(false);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S6 only confirmed retirement erases an unclaimed copy after restart",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const s = yield* setup(draw);
      const { offer } = yield* s.preview();
      const result = yield* s.choose(offer);
      expect(result._tag).toBe("delivered");
      const present = () =>
        s.content.keys().some((k) => s.content.get(k)?.includes("unique-sentinel"));
      s.state.current = undefined;
      expect(yield* s.consume()).toBeUndefined();
      expect(present()).toBe(true);
      yield* s.f.leave(s.original.agent.id);
      const { take, host } = yield* s.install();
      if (draw.order) {
        const after = yield* s.f.ledger.transaction((tx) => tx.head("os/shares").revision);
        yield* Effect.forkScoped(host.watchShares);
        yield* s.f.ledger.wait("os/shares", after);
        expect(present()).toBe(false);
      }
      expect(yield* take(s.reference, s.original.session, s.original.turn)).toBeUndefined();
      expect(present()).toBe(false);
      expect(yield* s.lookup(offer)).toEqual(result);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S6 sealed receipt recovery reads no current file text",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const s = yield* setup(draw);
      const { offer } = yield* s.preview();
      const lost = interrupt(s.link, "transferShare", true);
      expect(yield* s.choose(offer, s.attach(lost.link))).toEqual(waiting);
      yield* s.save(edit(s.saved, draw.text + " changed"));
      const get = s.localContent.get;
      let reads = 0;
      s.localContent.get = (key) => {
        if (key !== "state") reads++;
        return get(key);
      };
      const result = yield* s.lookup(offer);
      expect(result._tag).toBe("delivered");
      expect(yield* s.lookup(offer)).toEqual(result);
      expect(yield* s.choose(offer)).toEqual(result);
      expect(reads).toBe(0);
      expect(yield* s.run(s.files.read(bin("land")))).toMatchObject({
        text: draw.text + " changed",
      });
      expect(reads).toBeGreaterThan(0);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S9 discovery filters the exact requester, room and contributors before disclosure",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const s = yield* setup(draw);
      const { state, original, session, binding, link, run } = s;
      state.current = { ...original, requester: s.f.owner };
      expect(yield* link.exchange({ _tag: "pendingShares", room: original.room })).toEqual({
        _tag: "pendingShares",
        requests: [],
      });
      state.current = original;
      expect(yield* link.exchange({ _tag: "pendingShares", room: original.room })).toEqual({
        _tag: "pendingShares",
        requests: [original],
      });
      const read = (room = original.room) => run(session.questions(link, binding, room).read);
      for (const patch of [
        { requester: s.f.owner },
        { issuer: id() },
        { project: ProjectId.make("other") },
        { senders: [s.f.host, ...original.senders] },
        { start: id() },
      ]) {
        state.current = Object.assign({}, original, patch);
        expect(yield* read()).toEqual([]);
      }
      state.current = undefined;
      expect(yield* read()).toEqual([]);
      state.current = original;
      expect(yield* read("program")).toEqual([]);
      const [question] = yield* read();
      expect(question).toMatchObject({
        text: draw.text,
        revision: s.saved.revision,
        reference: s.reference,
      });
      expect(yield* read()).toEqual([question]);
      expect(s.sent.filter((op) => op._tag === "pendingShares").length).toBeGreaterThan(0);
      const detached = { ...link, binding: { ...binding, issuer: id() } };
      expect(yield* run(session.questions(detached, binding, original.room).read)).toEqual([]);
      expect(JSON.stringify(yield* history(s.f.ledger))).not.toContain("unique-sentinel");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S11 redraw pins a choice across reconnection and settles lost acknowledgement without replay",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const s = yield* setup(draw);
      const { original, session, binding, link, run } = s;
      const ui = (transport = link) => session.questions(transport, binding, original.room);
      const [old] = yield* run(ui().read);
      yield* s.save(edit(s.saved, draw.text + " changed"));
      expect(yield* run(ui().answer(old!.offer, "share"))).toBe("Closed");
      const [next] = yield* run(ui().read);
      expect(next?.offer).not.toBe(old!.offer);
      expect(next?.text).toBe(draw.text + " changed");
      yield* run(ui().answer(next!.offer, "cancel"));
      expect((yield* run(ui().read)).some((q) => q.text)).toBe(false);
      s.state.current = { ...original, session: "second" };
      const [last] = yield* run(ui().read);
      expect(last?.session).toBe("second");
      const lost = interrupt(link, "transferShare", true);
      expect(yield* run(ui(lost.link).answer(last!.offer, "share"))).toBe("Waiting");
      const again = yield* s.open();
      const records = yield* run(again.questions(link, binding, original.room).read);
      expect(records).toContainEqual(
        expect.objectContaining({ offer: last!.offer, status: "Placed in inbox" }),
      );
      expect(s.sent.filter((op) => op._tag === "transferShare")).toHaveLength(1);
      expect(yield* s.take(s.reference, "second", original.turn)).toMatchObject({
        text: draw.text + " changed",
      });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S11 redraw records known local withdrawal while the worker is unavailable",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const s = yield* setup(draw);
      const ui = s.session.questions(s.link, s.binding, s.original.room);
      const [question] = yield* s.run(ui.read);
      expect(question?.text).toBe(draw.text);
      const gate = SendDoor.of(() =>
        Result.succeed({
          project: s.f.project,
          computer: s.computer.place,
          senders: s.senders,
          gate: { check: () => Result.fail(new TreeRefused({ reason: "denied" })) },
        }),
      );
      s.state.current = undefined;
      expect(yield* s.run(ui.read, gate)).toEqual([]);
      s.state.current = s.original;
      expect(yield* s.run(ui.read)).toEqual([]);
      expect(yield* s.choose(question!.offer)).toEqual(ended);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S9 the final read gate filters gathered previews even while assembling other offers",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const s = yield* setup(draw);
      const ui = s.session.questions(s.link, s.binding, s.original.room);
      const [q] = yield* s.run(ui.read);
      s.state.other = { ...s.original, reference: crypto.randomUUID(), session: "other" };
      const all = yield* s.run(ui.read);
      expect(all.map((a) => a.text)).toEqual([draw.text, draw.text]);
      for (const reason of ["unavailable", "denied"] as const) {
        let calls = 0;
        const door = SendDoor.of(() =>
          Result.succeed({
            project: s.f.project,
            computer: s.computer.place,
            senders: s.senders,
            gate: {
              check: (_, action) =>
                action === "read" && ++calls > (draw.order ? 3 : 4)
                  ? Result.fail(new TreeRefused({ reason }))
                  : Result.void,
            },
          }),
        );
        const final = yield* s.run(ui.read, door);
        expect(final.some((a) => a.text !== undefined)).toBe(false);
        expect(yield* s.lookup(q!.offer)).toEqual(reason === "denied" ? ended : waiting);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S11 a transfer lost before arrival closes its own offer beside an older placement",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const s = yield* setup(draw);
      const ui = (link = s.link) => s.session.questions(link, s.binding, s.original.room);
      const [q] = yield* s.run(ui().read);
      expect(yield* s.run(ui().answer(q!.offer, "share"))).toBe("Placed in inbox");
      s.state.current = { ...s.original, session: "later" };
      const [next] = yield* s.run(ui().read);
      const lost = interrupt(s.link, "transferShare", false);
      expect(yield* s.run(ui(lost.link).answer(next!.offer, "share"))).toBe("Waiting");
      const again = yield* s.open();
      const read = again.questions(s.link, s.binding, s.original.room).read;
      for (const results of [yield* s.run(read), yield* s.run(read)]) {
        expect(results[0]).toMatchObject({ offer: next!.offer, status: "Closed" });
        expect(results[1]).toMatchObject({ offer: q!.offer, status: "Placed in inbox" });
      }
      expect(yield* s.lookup(next!.offer)).toEqual(ended);
    }).pipe(Effect.scoped),
  depth,
);
