import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import { AgentId, ProjectId, IdentityUnavailable, Membership } from "@kalfa/identity";
import { IdReused, Ledger, StorageFailed } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Effect, Option, Result, Tracer, Exit, Redacted } from "effect";
import { SecureRandom } from "effect/crypto";

import { SessionId, TurnId } from "./index.ts";
import { normal } from "./Ledger.test-support.ts";
import { makeHistory } from "./ledger.ts";
import { diskFor, fixture, modes, roots } from "./Mac.test-support.ts";
import { guard } from "./mac/guard.ts";
import { inspectWith } from "./mac/worker.ts";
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
        expect(j.p.started).toEqual([j.place.folder.path]);
        expect(j.p.calls[1]).toMatchObject({
          method: "session/new",
          params: {
            cwd: j.place.folder.path,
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
          (r) => r.type === "opened" && Object(r.body).session.folder === j.place.folder.path,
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
      for (const origin of [f.origin, { ...f.origin, start: fresh.id, work: { ...f.work, agent } }])
        yield* Effect.flip(f.host.issue(origin, f.prompt));
      expect(f.p.started).toHaveLength(1);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "M3 current authentication and payer precede action",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const { origin, work, place, p, other, human } = f;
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
        { place: { ...place, owner: other } },
        { place: { ...place, project: ProjectId.make("other") } },
        { place: { ...place, harness: "other" } },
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
          expect(f.refusals).toContain("access");
          expect(f.jobs.flatMap((j) => j.p.started)).toEqual([f.place.folder.path]);
          expect(f.p.calls).toHaveLength(2);
          expect(f.replies.every((r) => r.outcome === "refused")).toBe(true);
        }).pipe(Effect.provide(services));
      }
    }),
  runs,
);

it.effect.prop(
  "M4 only a separated worker can start",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const { job, origin, prompt, place } = f;
      const other = f.jobs[1]!;
      const fail = Effect.gen(function* () {
        const before = f.refusals.length;
        yield* Effect.flip(f.host.issue(origin, prompt));
        expect(f.refusals.slice(before)).toEqual(["separation"]);
      });
      for (const patch of [
        { uid: place.uid },
        { setup: place.setup },
        { home: { ...other.place.home, inode: place.home.inode } },
        { folder: { ...other.place.folder, path: place.folder.path } },
      ]) {
        const sibling = { ...other.place, ...patch };
        const rows = [
          job.row,
          {
            ...other.row,
            place: sibling,
            inspect: () => Effect.succeed({ place: sibling, clean: true }),
          },
        ];
        const changed = yield* f.connect(f.local, { ...f.workers, rows });
        expect(yield* Effect.flip(changed.issue(origin, prompt))).toMatchObject({
          _tag: "NoSession",
        });
      }
      const { disk, config } = job;
      const good = { ...disk };
      for (const patch of [
        { uid: () => 0, euid: () => 0 },
        { uid: () => place.uid + 1 },
        { euid: () => place.uid + 1 },
        { realpath: () => Promise.resolve("/alias") },
      ]) {
        Object.assign(disk, patch);
        yield* fail;
        Object.assign(disk, good);
      }
      for (const patch of [
        { login: null },
        { login: f.other },
        { clean: false },
        ...["memory", "tools", "approval", "goal", "hook", "payer", "git"].map((name) => ({
          inherited: [name],
        })),
        ...[
          { setup: "changed" },
          { uid: 0 },
          { home: place.folder },
          { folder: place.home },
          { objects: other.place.objects },
        ].map((x) => ({ place: { ...place, ...x } })),
      ]) {
        const before = { ...config };
        Object.assign(config, patch);
        yield* fail;
        Object.assign(config, before);
      }
      for (const root of [place.folder, place.objects, place.home]) {
        const value = job.stats.get(root.path)!;
        for (const patch of [
          { mode: 0o755n },
          { uid: 0n },
          { dev: 2n },
          { ino: 987654n },
          { isDirectory: () => false },
        ]) {
          const before = { ...value };
          Object.assign(value, patch);
          yield* fail;
          Object.assign(value, before);
        }
        let reads = 0;
        disk.stat = (path) =>
          path === root.path && ++reads > 1
            ? Promise.resolve({ ...value, ino: 0n })
            : good.stat(path);
        yield* fail;
        disk.stat = good.stat;
      }
      const git = place.folder.path + "/.git";
      for (const path of [
        git + "/commondir",
        git + "/objects/info/alternates",
        git + "/objects/info/http-alternates",
      ]) {
        job.stats.set(path, job.stats.get(git)!);
        yield* fail;
        job.stats.delete(path);
      }
      job.stats.get(git)!.isDirectory = () => false;
      yield* fail;
      job.stats.get(git)!.isDirectory = () => true;
      for (const [worker, sibling] of [
        [job, other],
        [other, job],
      ] as const) {
        const probe = worker.disk.access;
        for (const { path } of [
          roots.service,
          roots.book,
          sibling.place.folder,
          { path: sibling.place.folder.path + "/.git" },
          sibling.place.objects,
          sibling.place.home,
        ]) {
          for (const bad of [...modes, "EIO", "ENOENT"]) {
            worker.disk.access = (p, m) =>
              p === path && typeof bad === "string"
                ? Promise.reject(Object.assign(new Error(), { code: bad }))
                : p === path && m === bad
                  ? Promise.resolve()
                  : probe(p, m);
            yield* fail;
          }
          worker.disk.access = probe;
        }
      }
      expect(f.p.started).toEqual([]);
      expect(f.clients).toHaveLength(0);
      const ref = yield* f.finish();
      expect(ref?.outcome).toBe("ended");
      for (const { path } of [
        roots.service,
        roots.book,
        other.place.folder,
        other.place.objects,
        other.place.home,
      ])
        for (const mode of modes) expect(job.probes).toContainEqual([path, mode]);
      disk.access = () => Promise.resolve();
      yield* Effect.flip(f.host.state(ref!.reference));
      expect(f.p.calls).toHaveLength(3);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "M4 recheck the selected worker at launch",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      for (const reason of ["separation", "access"]) {
        yield* Effect.gen(function* () {
          const f = yield* fixture(draw);
          let inspections = 0;
          f.job.after.inspect = () => {
            if (!f.clients.length) return;
            inspections++;
            if (reason === "separation" && inspections === 1)
              f.job.disk.access = () => Promise.resolve();
            if (reason === "access" && inspections === 2)
              f.change.current = (o) => ({ ...f.current(o), payer: f.other });
          };
          yield* f.send();
          yield* until(() => f.errors.length > 0 || f.replies.length > 0);
          expect(inspections).toBeGreaterThan(0);
          expect(f.p.started).toHaveLength(0);
          expect(f.refusals).toContain(reason);
        }).pipe(Effect.provide(services));
      }
    }),
  runs,
);

it.effect.prop(
  "M5 one allocation survives races, restart and changed evidence",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const { origin, work, prompt, place, local } = f;
      const cold = yield* f.connect();
      const outcomes = yield* Effect.all(
        [f.host, cold].map((host, i) =>
          Effect.result(host.issue({ ...origin, work: { ...work, job: work.job + i } }, prompt)),
        ),
        { concurrency: "unbounded" },
      );
      expect(outcomes.filter(Result.isSuccess)).toHaveLength(1);
      const winner = {
        ...origin,
        work: { ...work, job: work.job + outcomes.findIndex(Result.isSuccess) },
      };
      yield* cold.issue(winner, prompt);
      expect((yield* all(local)).filter((r) => r.type === "allocated")).toHaveLength(1);
      yield* Effect.flip(cold.issue({ ...winner, caller: "wrong" }, prompt));
      f.grants.permissions = { _tag: "allow" };
      yield* Effect.flip(cold.issue(winner, prompt));
      f.grants.permissions = { _tag: "reject" };
      for (const patch of [
        { setup: "other" },
        { home: place.folder },
        { folder: place.home },
        { objects: place.home },
      ]) {
        f.change.current = (o) => ({ ...f.current(o), place: { ...place, ...patch } });
        yield* Effect.flip(cold.issue(winner, prompt));
      }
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
      expect(f.p.released).toEqual([f.place.folder.path]);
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
      const pool = { ...f.workers, rows: [{ ...f.job.row, harness: next.row }, f.jobs[1]!.row] };
      const secured = yield* guard(local, f.callbacks, pool);
      const history = (o: typeof origin) =>
        makeHistory(
          local,
          checkWork((r) => secured.callbacks.authorize(o, r.operation)),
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
        f.place.setup,
        f.place.home.path,
        f.place.objects.path,
        f.place.folder.path,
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
      expect(f.inbox.get(f.other)).toEqual(["access"]);
      expect(f.inbox.get(f.human)).toEqual([]);
      second.disk.access = () => Promise.resolve();
      yield* Effect.flip(f.host.issue(other, f.prompt));
      expect(f.inbox.get(f.human)).toEqual(["separation"]);
      expect(f.inbox.get(f.other)).toEqual(["access"]);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "M4 a linked worktree uses one private bare object store",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const bare = "/bare-" + draw.n;
      const place = { ...f.place, objects: { ...f.place.objects, path: bare + "/objects" } };
      const { disk, stats, config, files, entries } = diskFor(place);
      const checkout = place.folder.path + "/.git";
      const admin = bare + "/worktrees/draft";
      const root = stats.get(checkout)!;
      entries.push("draft");
      files.set(checkout, "gitdir: " + admin + "\n");
      files.set(admin + "/commondir", "../..\n");
      files.set(admin + "/gitdir", checkout + "\n");
      files.set(bare + "/config", "[core]\n\tbare = true\n");
      let inode = 1000000n;
      for (const path of [bare, bare + "/worktrees", admin])
        stats.set(path, { ...root, ino: inode++ });
      for (const path of files.keys())
        stats.set(path, { ...root, ino: inode++, isFile: () => true, isDirectory: () => false });
      f.change.current = (o) => ({ ...f.current(o), place });
      const host = yield* f.connect(f.local, {
        ...f.workers,
        rows: [
          { ...f.job.row, place, inspect: (excluded) => inspectWith(disk, config, excluded) },
          f.jobs[1]!.row,
        ],
      });
      const issue = host.issue(f.origin, f.prompt);
      expect(yield* Effect.isSuccess(issue)).toBe(true);
      const sibling = f.jobs[1]!.disk;
      const probe = sibling.access;
      sibling.access = (path, mode) => (path === bare ? Promise.resolve() : probe(path, mode));
      expect(yield* Effect.isSuccess(issue)).toBe(false);
      sibling.access = probe;
      entries.push("other");
      yield* Effect.flip(issue);
      entries.pop();
      for (const [path, value] of [
        [checkout, "gitdir: /elsewhere"],
        [admin + "/commondir", "../../../other"],
        [admin + "/gitdir", "/other/.git"],
        [bare + "/config", "[core]\nbare = false"],
        [bare + "/config", "[core]\nbare = true\n[include]\npath = shared"],
      ] as const) {
        const good = files.get(path)!;
        files.set(path, value);
        yield* Effect.flip(issue);
        files.set(path, good);
      }
      for (const path of [bare, admin, checkout, place.objects.path]) {
        const saved = stats.get(path)!;
        stats.set(path, { ...saved, uid: 0n });
        yield* Effect.flip(issue);
        stats.set(path, saved);
      }
      stats.set(place.objects.path + "/info/alternates", root);
      yield* Effect.flip(issue);
      stats.delete(place.objects.path + "/info/alternates");
      yield* issue;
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
      f.job.after.inspect = () => {
        f.change.current = (o) => ({ ...f.current(o), payer: f.other });
      };
      yield* Effect.flip(f.host.issue(origin, prompt));
      expect(yield* all(local)).toEqual([]);
      f.job.after.inspect = () => {};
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
      const other = { ...origin, work: { ...f.work, job: "new-" + draw.n } };
      yield* cold.issue(other, prompt);
      yield* Effect.flip(f.host.issue(origin, prompt));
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
  "M4 only Git object stores require a private parent",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const parent = "/shared-" + draw.n;
      const privatePath = parent + "/objects";
      const probe = f.job.disk.access;
      f.job.disk.access = (path, mode) => (path === parent ? Promise.resolve() : probe(path, mode));
      for (const kind of ["service", "book", "folder", "home"] as const) {
        f.job.probes.length = 0;
        const sibling = f.jobs[1]!;
        const folder =
          kind === "folder" ? { ...sibling.place.folder, path: privatePath } : sibling.place.folder;
        const place = {
          ...sibling.place,
          folder,
          objects: { ...sibling.place.objects, path: folder.path + "/.git/objects" },
          home: kind === "home" ? { ...sibling.place.home, path: privatePath } : sibling.place.home,
        };
        const { disk, config } = diskFor(place);
        const storage =
          kind === "service" || kind === "book"
            ? { ...roots, [kind]: { ...roots[kind], path: privatePath } }
            : roots;
        const host = yield* f.connect(f.local, {
          ...f.workers,
          storage: Effect.succeed(storage),
          rows: [
            f.job.row,
            { ...sibling.row, place, inspect: (excluded) => inspectWith(disk, config, excluded) },
          ],
        });
        expect(yield* Effect.isSuccess(host.issue(f.origin, f.prompt)), kind).toBe(true);
        for (const mode of modes) expect(f.job.probes).toContainEqual([privatePath, mode]);
      }
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "M5 the Mac provider reopens only the original isolated worker",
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
      const pool = { ...f.workers, rows: [{ ...f.job.row, harness: next.row }, f.jobs[1]!.row] };
      const cold = yield* f.connect(f.local, pool);
      const reopen = cold.reopen(f.origin, ref);
      const original = f.job.disk.access;
      f.job.disk.access = () => Promise.resolve();
      yield* Effect.flip(reopen);
      f.job.disk.access = original;
      f.change.current = (o) => ({ ...f.current(o), payer: f.other });
      yield* Effect.flip(reopen);
      f.change.current = f.current;
      expect(next.started).toEqual([]);
      expect(yield* Effect.isSuccess(reopen)).toBe(true);
      expect(next.started).toEqual([f.place.folder.path]);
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
