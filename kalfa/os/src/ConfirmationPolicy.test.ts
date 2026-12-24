import { createHash, generateKeyPairSync, sign } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { Change, PasskeyId, Signed } from "@kalfa/identity";
import { STREAM } from "@kalfa/identity/ledger";
import { child, type Entry, EntryId, EntryName, Ledger, Position } from "@kalfa/ledger";
import { Deferred, Effect, Fiber, Schema } from "effect";

import { actions, job, line } from "./Confirmation.test-support.ts";
import type { Link } from "./Connection.ts";
import { denied, signals } from "./Control.test-support.ts";
import { controls } from "./Control.ts";
import { projectHost } from "./Gateway.ts";
import { type ControlAuthority } from "./index.ts";
import { delivery } from "./node.test-support.ts";
import { lab, nameOf } from "./Pause.test-support.ts";
import { interrupt } from "./Posts.test-support.ts";
import { connected } from "./ProjectConnection.ts";
import { everyPlace, interposed } from "./Removal.test-support.ts";
import { network, register } from "./Routing.test-support.ts";
import { Operation } from "./RoutingLedger.ts";
import { id, read, wrap } from "./Send.test-support.ts";
import { enter, key, screen, type } from "./Terminal.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

it.effect.prop(
  "F5 a passkey verifies the checked selection and its human before one use",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const { to } = yield* f.fake();
      const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
      const key = PasskeyId.make(
        "es256:" +
          publicKey.export({ type: "spki", format: "der" }).subarray(-65).toString("base64url"),
      );
      const credential = Buffer.from("test" + draw.word).toString("base64url");
      yield* f.members.submit(
        yield* Signed.make(
          Change.Granted.make({
            project: f.project,
            key,
            kind: "passkey",
            passkey: { credential, backupEligible: false, backedUp: false },
          }),
          f.other,
        ),
      );
      const origin = "https://project.example";
      const rpId = "project.example";
      const hash = (value: string | Buffer) => createHash("sha256").update(value).digest();
      const auth = Buffer.concat([hash(rpId), Buffer.from([5, 0, 0, 0, 1])]);
      let calls = 0;
      let policy = 0;
      for (const scenario of [
        "missing",
        "holder",
        "origin",
        "challenge",
        "human",
        "change",
        "valid",
      ]) {
        const authority: ControlAuthority = {
          ...f.book.authority,
          confirmation: () => ({
            _tag: "passkey",
            revision: "policy-" + draw.id + "-" + policy,
            human: scenario === "human" ? f.owner : f.member,
            policy: {
              origin,
              rpId,
              holders: scenario === "holder" ? { _tag: "only", keys: [] } : { _tag: "open" },
            },
          }),
          prove: (challenge) =>
            Effect.sync(() => {
              calls++;
              if (scenario === "change") policy++;
              if (scenario === "missing") return;
              const client = Buffer.from(
                JSON.stringify({
                  type: "webauthn.get",
                  origin: scenario === "origin" ? origin + ".invalid" : origin,
                  challenge: Buffer.from(
                    scenario === "challenge" ? new Uint8Array(32) : challenge,
                  ).toString("base64url"),
                  crossOrigin: false,
                }),
              );
              return {
                credential,
                clientDataJSON: client.toString("base64url"),
                authenticatorData: auth.toString("base64url"),
                signature: sign("sha256", Buffer.concat([auth, hash(client)]), privateKey).toString(
                  "base64url",
                ),
              };
            }),
        };
        const install = yield* controls(
          { project: f.project, place: f.computer },
          [f.guest],
          authority,
        );
        const send = install.forRunner(f.runner, f.root);
        const request = job(to, draw.order ? "kill" : "stop", id());
        const result = yield* send(line(request), "exec", request);
        if (scenario === "change") {
          expect(result).toMatchObject({
            _tag: "confirmationRequired",
            question: { id: expect.any(String) },
          });
          expect(yield* send(line(request), "exec", request)).toEqual(result);
          expect(yield* read(f.ledger, signals)).toHaveLength(0);
        } else if (scenario === "valid") {
          expect(result._tag).toBe("ending");
          const count = calls;
          expect(yield* send(line(request), "exec", request)).toEqual(result);
          expect(calls).toBe(count);
        } else expect(result).toEqual(denied);
      }
      expect(yield* read(f.ledger, signals)).toHaveLength(1);
      for (const stream of ["os/controls", "os/endings", "os/confirmations", signals])
        expect(JSON.stringify(yield* read(f.ledger, stream))).not.toContain(credential);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F11 only stop requests withdrawal and stale or private risks cannot be accepted silently",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      yield* f.add("public", f.room, f.name, "own");
      yield* f.setup(f.room);
      for (const action of actions) {
        const { to } = yield* f.fake(nameOf(action + "job"));
        let revision = 1;
        const privateHead = "hidden-" + draw.word;
        const authority: ControlAuthority = {
          ...f.book.authority,
          outside: () => [
            {
              _tag: "queue",
              id: "q",
              revision: String(revision),
              room: f.room,
              change: "secret",
              head: privateHead,
              state: "queued",
            },
            {
              _tag: "turn",
              id: "turn",
              revision: String(revision),
              room: "public",
              payer: "payer",
              active: true,
              amount: revision === 1 ? null : revision === 2 ? draw.word : 42,
            },
            {
              _tag: "queue",
              id: "visible",
              room: "public",
              change: "change",
              head: "new-head",
              state: revision === 3 ? "unknown" : revision > 3 ? "merged" : "queued",
              revision: String(revision),
            },
            { _tag: "handoff", id: "admitted", revision: "1", room: "public" },
            { _tag: "handoff", id: "another", revision: "1", room: "public" },
          ],
        };
        const driver = yield* controls(
          { project: f.project, place: f.computer },
          [f.guest],
          authority,
        );
        const send = driver.forRunner(f.runner, f.root);
        const ask = job(to, action, id(), { _tag: "ask" });
        const preview = yield* send(line(ask), "prompt", ask);
        expect(preview._tag).toBe("confirmationRequired");
        expect(JSON.stringify(preview)).not.toContain(privateHead);
        // A line shows seven characters of a commit, so the hidden change is looked for as well.
        expect(JSON.stringify(preview)).not.toMatch(/secret|hidden-/u);
        // A charge nobody reported is not a charge of nothing. A kill cannot take a queued change back.
        expect(preview).toMatchObject({
          question: {
            details: expect.arrayContaining([
              "Turn turn · payer · not reported · a later charge is possible",
              "Change change (new-hea) is queued.",
              (action === "stop" ? "Stop tries to take it out." : "Kill leaves it there.") +
                " It may still merge.",
              "Admitted work may continue.",
              expect.stringMatching(
                action === "kill"
                  ? /^Kill ends the job immediately\. All/u
                  : /^All owned work ends/u,
              ),
            ]),
          },
        });
        // However many there are, one line says it, so a long job's question still fits a screen.
        expect(JSON.stringify(preview).split("Admitted work may continue.")).toHaveLength(2);
        revision++;
        const yes = job(to, action, id());
        const changed = yield* send(line(yes), "exec", yes);
        expect(changed._tag).toBe("confirmationRequired");
        expect(changed).not.toEqual(preview);
        expect(JSON.stringify(changed)).not.toMatch(/secret|hidden-/u);
        const next = job(to, action, id());
        const accepted = yield* send(line(next), "prompt", next);
        expect(accepted._tag).toBe("ending");
        expect((yield* read(f.ledger, "os/endings")).at(-1)?.body).toMatchObject({
          withdraw: action === "stop" ? ["q", "visible"] : [],
        });
        revision++;
        const uncertain = yield* send(line(next), "prompt", next);
        expect(uncertain).toMatchObject({ _tag: "ending", actor: f.guest.actsFor });
        expect(uncertain).toMatchObject({
          risks: expect.arrayContaining([
            "Can't tell if change change (new-hea) is queued. It may still merge.",
          ]),
        });
        expect(JSON.stringify(uncertain)).toContain("42");
        revision++;
        const late = JSON.stringify(yield* send(line(next), "prompt", next));
        expect(late).toContain(
          action === "stop"
            ? "Change change (new-hea) merged first."
            : "Change change (new-hea) merged.",
        );
        expect(late).not.toMatch(/secret|hidden-/u);
        const host = yield* controls(
          { project: f.project, place: f.computer },
          [f.host],
          authority,
        );
        yield* (yield* f.browser([f.host])).check(f.room, "read");
        const risks = yield* f.ledger.transaction((tx) => host.consequences(tx).risks(to.id));
        expect(risks).toContain(
          `Change secret (hidden-) is queued. ${action === "stop" ? "Stop tries to take it out." : "Kill leaves it there."} It may still merge.`,
        );
        expect(JSON.stringify(risks)).toContain("(new-hea) merged");
      }
    }).pipe(Effect.scoped),
  depth,
);

const projectJob = Effect.fnUntraced(function* (
  draw: Parameters<typeof network>[0],
  restricted = false,
) {
  const n = yield* network(draw);
  const { f } = n;
  const path = restricted ? f.path : "/public";
  if (restricted) {
    yield* f.add("public", f.room, path.slice(8), "own");
    yield* f.setup(f.room);
    yield* f.grant(f.room, "reader");
    yield* f.grant(f.room, "user");
  }
  // Replace the raw adapter fixture with a real root-owned registration.
  yield* n.f.fact({ _tag: "released", process: n.f.name, id: n.third.to.id });
  const { registration, pid } = yield* register(n, restricted ? f.room : "public");
  const link = yield* n.open(n.a);
  const prompt = id();
  const source = (draw.order ? "kill" : "stop") + " @" + n.f.name;
  const query = {
    _tag: "prepareControl",
    pin: yield* n.A.remote(link).posts.open(path),
    path,
    source,
    prompt,
    local: delivery("q"),
    entry: "prompt",
  } as const;
  return { n, registration, pid, link, query, prompt, source };
});

it.effect.prop(
  "F12 an authenticated exchange reparses the control and retains the device on reconnect",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { n, link, query, prompt, source } = yield* projectJob(draw);
      const answer = yield* link.exchange(query);
      expect(answer).toMatchObject({
        _tag: "controlReply",
        reply: { _tag: "confirmationRequired" },
      });
      expect(yield* (yield* n.open(n.a)).exchange(query)).toEqual(answer);
      const retry = { ...query, local: delivery("yes"), source: source + " --yes" };
      const prepared = yield* link.exchange(retry);
      expect(prepared._tag).toBe("controlPrepared");
      if (prepared._tag !== "controlPrepared") return yield* Effect.die("missing preparation");
      const decide = { _tag: "decideControl", reference: prepared.reference } as const;
      expect((yield* (yield* n.open(n.b)).exchange(decide))._tag).toBe("failed");
      const probe = { ...decide, _tag: "readControl" } as const;
      expect(yield* link.exchange(probe)).toEqual(prepared);
      expect(yield* read(n.f.ledger, signals)).toHaveLength(0);
      const interrupted = interrupt(link, "decideControl", draw.order);
      const client = n.A.remote(interrupted.link);
      const local = delivery("lost");
      const transfer = yield* client.prepare(
        prompt,
        query.path,
        { entry: "prompt", source: retry.source, id: local, choices: [] },
        query.pin,
      );
      if (transfer._tag !== "dispatch") return yield* Effect.die("missing dispatch");
      const { routed } = Schema.decodeUnknownSync(Schema.Struct({ routed: Schema.Json }))(
        transfer.request,
      );
      expect(yield* client.admit(local, routed)).toEqual({ _tag: "pending" });
      const connected = interrupt(yield* n.open(n.a), "complete", false);
      yield* n.A.sync(connected.link);
      expect(connected.sent.find((o) => o._tag === "readControl")).toBeDefined();
      expect(connected.sent.some((o) => o._tag === "decideControl")).toBe(!draw.order);
      const result = yield* link.exchange(decide);
      expect(result).toMatchObject({ _tag: "controlReply", reply: { _tag: "ending" } });
      expect(yield* (yield* n.open(n.a)).exchange(decide)).toEqual(result);
      expect((yield* read(n.f.ledger, signals))[0]?.metadata.identity).toMatchObject({
        senders: [n.left.sender],
      });
    }).pipe(Effect.scoped),
  depth,
);

const outgoing = "os/outgoing-controls";
type ProjectJob = Effect.Success<ReturnType<typeof projectJob>>;
const prepareYes = Effect.fnUntraced(function* (
  { n, query, prompt, source }: ProjectJob,
  link: Link,
  local = delivery("check"),
) {
  const client = n.A.remote(link);
  const request = yield* client.prepare(
    prompt,
    query.path,
    {
      entry: "prompt",
      source: source + " --yes",
      id: local,
      choices: [],
    },
    query.pin,
  );
  if (request._tag !== "dispatch") return yield* Effect.die("missing dispatch");
  const { routed } = Schema.decodeUnknownSync(Schema.Struct({ routed: Schema.Json }))(
    request.request,
  );
  return client.admit(local, routed);
});

// Plant: drop the check of the laptop in `Read.ts` and the one that runs when a row is saved. Two separate checks hold this, so one fault alone stays green.
it.effect.prop(
  "F26 a laptop removed while its yes is on the way ends the job whole or not at all, and never after its removal",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const seen = new Set<number>();
      yield* everyPlace((at) =>
        Effect.gen(function* () {
          const { n, query, registration, source } = yield* projectJob(draw);
          const { f, left } = n;
          const revoked = Change.Revoked.make({ project: f.project, key: left.sender.key });
          const step = interposed(f.ledger, at, f.submit(revoked, f.other));
          const computer = { project: f.project, place: f.computer };
          // The right to end a job is installed for the store's own read, so that one stays.
          const ledger = Ledger.of({ ...step.ledger, read: f.ledger.read });
          const host = yield* projectHost(ledger, computer, f.root, f.programs);
          const asked = yield* host.exchange(left, { ...query, source: source + " --yes" });
          if (asked._tag !== "controlPrepared") return yield* Effect.die("missing reference");
          const yes = { _tag: "decideControl", reference: asked.reference } as const;
          step.arm();
          const answer = yield* host.exchange(left, yes);
          const past = step.past();
          yield* step.finish;
          const again = yield* host.exchange(left, yes);
          expect(again, "place " + at).toMatchObject({ _tag: "failed" });
          const out = (yield* read(f.ledger, STREAM)).at(-1)!.position;
          const ended = yield* read(f.ledger, "os/endings");
          const sent = yield* read(f.ledger, signals);
          expect(sent, "place " + at).toHaveLength(ended.length);
          for (const row of [...ended, ...sent]) expect(row.position).toBeLessThan(out);
          if (ended.length) expect(ended.map((row) => row.id)).toEqual([registration]);
          else expect(JSON.stringify(answer), "place " + at).not.toContain("ending");
          seen.add(ended.length);
          return past;
        }).pipe(Effect.scoped),
      );
      // The removal came both before the end was saved and after it.
      expect([...seen].sort()).toEqual([0, 1]);
    }),
  depth,
);

// Plants: leave the journal out of what is compared, and work that is new goes unseen. Compare every entry, and a timer asks again.
it.effect.prop(
  "F28 a question asks again when its job worked on something new, and not when the job only woke by its own timer",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const own: Schema.JsonObject[] = [
        { _tag: "message", msg: { _tag: "fired", ref: "t" } },
        { _tag: "message", msg: { _tag: "answered", id: "timer:t", use: 1 } },
        { _tag: "message", msg: { _tag: "step_ok", cmd: { id: "timer:t" } } },
        { _tag: "applied", sourceId: "t" },
      ];
      const fresh: Schema.JsonObject[] = [
        { _tag: "message", msg: { _tag: "input", id: "mail" } },
        { _tag: "message", msg: { _tag: "answered", id: "mail", use: 1 } },
        { _tag: "message", msg: { _tag: "step_ok", cmd: { id: "mail" } } },
      ];
      for (const record of [...own, ...fresh]) {
        const { n, link, query, registration, source } = yield* projectJob(draw);
        const asked = yield* link.exchange(query);
        expect(asked).toMatchObject({ reply: { _tag: "confirmationRequired" } });
        yield* n.f.runner.append("journal/" + n.f.name + "#" + registration, EntryId.make("next"), {
          type: "record",
          body: { record },
        });
        const yes = { ...query, source: source + " --yes", local: delivery("yes") };
        const kept = yield* link.exchange(yes);
        const reply =
          kept._tag === "controlPrepared"
            ? yield* link.exchange({ _tag: "decideControl", reference: kept.reference })
            : kept;
        expect(reply, JSON.stringify(record)).toMatchObject({
          reply: { _tag: own.includes(record) ? "ending" : "confirmationRequired" },
        });
      }
    }).pipe(Effect.scoped),
  depth,
);

const hold = Effect.fnUntraced(function* (link: Link, tag: "decideControl" | "readControl") {
  const ready = yield* Deferred.make<void>();
  const release = yield* Deferred.make<void>();
  const exchange = (op: Operation) =>
    link
      .exchange(op)
      .pipe(
        Effect.tap(() =>
          Operation.isAnyOf([tag])(op)
            ? Deferred.succeed(ready, undefined).pipe(Effect.andThen(Deferred.await(release)))
            : Effect.void,
        ),
      );
  return {
    link: { ...link, exchange },
    ready: Deferred.await(ready),
    release: Deferred.succeed(release, undefined),
  };
});

const race = Effect.fnUntraced(function* (draw: Parameters<typeof network>[0], late: boolean) {
  const job = yield* projectJob(draw);
  const { n, registration, link, source } = job;
  const decision = yield* hold(link, "decideControl");
  const admit = yield* prepareYes(job, decision.link);
  yield* n.send(n.A, n.project, { ...n.third.to, id: registration }, n.local);
  yield* n.A.sync(link);
  yield* n.accepted(n.A, n.local);
  const reader = yield* hold(yield* n.open(n.a), "readControl");
  const foreground = yield* Effect.forkScoped(admit);
  yield* decision.ready;
  const background = yield* Effect.forkScoped(n.A.sync(reader.link));
  yield* reader.ready;
  const finish = decision.release.pipe(Effect.andThen(Fiber.join(foreground)));
  const offer = reader.release.pipe(Effect.andThen(Fiber.join(background)));
  if (!late) yield* offer;
  expect(yield* finish).toMatchObject({
    _tag: "confirmationRequired",
    question: { id: expect.any(String), line: source + " --yes" },
  });
  if (late) yield* offer;
  expect((yield* read(n.a.ledger, outgoing)).map((row) => row.type)).toEqual(
    late ? ["control", "finished", "offered"] : ["control", "offered", "finished"],
  );
  return job;
});

for (const action of actions)
  it.effect.prop(
    `F22 a finished ${action} question stays closed in either reply order after reconnect`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        for (const late of [true, false]) {
          const { n, query, link } = yield* race({ ...draw, order: action === "kill" }, late);
          for (const connection of [link, yield* n.open(n.a)]) {
            const trace = interrupt(connection, "complete", false);
            const client = connected(n.make(n.a.ledger, n.left, [n.one.to]), trace.link);
            yield* client.sync;
            yield* client.sync;
            expect(yield* client.remote.confirmations!(query.pin)).toEqual([]);
            yield* client.remote.notices!(query.pin);
            expect(trace.sent.filter(Operation.isAnyOf(["readControl", "decideControl"]))).toEqual(
              [],
            );
          }
          expect(yield* read(n.f.ledger, signals)).toEqual([]);
        }
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "F21 a reconnected sender reads its own result and the project reply to a lost confirmation",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const job = yield* projectJob(draw);
      const { n, registration, pid, link, query, source } = job;
      const lost = interrupt(link, "decideControl", false);
      const admit = yield* prepareYes(job, lost.link);
      const other = yield* prepareYes(
        { ...job, source: (draw.order ? "stop" : "kill") + " @" + n.f.name },
        link,
        delivery("other"),
      );
      const to = { ...n.third.to, id: registration };
      yield* n.send(n.A, n.project, to, n.local);
      yield* n.A.sync(link);
      yield* n.accepted(n.A, n.local);
      expect((yield* other)._tag).toBe("confirmationRequired");
      if (draw.order) {
        yield* n.f.fact({ _tag: "exited", pid, reason: { _tag: "normal" } });
        yield* n.f.fact({ _tag: "released", process: to.name, id: registration });
      }
      expect(yield* admit).toEqual({ _tag: "pending" });
      const retry = yield* n.open(n.a);
      const reopened = connected(n.A, retry);
      yield* reopened.sync;
      const notices = yield* reopened.remote.notices!(query.pin);
      expect(yield* read(n.f.ledger, signals)).toEqual([]);
      if (draw.order) expect(JSON.stringify(notices)).toContain("No such job");
      else {
        const questions = yield* reopened.remote.confirmations!(query.pin);
        expect(questions).toMatchObject([{ id: expect.any(String), line: source + " --yes" }]);
        expect(
          yield* reopened.remote.confirmations!({
            ...query.pin,
            since: Position.make(query.pin.since + 1),
          }),
        ).toEqual([]);
        const decide = lost.sent.find(Operation.guards.decideControl)!;
        expect(
          yield* retry.exchange({ _tag: "readControl", reference: decide.reference }),
        ).toMatchObject({
          _tag: "controlReply",
          reply: { question: questions[0] },
        });
        const shell = n.f.p.fabsh({ remote: reopened.remote });
        const small = yield* screen(n.f, shell, query.path, true, 3);
        const clearLine = key("c", undefined, true);
        yield* small.send(
          type(source + "  --yes"),
          enter,
          clearLine,
          type(source + " --yes"),
          enter,
        );
        yield* small.end;
        yield* Fiber.join(small.fiber);
        expect(yield* read(n.f.ledger, signals)).toEqual([]);
        expect(small.log.join(" ")).toContain("Enlarge to confirm.");
        yield* reopened.sync;
        const large = yield* screen(n.f, shell, query.path, true, 13);
        if (!large.log.some((row) => row.includes("? Tab"))) yield* large.see("? Tab");
        yield* large.send(key("tab"));
        yield* large.see("> " + source + " --yes");
        yield* large.send(enter);
        yield* large.end;
        yield* Fiber.join(large.fiber);
        expect(yield* read(n.f.ledger, signals)).toHaveLength(1);
        yield* reopened.sync;
        const history = yield* read(n.a.ledger, outgoing);
        expect(history.findLast((row) => row.type === "control")?.body).toMatchObject({
          line: { source: source + " --yes", question: questions[0]!.id },
        });
        const offered = history.find((row) => row.type === "offered");
        expect(offered).toBeDefined();
        expect(
          history.filter((row) => row.type === "finished").map((row) => row.body),
        ).toContainEqual(offered?.body);
        expect(JSON.stringify(yield* reopened.remote.notices!(query.pin))).not.toContain(
          "No such job",
        );
      }
      const result = yield* reopened.result(n.local);
      expect(result).toEqual(draw.order ? { _tag: "untouched" } : undefined);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F23 only matching markers from the same sender can change an outgoing control",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const late of [false, true]) {
        const { n, query, link } = yield* race(draw, late);
        const rows = yield* read(n.a.ledger, outgoing);
        const control = rows[0]!;
        const item = Schema.decodeUnknownSync(
          Schema.Struct({ reference: EntryId, line: Operation.cases.prepareControl }),
        )(control.body);
        const trace = interrupt(yield* n.open(n.b), "complete", false);
        const other = connected(n.make(n.a.ledger, n.right, []), trace.link);
        yield* other.sync;
        expect(yield* other.remote.confirmations!(query.pin)).toEqual([]);
        expect(trace.sent.filter(Operation.isAnyOf(["readControl", "decideControl"]))).toEqual([]);
        const reject = Effect.fnUntraced(function* (row: Entry, patch: Partial<Entry>) {
          const ledger = wrap(n.a.ledger, (tx) => ({
            ...tx,
            read: (...args) => {
              const page = tx.read(...args);
              if (args[0] !== outgoing) return page;
              return {
                ...page,
                entries: page.entries.map((r) => (r.id === row.id ? { ...r, ...patch } : r)),
              };
            },
          }));
          const client = connected(n.make(ledger, n.left, []), link);
          expect(yield* Effect.result(client.sync)).toMatchObject({
            _tag: "Failure",
            failure: { reason: "storage" },
          });
          expect((yield* Effect.flip(client.remote.confirmations!(query.pin))).reason).toBe(
            "unavailable",
          );
        });
        const reference = EntryId.make(id());
        for (const marker of rows.slice(1)) {
          yield* reject(marker, { id: reference });
          yield* reject(marker, {
            type: "unknown",
            id: child(EntryName.make("unknown"), item.reference),
          });
          yield* reject(marker, { body: { ...item, extra: true } });
          yield* reject(marker, {
            body: { ...item, line: { ...item.line, source: query.source } },
          });
          yield* reject(marker, {
            body: { ...item, reference },
            id: child(EntryName.make(marker.type), reference),
          });
        }
        yield* reject(control, { id: reference });
        yield* reject(control, {
          metadata: {
            ...control.metadata,
            identity: { _tag: "stamped", senders: [n.right.sender] },
          },
        });
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F21 the installed editor survives a lost question read and cannot undo into a successor",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const job = yield* projectJob(draw);
      const { n, registration, pid, link, query, source } = job;
      const lost = interrupt(link, "decideControl", false);
      const admit = yield* prepareYes(job, lost.link);
      yield* n.send(n.A, n.project, { ...n.third.to, id: registration }, n.local);
      yield* n.A.sync(link);
      yield* n.accepted(n.A, n.local);
      expect(yield* admit).toEqual({ _tag: "pending" });
      const retry = yield* n.open(n.a);
      const trace = interrupt(retry, "complete", false);
      const cut = interrupt(retry, "readControl", false);
      const failed = yield* Deferred.make<void>();
      let offline = false;
      const reopened = connected(n.A, {
        ...retry,
        exchange: (op) =>
          offline
            ? cut.link.exchange(op).pipe(Effect.tapError(() => Deferred.succeed(failed, undefined)))
            : trace.link.exchange(op),
      });
      yield* reopened.sync;
      const questions = yield* reopened.remote.confirmations!(query.pin);
      const yes = source + " --yes ";
      expect(questions).toMatchObject([{ id: expect.any(String), line: yes.trim() }]);
      const shell = n.f.p.fabsh({ remote: reopened.remote });
      const ui = yield* screen(n.f, shell, query.path, true, 13);
      if (!ui.log.some((row) => row.includes("? Tab"))) yield* ui.see("? Tab");
      offline = true;
      yield* ui.wake();
      yield* Deferred.await(failed);
      yield* ui.send(type("local draft"));
      const frame = yield* ui.see("> local draft");
      expect(frame).not.toContain("? Tab");
      expect(cut.sent.some(Operation.guards.readControl)).toBe(true);
      expect(JSON.stringify(cut.sent)).not.toContain("local draft");
      offline = false;
      yield* ui.wake();
      expect(yield* ui.see("? Tab")).toContain("> local draft");
      yield* ui.latest;
      yield* ui.send(key("c", undefined, true), key("tab"), type(" "), key("tab"));
      yield* ui.see("> " + yes);
      yield* ui.send(...Array.from(yes, () => key("backspace")), type("z"));
      yield* ui.see("> z");
      const partial = yield* screen(n.f, shell, query.path, true, 13);
      if (!partial.log.some((row) => row.includes("? Tab"))) yield* partial.see("? Tab");
      const answer = yes.trim();
      yield* partial.send(key("tab"), key("backspace"));
      yield* partial.see("> " + answer);
      yield* partial.see("> " + answer.slice(0, -1));
      const resolve = yield* prepareYes(job, link, delivery("other-confirm"));
      expect((yield* resolve)._tag).toBe("ending");
      yield* n.f.fact({ _tag: "exited", pid, reason: { _tag: "shutdown" } });
      yield* n.f.fact({ _tag: "released", process: n.f.name, id: registration });
      yield* register(n);
      yield* reopened.sync;
      expect(yield* reopened.remote.confirmations!(query.pin)).toEqual([]);
      yield* partial.wake();
      yield* partial.see("> " + answer.slice(0, -1));
      expect(yield* partial.latest).not.toContain("? Tab");
      yield* partial.send(type("s"), key("tab"));
      yield* partial.see("> " + answer);
      yield* partial.send(...Array.from(answer, () => key("backspace")), type("z"));
      yield* partial.see("> z");
      yield* partial.send(key("escape"), enter);
      yield* partial.end;
      yield* Fiber.join(partial.fiber);
      yield* ui.send(key("escape"), enter);
      yield* ui.end;
      yield* Fiber.join(ui.fiber);
      expect(yield* read(n.f.ledger, signals)).toHaveLength(1);
      expect(trace.sent.filter(Operation.guards.prepareControl)).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

const privateInputs = Effect.fnUntraced(function* (
  draw: Parameters<typeof network>[0],
  paged: boolean,
) {
  const { n, link, query, registration, pid } = yield* projectJob(draw, true);
  const { f, A } = n;
  const to = { ...n.third.to, room: f.room, id: registration };
  for (const name of ["earlier", "later"]) {
    const input = delivery(name);
    yield* n.send(A, n.project, to, input);
    yield* A.sync(link);
    yield* n.accepted(A, input);
  }
  const finish = Effect.gen(function* () {
    yield* f.fact({ _tag: "exited", pid, reason: { _tag: "normal" } });
    yield* f.fact({ _tag: "released", process: f.name, id: registration });
  });
  if (draw.order) yield* finish;
  const cut = interrupt(link, "readNotices", false);
  const failed = yield* Deferred.make<void>();
  let offline = false;
  const remote = A.remote({
    ...link,
    exchange: (op) =>
      offline
        ? cut.link.exchange(op).pipe(Effect.tapError(() => Deferred.succeed(failed, undefined)))
        : link.exchange(op),
  });
  const { issuer, lookup, open, read, submit, remove, sync } = remote.posts;
  const shell = f.p.fabsh({
    remote: paged
      ? remote
      : { ...remote, posts: { issuer, lookup, open, read, submit, remove, sync } },
  });
  const release = yield* Deferred.make<void>();
  const tab = yield* screen(f, shell, f.path, true, 13, (bytes) =>
    bytes.includes("Your input earlier") ? Deferred.await(release) : Effect.void,
  );
  if (!draw.order) {
    yield* finish;
    yield* tab.wake();
  }
  yield* tab.see("Your input earlier");
  expect((yield* remote.notices!(query.pin)).map((r) => r.text)).toEqual([
    "Your input earlier was never taken.",
    "Your input later was never taken.",
  ]);
  return {
    f,
    tab,
    remote,
    query,
    release,
    failed,
    interrupt: (value: boolean) => {
      offline = value;
    },
  };
});
for (const paged of [false, true])
  it.effect.prop(
    "F10 R7 check each private outcome at display in " + (paged ? "a page" : "a snapshot"),
    draws,
    (draw) =>
      Effect.gen(function* () {
        const { f, tab, remote, query, release } = yield* privateInputs(draw, paged);
        yield* f.grant(f.room, "reader", f.them, "Delete");
        expect(yield* Effect.flip(remote.notices!(query.pin))).toMatchObject({ reason: "denied" });
        yield* tab.wake();
        yield* Deferred.succeed(release, undefined);
        expect(yield* Effect.flip(Fiber.join(tab.fiber))).toMatchObject({ reason: "denied" });
        expect(tab.log.join("")).not.toContain("Your input later");
      }).pipe(Effect.scoped),
    depth,
  );

for (const format of ["text", "jsonl"] as const)
  it.effect.prop(
    "E2 E4 F10 only a chosen " + format + " export holds each private outcome once",
    draws,
    (draw) =>
      Effect.gen(function* () {
        const { f, tab, remote, query, release } = yield* privateInputs(draw, true);
        yield* Deferred.succeed(release, undefined);
        yield* tab.see("Your input later");
        const room = yield* remote.posts.exportRoom(query.pin, { format, includeMine: false });
        expect(room.through).toBe("empty history");
        expect(room.body).not.toContain("Your input");
        const file = yield* remote.posts.exportRoom(query.pin, { format, includeMine: true });
        const lines = file.body.split("\n").slice(format === "text" ? 1 : 0, -1);
        const exited = (yield* read(f.ledger, "processes/" + f.name)).findLast(
          (row) => row.type === "exited",
        );
        const words = ["earlier", "later"].map(
          (name) => "Your input " + name + " was never taken.",
        );
        const rows = lines.map((line) => {
          if (format === "jsonl")
            return Schema.decodeUnknownSync(Schema.fromJsonString(Schema.JsonObject))(line);
          const [, occurrence, at, _tag, text] = /^(\S+) · (\d+) · (\w+): (.*)$/u.exec(line) ?? [];
          return { occurrence, at: Number(at), _tag, text };
        });
        expect(rows).toEqual(
          words.map((text) => ({
            _tag: "reply",
            at: exited?.arrivedAt,
            text,
            occurrence: expect.any(String),
          })),
        );
        expect(new Set(rows.map((row) => row.occurrence)).size).toBe(2);
        expect(file.through).toBe(rows[1]?.occurrence + " at " + exited?.arrivedAt);
      }).pipe(Effect.scoped),
    depth,
  );

const privateQuestion = Effect.fnUntraced(function* (
  draw: Parameters<typeof network>[0],
  recovered: boolean,
) {
  const job = yield* projectJob(draw, true);
  const { n, link, query, registration } = job;
  const { f, A } = n;
  let remote = A.remote(link);
  if (recovered) {
    const lost = interrupt(link, "decideControl", false);
    const admit = yield* prepareYes(job, lost.link);
    yield* n.send(A, n.project, { ...n.third.to, room: f.room, id: registration }, n.local);
    yield* A.sync(link);
    yield* n.accepted(A, n.local);
    expect(yield* admit).toEqual({ _tag: "pending" });
    const reopened = connected(A, yield* n.open(n.a));
    yield* reopened.sync;
    remote = reopened.remote;
    expect(yield* remote.confirmations!(query.pin)).toHaveLength(1);
  }
  return { ...job, remote };
});
// Revoke after initial history has drained. A concurrent denial on that
// read would close the terminal before the key under test reached it.
const painted = Effect.fnUntraced(function* (
  tab: Effect.Success<ReturnType<typeof screen>>,
  job: Effect.Success<ReturnType<typeof privateQuestion>>,
) {
  const { n, query, registration } = job;
  yield* tab.wake({
    read: query.pin,
    reply: {
      _tag: "updated",
      id: n.local,
      target: registration,
      through: n.local,
      steps: [],
      changes: [
        {
          _tag: "event",
          source: registration,
          occurrence: "ready",
          event: { _tag: "event", name: "passed", data: "ready" },
        },
      ],
    },
    describe: () => ({ at: 0, senders: [{ name: "flow", id: "job" }], text: "painted" }),
  });
  const visible = yield* tab.see("painted");
  if (!visible.includes("? Tab")) yield* tab.see("? Tab");
});

for (const recovered of [false, true])
  it.effect.prop(
    "F18 local edits never reprint a private " + (recovered ? "recovered" : "direct") + " question",
    draws,
    (draw) =>
      Effect.gen(function* () {
        const job = yield* privateQuestion(draw, recovered);
        const {
          n: { f },
          source,
          remote,
        } = job;
        const tab = yield* screen(f, f.p.fabsh({ remote }), f.path, true, 13);
        if (!recovered) yield* tab.send(type(source), enter);
        if (!tab.log.some((s) => s.includes("? Tab"))) yield* tab.see("? Tab");
        yield* painted(tab, job);
        yield* f.grant(f.room, "reader", f.them, "Delete");
        expect(yield* Effect.flip(remote.posts.open(f.path))).toMatchObject({ reason: "denied" });
        const start = tab.log.length;
        yield* tab.send(type("local draft"));
        expect(yield* tab.see("> local draft")).not.toContain("? Tab");
        expect(tab.log.slice(start).join("")).not.toContain(source + " --yes");
      }).pipe(Effect.scoped),
    depth,
  );

for (const recovered of [false, true])
  it.effect.prop(
    "F18 check a delayed " +
      (recovered ? "recovered" : "direct") +
      " question before first display",
    draws,
    (draw) =>
      Effect.gen(function* () {
        const {
          n: { f, A },
          link,
          source,
          remote,
        } = yield* privateQuestion(draw, recovered);
        const ready = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const pause = Deferred.succeed(ready, undefined).pipe(
          Effect.andThen(Deferred.await(release)),
        );
        const shell = f.p.fabsh({
          remote: recovered
            ? {
                ...remote,
                confirmations: (pin) => remote.confirmations!(pin).pipe(Effect.tap(() => pause)),
              }
            : A.remote({
                ...link,
                exchange: (op) =>
                  link
                    .exchange(op)
                    .pipe(Effect.tap(() => (op._tag === "prepareControl" ? pause : Effect.void))),
              }),
        });
        const frames: string[] = [];
        const opening = yield* screen(f, shell, f.path, true, 13, (bytes) =>
          Effect.sync(() => {
            frames.push(bytes);
          }),
        ).pipe(Effect.forkScoped);
        if (!recovered) yield* (yield* Fiber.join(opening)).send(type(source), enter);
        yield* Deferred.await(ready);
        expect(frames.join("")).not.toContain("? Tab");
        yield* f.grant(f.room, "reader", f.them, "Delete");
        expect(yield* Effect.flip(remote.posts.open(f.path))).toMatchObject({ reason: "denied" });
        yield* Deferred.succeed(release, undefined);
        const result = yield* Effect.result(Fiber.join(opening));
        if (result._tag === "Success") {
          const tab = result.success;
          yield* tab.latest;
          yield* tab.wake();
          expect(yield* Effect.flip(Fiber.join(tab.fiber))).toMatchObject({ reason: "denied" });
        } else expect(result.failure).toMatchObject({ reason: "denied" });
        expect(frames.join("")).not.toContain(source + " --yes");
      }).pipe(Effect.scoped),
    depth,
  );

for (const ending of [false, true])
  it.effect.prop(
    "F18 look-back omits a private " + (ending ? "receipt" : "question"),
    draws,
    (draw) =>
      Effect.gen(function* () {
        const {
          n: { f },
          source,
          remote,
        } = yield* privateQuestion(draw, false);
        const tab = yield* screen(f, f.p.fabsh({ remote }), f.path, true, 13);
        yield* tab.send(type(source + (ending ? " --yes" : "")), enter);
        yield* tab.see(ending ? "Ending @" : "? Tab");
        yield* tab.latest;
        yield* f.grant(f.room, "reader", f.them, "Delete");
        expect(yield* Effect.flip(remote.posts.open(f.path))).toMatchObject({ reason: "denied" });
        yield* tab.send(key("pageup"));
        const history = yield* tab.see("Read history");
        expect(history).not.toContain(ending ? "Ending @" : source + " --yes");
      }).pipe(Effect.scoped),
    depth,
  );

for (const paged of [false, true])
  it.effect.prop(
    "F10 R7 recover each result once after a lost read in " + (paged ? "a page" : "a snapshot"),
    draws,
    (draw) =>
      Effect.gen(function* () {
        const { tab, release, failed, interrupt } = yield* privateInputs(draw, paged);
        interrupt(true);
        yield* Deferred.succeed(release, undefined);
        yield* tab.send(type("local draft"));
        yield* tab.see("> local draft");
        expect(tab.log.join("")).not.toContain("Your input later");
        yield* Deferred.await(failed);
        interrupt(false);
        yield* tab.wake();
        expect(yield* tab.see("Your input later")).toContain("> local draft");
        yield* tab.end;
        yield* Fiber.join(tab.fiber);
        for (const name of ["earlier", "later"])
          expect(tab.log.filter((line) => line.includes("Your input " + name))).toHaveLength(1);
      }).pipe(Effect.scoped),
    depth,
  );
for (const ended of [false, true])
  it.effect.prop(
    "F18 a slow display rechecks the " + (ended ? "release" : "ending") + " before printing it",
    draws,
    (draw) =>
      Effect.gen(function* () {
        const {
          n: { f },
          source,
          remote,
          query,
          registration,
          pid,
        } = yield* privateQuestion(draw, false);
        const held = yield* Deferred.make<void>();
        const done = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        let active = false;
        const shell = f.p.fabsh({
          remote: {
            ...remote,
            admit: (id, request) =>
              Effect.gen(function* () {
                const reply = yield* remote.admit(id, request);
                expect(reply._tag).toBe("ending");
                let result = reply;
                if (ended) {
                  yield* f.fact({ _tag: "exited", pid, reason: { _tag: "shutdown" } });
                  yield* f.fact({ _tag: "released", process: f.name, id: registration });
                  result = yield* remote.admit(id, request);
                  expect(result._tag).toBe("ended");
                }
                yield* Deferred.succeed(done, undefined);
                return result;
              }).pipe(Effect.orDie),
          },
        });
        const tab = yield* screen(f, shell, f.path, true, 13, (frame) =>
          active && frame.includes("> ") && !frame.includes("--yes")
            ? Deferred.succeed(held, undefined).pipe(Effect.andThen(Deferred.await(release)))
            : Effect.void,
        );
        yield* tab.send(type(source + " --yes"));
        yield* tab.see("> " + source + " --yes");
        active = true;
        yield* tab.send(enter);
        yield* Deferred.await(held);
        yield* Deferred.await(done);
        yield* tab.latest;
        yield* f.grant(f.room, "reader", f.them, "Delete");
        expect(yield* Effect.flip(remote.notices!(query.pin))).toMatchObject({ reason: "denied" });
        yield* Deferred.succeed(release, undefined);
        yield* tab.wake();
        expect(yield* Effect.flip(Fiber.join(tab.fiber))).toMatchObject({ reason: "denied" });
        expect(tab.log.join("")).not.toContain(ended ? "The name is free." : "Ending @");
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "F18 the redirected prompt prints the checked question once at EOF",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const {
        n: { f },
        source,
        remote,
      } = yield* privateQuestion(draw, false);
      const tab = yield* screen(f, f.p.fabsh({ remote }), f.path, false);
      yield* tab.send(type(source), enter);
      yield* tab.end;
      yield* Fiber.join(tab.fiber);
      expect(tab.log.filter((row) => row.includes(source + " --yes"))).toHaveLength(1);
      expect(yield* read(f.ledger, signals)).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);
it.effect.prop(
  "F18 a question waiting for another write must still be current",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const {
        n: { f },
        source,
        remote,
        query,
      } = yield* privateQuestion(draw, false);
      const held = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const refreshed = yield* Deferred.make<void>();
      let active = false;
      const shell = f.p.fabsh({
        remote: {
          ...remote,
          prepare: (...args) =>
            remote
              .prepare(...args)
              .pipe(
                Effect.tap((reply) =>
                  active && reply._tag === "confirmationRequired"
                    ? Deferred.succeed(refreshed, undefined)
                    : Effect.void,
                ),
              ),
        },
      });
      const tab = yield* screen(f, shell, f.path, true, 13, () =>
        active
          ? Deferred.succeed(held, undefined).pipe(Effect.andThen(Deferred.await(release)))
          : Effect.void,
      );
      yield* tab.send(type(source), enter);
      yield* tab.see("? Tab");
      yield* tab.latest;
      active = true;
      yield* tab.wake();
      yield* Deferred.await(held);
      yield* Deferred.await(refreshed);
      yield* tab.latest;
      const start = tab.log.length;
      yield* f.grant(f.room, "reader", f.them, "Delete");
      expect(yield* Effect.flip(remote.notices!(query.pin))).toMatchObject({ reason: "denied" });
      yield* Deferred.succeed(release, undefined);
      yield* tab.wake();
      expect(yield* Effect.flip(Fiber.join(tab.fiber))).toMatchObject({ reason: "denied" });
      expect(tab.log.slice(start).join("")).not.toContain("? Tab");
    }).pipe(Effect.scoped),
  depth,
);

for (const action of actions)
  it.effect.prop(
    "S10 F15 returning from a preview keeps the direct " +
      action +
      " answer on the same connection",
    draws,
    (draw) =>
      Effect.gen(function* () {
        const job = yield* privateQuestion({ ...draw, order: action === "kill" }, false);
        const { n, remote, query, source } = job;
        const file = {
          offer: "preview",
          agent: "scout",
          path: "~/bin/land.fab",
          requester: "me",
          reference: "flow",
          revision: "v1",
          session: "waiting",
          text: "script body",
        };
        let question: string | undefined;
        const shell = n.f.p.fabsh({
          remote: {
            ...remote,
            prepare: (...args) =>
              remote.prepare(...args).pipe(
                Effect.tap((reply) =>
                  Effect.sync(() => {
                    if (reply._tag === "confirmationRequired") question ??= reply.question?.id;
                  }),
                ),
              ),
            questions: () => ({
              read: Effect.succeed([file]),
              answer: () => Effect.die("unexpected preview answer"),
            }),
          },
        });
        const tab = yield* screen(n.f, shell, query.path, true, 24);
        yield* tab.send(type(source), enter);
        yield* tab.see("? Tab");
        yield* painted(tab, job);
        expect(question).toBeDefined();
        const forward = key("tab");
        const backward = { ...forward, key: { ...forward.key, shift: true } };
        const yes = source + " --yes";
        yield* tab.send(forward);
        yield* tab.see("> " + yes);
        yield* tab.send(forward);
        yield* tab.see(file.text);
        yield* tab.send(key("right"), backward);
        yield* tab.see("> " + yes);
        const latest = yield* tab.latest;
        expect(yield* read(n.f.ledger, signals)).toEqual([]);
        expect(yield* remote.posts.open(query.path)).toEqual(query.pin);
        expect(latest).toContain("> " + yes);
        yield* tab.send(enter);
        yield* tab.end;
        yield* Fiber.join(tab.fiber);
        expect(yield* read(n.f.ledger, signals)).toHaveLength(1);
        const history = yield* read(n.a.ledger, outgoing);
        expect(
          history.filter((row) => row.type === "control").map((row) => row.body),
        ).toMatchObject([{ line: { source: yes, question } }]);
      }).pipe(Effect.scoped),
    depth,
  );

for (const action of actions)
  it.effect.prop(
    "F3 F15 a refused " + action + " answer in history cannot end a replacement",
    draws,
    (draw) =>
      Effect.gen(function* () {
        const job = yield* projectJob({ ...draw, order: action === "kill" });
        const { n, source, registration, pid, query, link } = job;
        const { f, A } = n;
        const yes = source + " --yes";
        const remote = A.remote(link);
        const entered = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const answers: (string | undefined)[] = [];
        const shell = f.p.fabsh({
          remote: {
            ...remote,
            prepare: (...args) =>
              Effect.gen(function* () {
                const input = args[2];
                if (input.source === yes) {
                  answers.push(input.question);
                  yield* Deferred.succeed(entered, undefined);
                  yield* Deferred.await(release);
                }
                return yield* remote.prepare(...args);
              }),
          },
        });
        const tab = yield* screen(f, shell, query.path, true, 24);
        yield* tab.send(type(source), enter);
        yield* tab.see("? Tab");
        yield* tab.send(key("tab"));
        yield* tab.see("> " + yes);
        yield* tab.latest;
        yield* tab.send(enter);
        yield* Deferred.await(entered);
        expect(answers).toEqual([expect.any(String)]);
        // The first prompt has already checked the offer at Enter.
        const admit = yield* prepareYes(job, link, delivery("other-prompt"));
        expect((yield* admit)._tag).toBe("ending");
        yield* f.fact({ _tag: "exited", pid, reason: { _tag: "shutdown" } });
        yield* f.fact({ _tag: "released", process: f.name, id: registration });
        const successor = (yield* register(n)).registration;
        yield* Deferred.succeed(release, undefined);
        yield* tab.see("No such job");
        yield* tab.send(key("pageup"), key("up"), type("r"));
        yield* tab.latest;
        expect(yield* read(f.ledger, signals)).toHaveLength(1);
        yield* tab.send(enter);
        yield* tab.end;
        yield* Fiber.join(tab.fiber);
        const endings = Effect.map(read(f.ledger, "os/endings"), (rows) =>
          rows.map((row) => row.id),
        );
        expect(yield* endings).toEqual([registration]);
        expect(yield* read(f.ledger, signals)).toHaveLength(1);
        expect(answers.every((answer) => answer === answers[0])).toBe(true);

        const fresh = yield* screen(f, shell, query.path, true, 24);
        yield* fresh.send(type(yes), enter);
        yield* fresh.end;
        yield* Fiber.join(fresh.fiber);
        expect(answers.at(-1)).toBeUndefined();
        expect(yield* endings).toEqual([registration, successor]);
        expect(yield* read(f.ledger, signals)).toHaveLength(2);
      }).pipe(Effect.scoped),
    depth,
  );
