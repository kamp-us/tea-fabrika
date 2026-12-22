import { createHash, generateKeyPairSync, sign } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { Change, PasskeyId, Signed } from "@kalfa/identity";
import { EntryId } from "@kalfa/ledger";
import { Effect, Fiber, Schema } from "effect";

import { actions, job, line } from "./Confirmation.test-support.ts";
import { denied, signals } from "./Control.test-support.ts";
import { controls } from "./Control.ts";
import { type ControlAuthority } from "./index.ts";
import { delivery } from "./node.test-support.ts";
import { lab, nameOf } from "./Pause.test-support.ts";
import { interrupt } from "./Posts.test-support.ts";
import { connected } from "./ProjectConnection.ts";
import { network } from "./Routing.test-support.ts";
import { id, read } from "./Send.test-support.ts";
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
        revision++;
        const yes = job(to, action, id());
        const changed = yield* send(line(yes), "exec", yes);
        expect(changed._tag).toBe("confirmationRequired");
        expect(changed).not.toEqual(preview);
        expect(JSON.stringify(changed)).not.toContain(privateHead);
        const next = job(to, action, id());
        const accepted = yield* send(line(next), "prompt", next);
        expect(accepted._tag).toBe("ending");
        expect((yield* read(f.ledger, "os/endings")).at(-1)?.body).toMatchObject({
          withdraw: action === "stop" ? ["q", "visible"] : [],
        });
        revision++;
        const uncertain = yield* send(line(next), "prompt", next);
        expect(uncertain).toMatchObject({ _tag: "ending", actor: f.guest.actsFor });
        expect(JSON.stringify(uncertain)).toContain("unknown");
        expect(JSON.stringify(uncertain)).toContain("42");
        revision++;
        const late = JSON.stringify(yield* send(line(next), "prompt", next));
        expect(late).toContain("merged");
        expect(late).not.toContain(privateHead);
        const host = yield* controls(
          { project: f.project, place: f.computer },
          [f.host],
          authority,
        );
        yield* (yield* f.browser([f.host])).check(f.room, "read");
        const risks = yield* f.ledger.transaction((tx) => host.risks(tx, to.id));
        expect(JSON.stringify(risks)).toContain(privateHead);
        expect(JSON.stringify(risks)).toContain("merged");
      }
    }).pipe(Effect.scoped),
  depth,
);

const projectJob = Effect.fnUntraced(function* (draw: Parameters<typeof network>[0]) {
  const n = yield* network(draw);
  // Replace the raw adapter fixture with a real root-owned registration.
  yield* n.f.fact({ _tag: "released", process: n.f.name, id: n.third.to.id });
  const registration = id();
  const life = {
    process: n.f.name,
    id: registration,
    journal: n.f.name + "#" + registration,
    program: "text",
    place: n.f.computer,
    parent: { id: n.f.root, process: "root", pid: "root" },
  };
  yield* n.f.fact({
    ...life,
    _tag: "starting",
    room: "public",
    shutdown: 1,
    request: JSON.stringify([JSON.stringify(["root", n.f.root]), registration]),
  });
  yield* n.f.runner.append("journal/" + life.journal, EntryId.make("opened:1"), {
    type: "opened",
    body: { record: { _tag: "opened", count: 1, id: "first" } },
  });
  const pid = id();
  yield* n.f.fact({ ...life, _tag: "started", pid });
  const link = yield* n.open(n.a);
  const prompt = id();
  const source = (draw.order ? "kill" : "stop") + " @" + n.f.name;
  const query = {
    _tag: "prepareControl",
    pin: yield* n.A.remote(link).posts.open("/public"),
    path: "/public",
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

it.effect.prop(
  "F21 a reconnected sender reads its own result and the project reply to a lost confirmation",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { n, registration, pid, link, query, prompt, source } = yield* projectJob(draw);
      const lost = interrupt(link, "decideControl", false);
      const client = n.A.remote(lost.link);
      const local = delivery("check");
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
      const to = { ...n.third.to, id: registration };
      yield* n.send(n.A, n.project, to, n.local);
      yield* n.A.sync(link);
      yield* n.accepted(n.A, n.local);
      if (draw.order) {
        yield* n.f.fact({ _tag: "exited", pid, reason: { _tag: "normal" } });
        yield* n.f.fact({ _tag: "released", process: to.name, id: registration });
      }
      expect(yield* client.admit(local, routed)).toEqual({ _tag: "pending" });
      const retry = yield* n.open(n.a);
      const reopened = connected(n.A, retry);
      yield* reopened.sync;
      const notices = yield* reopened.remote.notices!(query.pin);
      expect(yield* read(n.f.ledger, signals)).toEqual([]);
      if (draw.order) expect(JSON.stringify(notices)).toContain("No such job");
      else {
        const shell = n.f.p.fabsh({ remote: reopened.remote });
        const small = yield* screen(n.f, shell, query.path, true, 3);
        yield* small.send(type(source + " --yes"), enter);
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
        const history = yield* read(n.a.ledger, "os/outgoing-controls");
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
