import { expect, expectTypeOf, it } from "@effect/vitest";
import { Change, Device, HumanId, ProjectId, Sheet, Signed } from "@kalfa/identity";
import { Door } from "@kalfa/kernel";
import { EntryId, Ledger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Result, Schema, type Scope } from "effect";

import { connect } from "./Connection.ts";
import { projectHost } from "./Gateway.ts";
import { publication } from "./MiniHome.ts";
import {
  answer,
  checkChain,
  finish,
  invite,
  join,
  membership,
  pin,
  removal,
  Setup,
  submit,
  transfer,
} from "./MiniMember.ts";
import { dispatch, personalDoor, receiver, recipient, start, target } from "./MiniReceiver.ts";
import { delivery } from "./node.test-support.ts";
import { laptop } from "./Project.test-support.ts";
import { failed } from "./ProjectFile.ts";
import { issue, network, place, wire } from "./Routing.test-support.ts";
import { id, read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";
import type { SendDoor } from "./Tree.ts";

const temporary = failed("temporary");
const key = Effect.gen(function* () {
  const label = Sheet.Label.make("test");
  const sheet = yield* Sheet.make(label);
  return Result.getOrThrow(Sheet.signer(sheet.words, label));
});
const encoded = Schema.encodeSync(Signed.Json);
const chain = Effect.fnUntraced(function* (draw: { id: number; word: number }) {
  const project = ProjectId.make("p" + draw.id);
  const command = yield* key;
  const request = Setup.cases.project.make({ project, command: command.key });
  const a = yield* key;
  const b = yield* key;
  const token = yield* key;
  const candidate = Setup.cases.candidate.make({ project, invite: token.key, device: b.key });
  const left = yield* laptop(HumanId.make("a"));
  const right = yield* laptop(HumanId.make("b"));
  const prepare = (home: typeof left.home, human: string, signer: typeof a) =>
    home.prepare(project, HumanId.make(human), signer);
  const first = yield* prepare(left.home, "a", a);
  const second = yield* prepare(right.home, "b", b);
  const sheet = (yield* key).key;
  const invitation = yield* invite(request, candidate, sheet).pipe(
    Effect.provideService(Device, a),
  );
  const accepted = yield* answer(
    request,
    candidate,
    invitation,
    second,
    (yield* key).key,
    token,
  ).pipe(Effect.provideService(Device, b));
  const granted = yield* finish(request, candidate, invitation, accepted, first).pipe(
    Effect.provideService(Device, a),
  );
  const checked = yield* checkChain(request, invitation, accepted, granted);
  const ledger = yield* Ledger.pipe(Effect.provide(Memory.layer()));
  const members = yield* membership(ledger);
  const root = id();
  const open = () => projectHost(ledger, { project, place: Process.Place.make("mini") }, root, []);
  const host = yield* open();
  return {
    project,
    request,
    candidate,
    invitation,
    accepted,
    granted,
    first,
    second,
    checked,
    members,
    host,
    open,
    command,
    a,
    b,
    token,
    sheet,
    left,
    right,
    prepare,
  };
});

it.effect.prop(
  "P1 only the intended signed chain and distinct computers register",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const {
        request,
        candidate,
        invitation,
        accepted,
        granted,
        first,
        second,
        checked,
        members,
        host,
        command,
        a,
        b,
        project,
      } = yield* chain(draw);
      const wrong = ProjectId.make("x" + draw.word);
      const check = (changes: typeof granted.computer) =>
        checkChain(request, invitation, accepted, { ...granted, computer: changes });
      for (const patch of [
        { human: second.human },
        { author: second.author },
        { project: wrong },
        { issuer: second.issuer },
        { key: second.key },
        { grant: second.grant },
        {
          grant: encoded(
            yield* Signed.make(
              Change.Granted.make({ project, key: first.key, kind: "command" }),
              a,
            ),
          ),
        },
        {
          grant: encoded(
            yield* Signed.make(
              Change.Granted.make({ project, key: first.key, kind: "computer" }),
              b,
            ),
          ),
        },
      ])
        yield* Effect.flip(check({ ...first, ...patch }));
      yield* Effect.flip(checkChain({ ...request, project: wrong }, invitation, accepted, granted));
      yield* Effect.flip(checkChain({ ...request, command: b.key }, invitation, accepted, granted));
      yield* Effect.flip(
        checkChain(request, { ...invitation, command: invitation.invited }, accepted, granted),
      );
      for (const patch of [{ device: a.key }, { invite: a.key }, { project: wrong }])
        yield* Effect.flip(
          finish(request, { ...candidate, ...patch }, invitation, accepted, first).pipe(
            Effect.provideService(Device, a),
          ),
        );
      for (const change of checked) yield* members.submit(change);
      yield* Effect.flip(submit(members, checked, a));
      expect((yield* submit(members, checked, command)).actsFor).toBe(first.human);
      for (const p of [first, second]) {
        const binding = yield* host.register(p);
        expect(binding.sender.actsFor).toBe(p.human);
        expect(yield* host.register(p)).toEqual(binding);
        expect(yield* host.current(p.key)).toEqual(binding);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P2 retries keep the exact setup and reject conflicting or surplus data",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const {
        request,
        candidate,
        invitation,
        accepted,
        granted,
        first,
        checked,
        members,
        command,
        a,
        sheet,
        left,
        prepare,
        host,
        second,
      } = yield* chain(draw);
      for (const item of [request, candidate, invitation, accepted, granted]) {
        const text = JSON.stringify(item);
        expect(publication(item)).toBe(text);
        expect(publication(item, text)).toBeUndefined();
        expect(() => publication({ ...item, project: ProjectId.make("other") }, text)).toThrow(
          "Conflicting handoff",
        );
        const parse = (value: unknown) => transfer(item._tag, JSON.stringify(value));
        expect(yield* parse(item)).toEqual(item);
        for (const change of [
          null,
          { ...item, _tag: "recipient" },
          { ...item, secret: "sentinel" },
          { ...item, project: "!" },
        ]) {
          const failure = yield* Effect.flip(parse(change));
          expect(JSON.stringify(failure)).not.toContain("sentinel");
        }
        yield* pin(left.ledger, item._tag, item);
        yield* pin(left.ledger, item._tag, item);
        yield* Effect.flip(
          pin(left.ledger, item._tag, { ...item, project: ProjectId.make("other") }),
        );
      }
      expect(yield* prepare(yield* left.restart(), "a", a)).toEqual(first);
      yield* Effect.flip(prepare(yield* left.restart(), "a", command));
      expect(
        yield* invite(request, candidate, sheet).pipe(Effect.provideService(Device, a)),
      ).toEqual(invitation);
      for (const signed of checked) yield* members.submit(signed);
      const initial = yield* host.register(first);
      const pair = yield* join(host, first, second);
      expect(pair.a).toEqual(initial);
      yield* submit(members, checked, command);
      expect(yield* join(host, first, second)).toEqual(pair);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P3 only the prepared owner can start the exact public receiver",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { first, second, members, command, checked, host, left } = yield* chain(draw);
      yield* submit(members, checked, command);
      const { a, b } = yield* join(host, first, second);
      const door = (binding: typeof a, p = first) => personalDoor(left.ledger, p, binding);
      expect(yield* door(a).check(target)).toEqual({ project: first.project, sender: a.sender });
      yield* Effect.flip(door(b).check(target));
      for (const patch of [
        { human: second.human },
        { key: second.key },
        { grant: second.grant },
        { issuer: id() },
      ])
        yield* Effect.flip(door(a, { ...first, ...patch }).check(target));
      for (const patch of [
        { room: "private" },
        { name: Process.Name.make("steps/private") },
        { id: delivery("wrong") },
      ])
        yield* Effect.flip(door(a).check({ ...target, ...patch }));
      const to = { room: target.room, name: target.name, computer: place, id: id() };
      const record = Setup.cases.recipient.make({ binding: a, to });
      expect(yield* recipient(record, a)).toEqual(record);
      for (const patch of [
        { room: "private" },
        { name: Process.Name.make("unnamed/x") },
        { computer: Process.Place.make("other") },
      ])
        yield* Effect.flip(recipient({ ...record, to: { ...to, ...patch } }, a));
      for (const patch of [
        { root: id() },
        { issuer: id() },
        { prefix: "other" },
        { sender: b.sender },
      ])
        yield* Effect.flip(recipient({ ...record, binding: { ...a, ...patch } }, a));
      yield* pin(left.ledger, "receiver", record);
      yield* Effect.flip(pin(left.ledger, "receiver", { ...record, to: { ...to, id: id() } }));
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P4 a local edit survives a lost completion and only the exact retry recovers it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const n = yield* network(draw);
      const [from, to, source, dest, peer, endpoint] = draw.order
        ? ([n.A, n.B, n.a, n.b, n.last, n.two.to] as const)
        : ([n.B, n.A, n.b, n.a, n.first, n.one.to] as const);
      const local = delivery("r" + draw.id);
      const send = (message: string, address = endpoint) =>
        issue(from, dispatch(from, peer, address, local, { value: message }));
      const value = "name" + draw.word;
      expect((yield* send(value))._tag).toBe("waiting");
      yield* Effect.flip(send(value + "x"));
      yield* Effect.flip(send(value, { ...endpoint, id: id() }));
      const sender = yield* n.open(source);
      yield* from.sync(sender);
      yield* issue(to, dispatch(to, peer, endpoint, local, { value: "local" }));
      const receiverLink = yield* n.open(dest);
      yield* Effect.flip(
        to.sync({
          ...receiverLink,
          exchange: (op) =>
            op._tag === "complete" ? Effect.fail(temporary()) : receiverLink.exchange(op),
        }),
      );
      expect(yield* n.mail(dest.ledger)).toHaveLength(2);
      yield* to.sync(yield* n.open(dest));
      yield* from.sync(yield* n.open(source));
      const receipt = yield* n.accepted(from, local);
      expect(yield* send(value)).toEqual(receipt);
      expect(yield* n.mail(dest.ledger)).toHaveLength(2);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P5 a signed removal stops just that computer on its live link and on return",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { members, checked, command, host, first, second, a, b, left, right, project } =
        yield* chain(draw);
      yield* submit(members, checked, command);
      const pair = yield* join(host, first, second);
      const [p, signer, other, home, survivor, peer] = draw.order
        ? ([first, a, b, left, right, pair.b] as const)
        : ([second, b, a, right, left, pair.a] as const);
      const open = Effect.fnUntraced(function* (device: typeof left) {
        const prepared = yield* device.home.saved;
        return yield* connect(yield* wire(host), prepared, yield* device.home.signer(prepared));
      });
      const link = yield* open(home);
      const live = yield* open(survivor);
      const revoke = Change.Revoked.make({ project, key: p.key });
      const valid = encoded(yield* Signed.make(revoke, signer));
      for (const bad of [
        "unsigned",
        encoded(yield* Signed.make(revoke, other)),
        encoded(yield* Signed.make({ ...revoke, project: ProjectId.make("other") }, signer)),
        encoded(yield* Signed.make({ ...revoke, key: peer.sender.key }, signer)),
      ])
        yield* Effect.flip(removal(members, p, bad));
      yield* removal(members, p, valid);
      const to = { name: target.name, room: target.room, computer: place, id: id() };
      const denied = yield* link.exchange({
        _tag: "route",
        owner: { _tag: "personal", ...peer },
        request: { to, local: delivery("r" + draw.word), message: "edit" },
      });
      expect(denied._tag).toBe("failed");
      expect((yield* link.exchange({ _tag: "receive" }))._tag).toBe("failed");
      yield* Effect.flip(open(home));
      yield* Effect.flip(host.register(p));
      yield* Effect.flip(join(host, first, second));
      expect((yield* live.exchange({ _tag: "receive" }))._tag).toBe("deliver");
      expect(yield* host.current(peer.sender.key)).toEqual(peer);
      expect(yield* read(home.ledger, "os/answers")).toHaveLength(0);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P7 the project opens again after removals: a removed computer keeps its saved binding and no access, and the rest sign in",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* chain(draw);
      const { members, checked, command, host, first, second, a, b, left, right, project } = w;
      yield* submit(members, checked, command);
      const bindings = yield* join(host, first, second);
      const one = { p: first, signer: a, home: left, binding: bindings.a };
      const two = { p: second, signer: b, home: right, binding: bindings.b };
      const [gone, stays] = draw.order ? [one, two] : [two, one];
      const enter = Effect.fnUntraced(function* (on: typeof host, { home }: typeof one) {
        const prepared = yield* home.home.saved;
        return yield* connect(yield* wire(on), prepared, yield* home.home.signer(prepared));
      });
      const remove = Effect.fnUntraced(function* ({ p, signer }: typeof one) {
        const change = Change.Revoked.make({ project, key: p.key });
        yield* removal(members, p, encoded(yield* Signed.make(change, signer)));
      });
      const prior = { members, bindings };
      // Nobody is removed yet, so a wrong saved binding is never taken.
      const none = yield* w.open();
      expect(yield* join(none, first, second, prior)).toEqual(bindings);
      const wrong = yield* Effect.result(
        join(none, first, second, { members, bindings: { ...bindings, a: bindings.b } }),
      );

      yield* remove(gone);
      const again = yield* w.open();
      expect(yield* join(again, first, second, prior)).toEqual(bindings);
      const side = draw.order ? "a" : "b";
      for (const patch of [
        { issuer: id() },
        { root: id() },
        { project: ProjectId.make("other") },
        { grant: stays.p.grant },
        { sender: { ...gone.binding.sender, key: w.sheet } },
        { sender: { ...gone.binding.sender, actsFor: stays.p.human } },
      ])
        yield* Effect.flip(
          join(again, first, second, {
            members,
            bindings: { ...bindings, [side]: { ...gone.binding, ...patch } },
          }),
        );
      yield* Effect.flip(enter(again, gone));
      yield* Effect.flip(again.current(gone.p.key));
      const live = yield* enter(again, stays);
      expect((yield* live.exchange({ _tag: "receive" }))._tag).toBe("deliver");

      yield* remove(stays);
      const empty = yield* w.open();
      expect(yield* join(empty, first, second, prior)).toEqual(bindings);
      for (const each of [gone, stays]) yield* Effect.flip(enter(empty, each));
      expect(wrong._tag).toBe("Failure");
    }).pipe(Effect.scoped),
  depth,
);
// Plants: take each of the checks on the program, the place and the life out of `start`.
it.effect.prop(
  "P8 a computer lets in only the live registration of its own receiver, whatever the runner answers",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const saved = id();
      const pid = Process.Pid.make(id());
      const { name, room } = target;
      const died = { _tag: "exited", pid, reason: { _tag: "defect", class: "Error" } };
      const enter = Effect.fnUntraced(function* (
        change: { readonly program?: string; readonly place?: string },
        ...later: readonly (typeof died)[]
      ) {
        const ledger = yield* Ledger.pipe(Effect.provide(Memory.layer()));
        const starting = {
          _tag: "starting",
          process: name,
          id: saved,
          request: JSON.stringify(["app", "start" + draw.id]),
          program: "remember",
          place: "personal",
          journal: name + "#" + saved,
          shutdown: 5000,
          room,
          ...change,
        };
        const { process, program, place, journal } = starting;
        const ready = { _tag: "started", id: saved, pid, process, program, place, journal };
        for (const { _tag: type, ...body } of [starting, ready, ...later])
          yield* ledger.append(ProcessLedger.streamOf(name), EntryId.make(id()), {
            type,
            body: { _tag: type, ...body },
          });
        const runner = { start: () => Effect.succeed({ _tag: "started", id: saved, pid }) };
        return yield* start(runner as never, ledger).pipe(
          Effect.provideService(Door, Door.of({ check: () => Effect.die("not asked") })),
        );
      });
      const self = { name, room, computer: Process.Place.make("personal"), id: saved };
      expect(yield* enter({})).toEqual(self);
      for (const [what, wrong] of [
        ["its program", enter({ program: "other" + draw.word })],
        ["its place", enter({ place: "other" + draw.word })],
        ["its life", enter({}, died)],
      ] as const)
        expect((yield* Effect.exit(wrong))._tag, what).toBe("Failure");
    }),
  depth,
);
it("type: signing, starting, sending and installation require their capabilities", () => {
  expectTypeOf<Effect.Services<ReturnType<typeof invite>>>().toEqualTypeOf<Device>();
  expectTypeOf<Effect.Services<ReturnType<typeof start>>>().toEqualTypeOf<Door>();
  expectTypeOf<Effect.Services<ReturnType<typeof dispatch>>>().toEqualTypeOf<SendDoor>();
  expectTypeOf<Effect.Services<ReturnType<typeof receiver>>>().toEqualTypeOf<Scope.Scope>();
});
