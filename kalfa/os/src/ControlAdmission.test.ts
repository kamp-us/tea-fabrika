import { expect, it } from "@effect/vitest";
import { AgentId, ProjectId, type Sender } from "@kalfa/identity";
import { EntryId, type NewEntry, type Transaction } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Result } from "effect";

import { decisions, denied, evidence, lab, signals } from "./Control.test-support.ts";
import type { ControlRules } from "./index.ts";
import { id, read, wrap } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { provider } from "./Writers.ts";

const admission = {
  _tag: "AdmissionRefused",
  admission: "@kalfa/program/ledger/ProcessLedger.ExitAdmission",
};
const key = () => EntryId.make(crypto.randomUUID());

it.effect.prop(
  "X3 both checks bind every current sender, target, action and confirmation",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const { ledger, book, guest, host, project, computer: place, install, request } = f;
      const agent = yield* f.summon;
      const chain = [guest, host, agent] as const;
      const to = yield* f.start();
      let { act } = yield* install(chain);
      for (const action of ["stop", "kill"] as const) {
        const ask = request(to, action);
        book.approve({ ...ask, confirmation: "different" }, chain);
        expect(yield* act(ask)).toEqual(denied);
        for (const patch of [
          { room: "root" },
          { computer: Process.Place.make("elsewhere") },
          { pid: Process.Pid.make("other") },
          { id: id() },
        ]) {
          const stale = request({ ...to, ...patch }, action);
          book.approve(stale, chain);
          expect((yield* act(stale))._tag).toBe("refused");
        }
        for (const bad of [
          [host, host, agent],
          [guest, guest, agent],
          [guest, agent, host],
          [guest, host],
        ] as const) {
          const changed = request(to, action);
          book.approve(changed, bad);
          expect(yield* act(changed)).toEqual(denied);
        }
        for (const scope of ["private", "shared", "unknown"]) {
          const next = yield* install(
            chain,
            ledger,
            f.root,
            { project, place },
            {
              ...book.authority,
              // @ts-expect-error -- reject an invalid host answer at runtime too
              verify: () => Result.succeed({ ...evidence, scope }),
            },
          );
          expect(yield* next.act(request(to, action))).toEqual(denied);
        }
        const active = yield* install(chain);
        act = active.act;
        const valid = request(to, action);
        book.approve(valid, chain);
        const before = book.checks;
        expect((yield* active.act(valid))._tag).toBe("accepted");
        expect(book.checks - before).toBe(2);
        const signal = (yield* read(ledger, signals)).at(-1);
        expect(signal).toMatchObject({
          type: "exit",
          body: {
            process: to.name,
            pid: to.pid,
            id: to.id,
            signal: action === "stop" ? "shutdown" : "kill",
          },
          metadata: {
            signal: { _tag: "app" },
            writer: { _tag: "runner" },
            identity: { _tag: "stamped", senders: chain },
          },
        });
        const broken: ReadonlyArray<readonly [Sender, ...Sender[]]> = [
          [{ ...guest, actsFor: host.actsFor }, host, agent],
          [guest, { ...host, actsFor: guest.actsFor }, agent],
          [guest, host, { ...agent, id: AgentId.make("gone") }],
          [guest, host, { ...agent, actsFor: host.actsFor }],
        ];
        for (const bad of broken)
          expect((yield* Effect.flip((yield* install(bad)).act(valid))).reason).toBe(
            "unauthenticated",
          );
        const wrong = yield* install(chain, ledger, f.root, {
          project: ProjectId.make("other"),
          place,
        });
        expect((yield* Effect.flip(wrong.act(valid))).reason).toBe("unauthenticated");
      }
      expect(yield* read(ledger, signals)).toHaveLength(2);
      yield* f.revoke;
      expect((yield* Effect.flip(act(request(to)))).reason).toBe("unauthenticated");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "X4 use bounds project, owning room, grouped roles and individual grants for each sender",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const { book, guest, host, room, me, them, add, request, grant } = f;
      const agent = yield* f.summon;
      const subject = "agent:" + encodeURIComponent(agent.id);
      const chain = [host, guest, agent] as const;
      const { act } = yield* f.install(chain);
      const child = room + "child";
      yield* add("public", room, room, "own");
      yield* add(room, child, child);
      yield* f.setup(room);
      for (const role of ["role:a", "role:b"]) {
        yield* f.fact(role, "owner", me, "First");
        yield* f.fact(role, "member", them);
        yield* f.fact(role, "agentMember", subject);
      }
      yield* grant(room, "user");
      yield* grant(room, "reader");
      yield* grant(room, "agentUser", subject);
      yield* grant(room, "agentReader", subject);
      const to = yield* f.start(child);
      const exercise = Effect.fnUntraced(function* (rules: ControlRules, pass: boolean) {
        for (const action of ["stop", "kill"] as const) {
          book.set((effective, requested) =>
            effective === room && requested === action
              ? rules
              : { project: pass ? "deny" : "allow" },
          );
          const ask = request(to, action);
          book.approve(ask, chain);
          expect((yield* act(ask))._tag).toBe(pass ? "accepted" : "refused");
        }
      });
      yield* exercise({}, true);
      yield* exercise({ project: "deny", everyone: "neutral" }, false);
      yield* exercise({ project: "deny", everyone: "allow" }, true);
      yield* exercise({ project: "allow", everyone: "deny" }, false);
      const roles = new Map([
        ["role:a", "allow"],
        ["role:b", "deny"],
      ] as const);
      const individuals = new Map([[me, "allow"]] as const);
      yield* exercise({ everyone: "deny", roles, individuals }, true);
      for (const who of [me, them, subject])
        yield* exercise({ roles, individuals: new Map([[who, "deny"]]) }, false);
      yield* f.fact("role:a", "member", them, "Delete");
      yield* exercise({ roles }, false);
      yield* exercise({ roles, individuals: new Map([[them, "allow"]]) }, true);
      yield* grant(room, "user", them, "Delete");
      yield* exercise(
        {
          individuals: new Map([
            [them, "allow"],
            [subject, "allow"],
          ]),
        },
        false,
      );
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "X5 the guard prevents writes and bypass or revocation refuses the whole draft",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const { ledger, book, room, guest, host, project, computer: place, request, install } = f;
      yield* f.add("public", room, room, "own");
      yield* f.setup(room);
      yield* f.grant(room, "reader");
      yield* f.grant(room, "user");
      const to = yield* f.start(room);
      const ask = request(to);
      book.approve(ask, [guest]);
      const body = { _tag: "exit", pid: to.pid, id: to.id, process: to.name, signal: "shutdown" };
      const msg: NewEntry = {
        type: "exit",
        body,
        metadata: {
          signal: { _tag: "app" },
          identity: { _tag: "stamped", senders: [host] },
          writer: { _tag: "runner" },
        },
      };
      const closed = yield* provider([], [guest]);
      expect(yield* Effect.flip(closed.runner.append(signals, key(), msg))).toMatchObject(
        admission,
      );
      expect(yield* Effect.flip(f.client.append(decisions, key(), msg))).toMatchObject({
        _tag: "AdmissionRefused",
      });
      for (const path of [f.client, f.runner]) {
        expect(yield* Effect.flip(path.append(signals, key(), msg))).toMatchObject(admission);
        const draft = path.transaction((tx) => {
          tx.append("side", key(), msg);
          Result.try(() => tx.append(signals, key(), msg));
          tx.append("side", key(), msg);
        });
        expect(yield* Effect.flip(draft)).toMatchObject(admission);
        expect(yield* read(ledger, "side")).toHaveLength(0);
      }
      let attempts = 0;
      const intercept = (before: (tx: Transaction, entry: NewEntry) => NewEntry) =>
        wrap(ledger, (tx) => ({
          ...tx,
          append: (stream, id, entry) => {
            if (stream !== signals) return tx.append(stream, id, entry);
            attempts++;
            return tx.append(stream, id, before(tx, entry));
          },
        }));
      book.set({ project: "deny" });
      const guarded = yield* install(
        [guest],
        intercept((_, entry) => entry),
      );
      expect(yield* guarded.act(ask)).toEqual(denied);
      expect(attempts).toBe(0);
      book.set({});
      expect(yield* guarded.act(ask)).toEqual(denied);
      const current = request(to);
      book.approve(current, [guest]);
      for (const change of [
        { identity: { _tag: "stamped", senders: [host] } },
        { writer: { _tag: "client" } },
        { signal: { _tag: "process", name: to.name, pid: to.pid, id: to.id } },
        { control: {} },
      ]) {
        const changed = yield* install(
          [guest],
          intercept((_, entry) => ({ ...entry, metadata: { ...entry.metadata, ...change } })),
        );
        expect(yield* changed.act(current)).toEqual(denied);
      }
      const changed = yield* install(
        [guest],
        intercept((_, entry) => ({ ...entry, body: { ...body, signal: "kill" } })),
      );
      expect(yield* changed.act(current)).toEqual(denied);
      // Capture the fully formed proposal without letting it reach the Ledger.
      const captured: { id: EntryId; entry: NewEntry }[] = [];
      const held = yield* install(
        [guest],
        wrap(ledger, (tx) => ({
          ...tx,
          append: (s, id, entry) => {
            if (s === signals) {
              captured.push({ id, entry });
              throw new Error("offline");
            }
            return tx.append(s, id, entry);
          },
        })),
      );
      expect((yield* Effect.flip(held.act(current))).reason).toBe("unavailable");
      const [proposal] = captured;
      if (!proposal) return yield* Effect.die("no proposal");
      book.set({ project: "deny" });
      expect(
        yield* Effect.flip(held.runner.append(signals, proposal.id, proposal.entry)),
      ).toMatchObject(admission);
      expect(
        yield* Effect.flip(held.client.append(signals, proposal.id, proposal.entry)),
      ).toMatchObject(admission);
      book.set({});
      expect(
        yield* Effect.flip(held.client.append(signals, proposal.id, proposal.entry)),
      ).toMatchObject(admission);
      const before = yield* read(ledger, Permissions.STREAM);
      const last = before.at(-1);
      if (!last) return yield* Effect.die("no grant");
      const revoked = yield* install(
        [guest],
        intercept((tx, entry) => {
          Result.getOrThrow(
            tx.append(Permissions.STREAM, key(), {
              type: "Delete",
              metadata: last.metadata,
              body: last.body,
            }),
          );
          return entry;
        }),
      );
      expect(yield* revoked.act(current)).toEqual(denied);
      expect(yield* read(ledger, Permissions.STREAM)).toEqual(before);
      expect(yield* read(ledger, signals)).toEqual([]);
      expect(yield* read(ledger, decisions)).toHaveLength(1);
      for (const field of ["policy", "effects", "proof"]) {
        let calls = 0;
        const stale = yield* install(
          [guest],
          ledger,
          f.root,
          { project, place },
          {
            ...book.authority,
            verify: () =>
              Result.succeed(++calls === 1 ? evidence : { ...evidence, [field]: "changed" }),
          },
        );
        expect(yield* stale.act(current)).toEqual(denied);
        expect(yield* read(ledger, signals)).toEqual([]);
        expect(yield* read(ledger, decisions)).toHaveLength(1);
      }
      const later = yield* install();
      expect((yield* later.act(current))._tag).toBe("accepted");
      const [one] = yield* read(ledger, signals);
      if (!one) return yield* Effect.die("no signal");
      const direct = { type: one.type, body: one.body, metadata: one.metadata };
      expect(yield* f.runner.append(signals, one.id, direct)).toMatchObject({
        position: one.position,
      });
      expect(
        (yield* Effect.flip(f.runner.append(signals, one.id, { ...direct, body: null })))._tag,
      ).toBe("IdReused");
      book.set({ project: "deny" });
      expect(yield* Effect.flip(f.runner.append(signals, key(), direct))).toMatchObject(admission);
      expect(ProcessLedger.ExitAdmission.key).toBe(admission.admission);
    }).pipe(Effect.scoped),
  depth,
);
