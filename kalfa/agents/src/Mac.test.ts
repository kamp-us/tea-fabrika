import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import { Refused } from "@kalfa/container";
import { AgentId, IdentityUnavailable, Membership } from "@kalfa/identity";
import { IdReused, Ledger, StorageFailed } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Effect, Option, Result, Tracer, Exit, Redacted } from "effect";
import { SecureRandom } from "effect/crypto";
import { TestClock } from "effect/testing";

import { SessionId, TurnId } from "./index.ts";
import { normal } from "./Ledger.test-support.ts";
import { makeHistory } from "./ledger.ts";
import { fixture, homeOf } from "./Mac.test-support.ts";
import { guard } from "./mac/guard.ts";
import { handshake, hold, layer, options, peer, reports } from "./Peer.test-support.ts";
import { inputs, runs, second, services } from "./Program.test-support.ts";
import { checkWork, Turns } from "./program.ts";
import { all, until } from "./ProgramTurn.test-support.ts";

const different = (id: AgentId) => AgentId.make(id === "other" ? "next" : "other");
it.effect.prop(
  "M2 only the same eligible work reuses a session",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw, undefined, 5);
      for (const j of f.jobs) {
        const texts = [
          f.prompt.text,
          ...(j.work.role === "planner" ? [] : ["fix" + draw.text, "again" + draw.text]),
        ];
        for (const text of texts)
          expect(yield* f.finish(j.work, text)).toMatchObject({ outcome: "ended" });
        expect(j.p.started).toEqual([j.home.folder]);
        expect(j.p.calls[1]).toMatchObject({
          method: "session/new",
          params: {
            cwd: j.home.folder,
            mcpServers: options(draw.n + f.jobs.findIndex((k) => k.work.role === j.work.role))
              .servers,
          },
        });
        expect(j.p.calls.slice(2)).toEqual(
          texts.map((text) => ({
            method: "session/prompt",
            params: { sessionId: j.p.remote, prompt: [{ type: "text", text }] },
          })),
        );
      }
      const rows = yield* all(f.local);
      expect(new Set(rows.filter((r) => r.type === "opened").map((r) => r.stream)).size).toBe(
        f.jobs.length,
      );
      for (const j of f.jobs) {
        const opened = rows.find(
          (r) => r.type === "opened" && Object(r.body).session.folder === j.home.folder,
        );
        expect(
          rows
            .filter((r) => r.type === "claimed" && r.stream === opened?.stream)
            .map((r) => Object(r.body).text),
        ).toEqual(j.p.calls.slice(2).map((c) => Object(c.params).prompt[0].text));
      }
      yield* f.stop(draw.id).pipe(Effect.provideService(Turns, f.provider));
      const agent = different(draw.id);
      const fresh = yield* f.summon(agent);
      const asked = f.box.calls.length;
      yield* Effect.flip(f.host.issue(f.origin, f.prompt));
      expect(f.box.calls).toHaveLength(asked);
      expect(f.p.started).toHaveLength(1);
      // The next agent under this name is another worker, so it gets a home of its own.
      const next = { ...f.origin, start: fresh.id };
      expect(yield* f.finish({ ...f.work, agent }, f.prompt.text, next)).toMatchObject({
        outcome: "ended",
      });
      expect(new Set(f.box.made).size).toBe(f.jobs.length + 1);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "M3 current authentication and payer precede action",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const { origin, work, p, other, human } = f;
      const auth = f.current(origin);
      const fail = Effect.gen(function* () {
        const before = f.refusals.length;
        expect(yield* Effect.flip(f.host.issue(origin, f.prompt))).toMatchObject({
          _tag: "NoSession",
        });
        expect(f.refusals.slice(before)).toEqual(["access"]);
      });
      for (const patch of [
        { origin: { ...origin, caller: "other" } },
        { origin: { ...origin, start: Process.Id.make(SecureRandom.uuidV4Unsafe()) } },
        ...[
          { starter: human },
          { agent: different(draw.id) },
          { room: "other" },
          { job: "other" },
          { role: "reviewer" },
        ].map((change) => ({ origin: { ...origin, work: { ...work, ...change } } })),
        { senders: [] },
        { senders: [f.senders[0]!] },
        { senders: [{ ...f.senders[0]!, actsFor: other }] },
        { owner: other },
        { payer: other },
      ]) {
        f.change.current = () => ({ ...auth, ...patch });
        yield* fail;
      }
      f.change.current = f.current;
      f.contributors.push(f.senders[0]!);
      f.grants.room = false;
      yield* fail;
      f.grants.room = true;
      f.grants.delivery = false;
      yield* f.send();
      yield* until(() => f.errors.length > 0);
      expect(f.clients).toHaveLength(0);
      expect(p.started).toEqual([]);
      expect(f.box.calls).toEqual([]);
      f.grants.delivery = true;
      f.errors.length = 0;
      const receipt = yield* f.finish();
      expect(receipt).toMatchObject({ outcome: "ended" });
      const tool = f.clients[0]!.callTool({
        name: "note",
        arguments: { data: { line: draw.text } },
      });
      expect((yield* tool).structuredContent).toMatchObject({ _tag: "taken" });
      f.grants.tool = false;
      expect((yield* tool).structuredContent).toMatchObject({ _tag: "refused" });
      f.grants.tool = true;
      f.grants.start = false;
      const denied = yield* f.send();
      yield* until(() => f.replies.some((r) => r.reference === denied));
      expect(f.replies.find((r) => r.reference === denied)?.outcome).toBe("refused");
      yield* f.revoke();
      yield* fail;
      yield* Effect.flip(f.host.deliver(receipt));
      expect((yield* tool).structuredContent).toMatchObject({ _tag: "refused" });
      expect(f.messages).toHaveLength(1);
      expect(p.calls).toHaveLength(3);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "M3 lost membership during open and SignedOut never choose another login",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      for (const revoked of [true, false]) {
        yield* Effect.gen(function* () {
          const open = hold();
          const f = yield* fixture(draw, [{ protocolVersion: 1 }, open.receive, normal]);
          yield* f.send();
          const wire = yield* open.wire;
          if (revoked) {
            yield* f.revoke(second.key);
            wire.respond({ sessionId: f.p.remote });
          } else wire.reject(-32000);
          yield* until(() => f.errors.length > 0 || f.replies.length > 0);
          expect(f.refusals).toContain(
            revoked ? "access" : "The agent did not start: it is not signed in to Claude.",
          );
          expect(f.jobs.flatMap((j) => j.p.started)).toEqual([f.job.home.folder]);
          expect(f.p.calls).toHaveLength(2);
          expect(f.replies.every((r) => r.outcome === "refused")).toBe(true);
        }).pipe(Effect.provide(services));
      }
    }),
  runs,
);

it.effect.prop(
  "session home S3 access that goes before a start asks for no container, and one that goes meanwhile starts no harness",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      for (const at of ["before", "while it opens", "at the sign-in"] as const) {
        yield* Effect.gen(function* () {
          const f = yield* fixture(draw);
          const lose = Effect.sync(() => {
            f.change.current = (o) => ({ ...f.current(o), payer: f.other });
          });
          // The turn is allowed to open, and its launch asks again.
          let opens = 0;
          f.change.before = (action) =>
            action === "open" && ++opens === 2 && at === "before" ? lose : Effect.void;
          f.parts.at = (moment) =>
            at === "while it opens" && moment === "before open" ? lose : Effect.void;
          f.parts.signIn = () => (at === "at the sign-in" ? lose : Effect.void);
          yield* f.send();
          yield* until(() => f.errors.length > 0 || f.replies.length > 0);
          expect(opens).toBeGreaterThan(1);
          expect(f.box.count("open")).toBe(at === "before" ? 0 : 1);
          expect(f.box.running(f.job.home.name)).toBe(false);
          expect(f.entered).toEqual([]);
          expect(f.refusals).toEqual(["access"]);
        }).pipe(Effect.provide(services));
      }
    }),
  runs,
);

it.effect.prop(
  "M5 each job gets one home through races, a restart and changed evidence",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const { origin, work, prompt, local } = f;
      const cold = yield* f.connect();
      const jobs = [work.job, work.job + "/next"].map((job) => ({
        ...origin,
        work: { ...work, job },
      }));
      // Two jobs at once, each asked for by two processes.
      const outcomes = yield* Effect.all(
        [f.host, cold].flatMap((host) => jobs.map((job) => Effect.result(host.issue(job, prompt)))),
        { concurrency: "unbounded" },
      );
      expect(outcomes.every(Result.isSuccess)).toBe(true);
      const allocated = (yield* all(local)).filter((r) => r.type === "allocated");
      expect(allocated.map((r) => r.id).sort()).toEqual(
        jobs.map((job) => homeOf(job).digest).sort(),
      );
      const [first] = jobs;
      yield* Effect.flip(cold.issue({ ...first!, caller: "wrong" }, prompt));
      f.grants.permissions = { _tag: "allow" };
      yield* Effect.flip(cold.issue(first!, prompt));
      f.grants.permissions = { _tag: "reject" };
      yield* cold.issue(first!, prompt);
      expect((yield* all(local)).filter((r) => r.type === "allocated")).toEqual(allocated);
      expect(f.box.calls).toEqual([]);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "M5 reopen keeps the original end and receipt and never resends a pending claim",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const { origin, work, prompt, local } = f;
      f.grants.answer = false;
      const original = yield* f.finish();
      expect(original?.outcome).toBe("ended");
      const cold = yield* f.connect();
      yield* cold.provider.call(f.calls[0]!);
      yield* until(() => f.replies.length >= 2);
      expect(f.replies[1]).toEqual(original);
      const rows = yield* all(local);
      yield* f.host.provider.retire(origin.start, "kill");
      expect(f.p.released).toEqual([f.job.home.folder]);
      const opened = rows.find((r) => r.type === "opened")!;
      const id = SessionId.make(opened.stream.slice("session/".length));
      for (const corrupt of [true, false]) {
        const broken = yield* f.connect(
          Ledger.of({
            ...local,
            transaction: (step) =>
              local.transaction((tx) =>
                step({
                  ...tx,
                  get: (name, key) =>
                    Option.flatMap(tx.get(name, key), (row) =>
                      row.type !== "allocated"
                        ? Option.some(row)
                        : corrupt
                          ? Option.some({ ...row, body: { ...Object(row.body), extra: true } })
                          : Option.none(),
                    ),
                }),
              ),
          }),
        );
        expect(yield* Effect.flip(broken.deliver(original))).toMatchObject({ _tag: "NoSession" });
        expect(f.replies).toHaveLength(2);
      }
      const next = peer(draw.n, [
        { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {} } } },
        {},
        "reject",
      ]);
      const secured = yield* guard(local, f.callbacks, {
        ...f.sessions,
        harnesses: { first: { harness: next.row } },
      });
      const history = (o: typeof origin) =>
        makeHistory(
          local,
          checkWork((r) => secured.callbacks.authorize({ ...o, reference: null }, r.operation)),
        );
      yield* Effect.gen(function* () {
        const servers = options(draw.n);
        const h = yield* history(origin);
        yield* Effect.flip(
          (yield* history({ ...origin, work: { ...work, role: "reviewer" } })).reopen(id, servers),
        );
        const session = yield* h.reopen(id, servers);
        expect(session.last).toEqual(rows.find((r) => r.type === "ended")?.body);
        yield* Effect.flip(h.prompt(id, { id: TurnId.make("pending"), text: prompt.text }));
        expect(yield* Effect.flip(h.reopen(id, servers))).toMatchObject({ _tag: "UnknownTurn" });
      }).pipe(Effect.provide(layer(secured.rows)));
      expect(next.calls.map((c) => c.method)).toEqual([
        "initialize",
        "session/resume",
        "session/prompt",
      ]);
      expect(next.calls[1]?.params).toMatchObject({ sessionId: f.p.remote });
      expect(f.p.calls).toHaveLength(3);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "M6 shared history and spans keep private values out",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const spans: Tracer.NativeSpan[] = [];
      const tracer = Tracer.make({
        span: (opts) => {
          const s = new Tracer.NativeSpan(opts);
          spans.push(s);
          return s;
        },
      });
      const marker = "transcript-" + draw.n;
      const report = reports(draw.n)[3]!;
      const f = yield* Effect.gen(function* () {
        const f = yield* fixture(draw, [
          ...handshake(draw.n),
          ({ notify, respond }) => {
            notify({
              sessionUpdate: "tool_call",
              toolCallId: "approval-" + draw.n,
              title: marker,
              rawInput: { data: "tool-data-" + draw.n },
            });
            respond(normal);
          },
          { ...normal, ...report.fields },
          "reject",
        ]);
        yield* f.finish();
        yield* f.finish();
        yield* f.send();
        yield* until(() => f.errors.length > 0);
        f.change.current = (o) => ({ ...f.current(o), payer: f.other });
        yield* Effect.flip(f.host.issue(f.origin, f.prompt));
        return f;
      }).pipe(Effect.provide(services), Effect.provideService(Tracer.Tracer, tracer));
      const shared = inspect([spans, f.errors, yield* all(f.book)], {
        depth: null,
        maxArrayLength: null,
        maxStringLength: null,
      });
      const rows = yield* all(f.local);
      expect(JSON.stringify(rows)).toContain(marker);
      expect(
        rows.filter((r) => r.type === "ended").map((r) => Object(r.body).usage.tokens),
      ).toEqual([null, report.tokens]);
      const id = rows.find((r) => r.type === "opened")!.stream.slice("session/".length);
      for (const value of [
        marker,
        f.job.home.digest,
        f.job.home.name,
        f.p.remote,
        id,
        f.origin.caller,
        f.prompt.text,
        "tool-data-" + draw.n,
        "approval-" + draw.n,
        "failure-" + draw.n,
        "env-" + draw.n,
      ])
        for (const encoding of [
          value,
          encodeURIComponent(Buffer.from(value).toString("utf8")),
          ...(["base64", "base64url", "hex"] as const).map((format) =>
            Buffer.from(value).toString(format),
          ),
        ])
          expect(shared).not.toContain(encoding);
    }),
  runs,
);

it.effect.prop(
  "M3 each authenticated asker alone receives a private refusal",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const open = hold();
      const f = yield* fixture(draw, [{ protocolVersion: 1 }, open.receive], 5);
      yield* f.send();
      const wire = yield* open.wire;
      const second = f.jobs[4]!;
      const other = { ...f.origin, work: second.work };
      yield* f.host.issue(other, f.prompt);
      wire.reject(-32000);
      yield* until(() => f.errors.length > 0 || f.replies.length > 0);
      const signedOut = "The agent did not start: it is not signed in to Claude.";
      expect(f.inbox.get(f.other)).toEqual([signedOut]);
      expect(f.inbox.get(f.human)).toEqual([]);
      f.parts.at = () => Effect.fail(new Refused({ reason: "missing", detail: "gone" }));
      yield* f.send(second.work);
      yield* until(() => f.inbox.get(f.human)!.length > 0);
      expect(f.inbox.get(f.human)).toEqual([expect.stringContaining("container tool")]);
      expect(f.inbox.get(f.other)).toEqual([signedOut]);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "M5 a rejected first request leaves no allocation after restart",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const { origin, prompt, local } = f;
      yield* Effect.flip(f.host.issue(origin, { _tag: "config" }));
      expect(yield* all(local)).toEqual([]);
      f.change.current = (o) => ({ ...f.current(o), payer: f.other });
      yield* Effect.flip(f.host.issue(origin, prompt));
      expect(yield* all(local)).toEqual([]);
      f.change.current = f.current;
      const broken = yield* f.connect(
        Ledger.of({
          ...local,
          transaction: (step) =>
            local.transaction((tx) =>
              step({
                ...tx,
                append: (stream, id, entry) =>
                  entry.type === "issued"
                    ? Result.fail(new IdReused())
                    : tx.append(stream, id, entry),
              }),
            ),
        }),
      );
      yield* Effect.flip(broken.issue(origin, prompt));
      expect(yield* all(local)).toEqual([]);
      const cold = yield* f.connect();
      yield* cold.issue(origin, prompt);
      expect((yield* all(local)).map((row) => row.type).sort()).toEqual(["allocated", "issued"]);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "M5 a temporary outage leaves the same delivery unconfirmed",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      f.grants.answer = false;
      const original = yield* f.finish();
      expect(original?.outcome).toBe("ended");
      const outage = new StorageFailed({ cause: Redacted.make(new Error("offline")) });
      let cut = "allocation";
      let ready = false;
      let calls = 0;
      const offline = (part: string) => !ready && cut === part && ++calls === 2;
      const book = (base: Ledger["Service"], part: string) =>
        Ledger.of({
          ...base,
          transaction: (step) =>
            Effect.suspend(() => (offline(part) ? Effect.fail(outage) : base.transaction(step))),
        });
      const cold = yield* f.connect(book(f.local, "allocation")).pipe(
        Effect.provideService(Ledger, book(f.book, "receipt")),
        Effect.provideService(
          Membership,
          Membership.of({
            ...f.members,
            view: Effect.suspend(() =>
              !ready && cut === "membership"
                ? Effect.fail(new IdentityUnavailable({ reason: outage }))
                : f.members.view,
            ),
          }),
        ),
      );
      const replay = cold.provider.call(f.calls[0]!);
      for (cut of ["allocation", "receipt", "membership"]) {
        calls = 0;
        expect(Exit.isFailure(yield* Effect.exit(replay)), cut).toBe(true);
        expect(f.replies).toEqual([original]);
        expect(f.refusals).toEqual([]);
      }
      ready = true;
      f.grants.answer = true;
      expect(yield* replay).toBe(true);
      yield* until(() => f.calls.some((op) => op._tag === "consume"));
      expect(f.replies).toEqual([original, original]);
      expect(f.p.calls).toHaveLength(3);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "M5 the Mac provider reopens only the original job's session, in its own home",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      f.grants.answer = false;
      const receipt = yield* f.finish();
      expect(receipt?.outcome).toBe("ended");
      const ref = receipt!.reference;
      yield* f.host.provider.retire(f.origin.start, "kill");
      const next = peer(draw.n, [
        { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {} } } },
        {},
      ]);
      const cold = yield* f.connect(f.local, { harnesses: { first: { harness: next.row } } });
      const reopen = cold.reopen(f.origin, ref);
      f.parts.at = () => Effect.fail(new Refused({ reason: "reachable", detail: "open" }));
      yield* Effect.flip(reopen);
      expect(f.refusals).toEqual([expect.stringContaining("did not pass")]);
      f.parts.at = () => Effect.void;
      yield* TestClock.adjust("1 minute");
      const asked = f.box.calls.length;
      yield* Effect.flip(cold.reopen({ ...f.origin, caller: "wrong" }, ref));
      yield* Effect.flip(cold.reopen({ ...f.origin, work: f.jobs[1]!.work }, ref));
      f.change.current = (o) => ({ ...f.current(o), payer: f.other });
      yield* Effect.flip(reopen);
      f.change.current = f.current;
      expect(f.box.calls).toHaveLength(asked);
      expect(next.started).toEqual([]);
      expect(yield* Effect.isSuccess(reopen)).toBe(true);
      expect(next.started).toEqual([f.job.home.folder]);
      expect(next.calls.map((c) => c.method)).toEqual(["initialize", "session/resume"]);
      expect(next.calls[1]?.params).toMatchObject({ sessionId: f.p.remote });
      expect((yield* cold.state(ref))._tag).toBe("idle");
      yield* cold.provider.call(f.calls[0]!);
      yield* until(() => f.replies.length === 2);
      expect(f.replies).toEqual([receipt, receipt]);
      expect(f.p.calls).toHaveLength(3);
      expect(next.calls).toHaveLength(2);
    }).pipe(Effect.provide(services)),
  runs,
);
