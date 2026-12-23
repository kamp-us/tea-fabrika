import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { HumanId, ProjectId, Sender, Sheet } from "@kalfa/identity";
import { type Entry, type Transaction } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import {
  Arbitrary,
  Duration,
  Effect,
  FileSystem,
  Logger,
  Option,
  Path,
  Result,
  Schema,
} from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import { assemble } from "./build-pack.ts";
import { job as jobOf, line as command } from "./Confirmation.test-support.ts";
import { Script } from "./index.ts";
import { waitFor } from "./node.test-support.ts";
import { native, source, version } from "./Pack.test-support.ts";
import { id, read } from "./Send.test-support.ts";
import { quiet, until } from "./StartActs.test-support.ts";
import {
  both,
  contract,
  file,
  flow,
  key,
  lab,
  line,
  listener,
  name,
  stamp,
  stop,
} from "./Startup.test-support.ts";
import { openStartup, prepareStartup, StartupHost } from "./startup.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

const changes = name("changes");
const board = name("board");
const one = [changes];
const two = [board, changes];
const history = "os/startup";
const lives = ProcessLedger.streamOf(changes);
const imports = "from /packs/fabrika use listener\n";
const deployed = (repo: string) => file("first", imports + line(repo));
const word = Arbitrary.schema(Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{1,8}$/u)));
const space = Arbitrary.schema(Schema.String.check(Schema.isPattern(/^[ \t]{1,4}$/u)));
const rehearsal = Effect.gen(function* () {
  const path = yield* Path.Path;
  return yield* (yield* FileSystem.FileSystem).readFileString(
    path.resolve(import.meta.dirname, "../../../.kalfa/etc/start.fab"),
  );
}).pipe(Effect.provide(NodeServices.layer));

it.effect.prop(
  "S1 original lines and typed arguments survive independent faults",
  { ...draws, alias: word, gap: space },
  ({ id, order, alias, gap }) =>
    Effect.gen(function* () {
      const { open, calls } = yield* lab(id);
      const p = yield* open;
      const repo = "repo " + id;
      const original = gap + line(repo, "job" + alias) + gap;
      const source = [
        "// start",
        "",
        "from . use config",
        "from ../packs/fabrika use listener",
        original,
        'summon "unfinished',
        "summon config as board",
      ].join(order ? "\r\n" : "\n");
      const reports = yield* p.deploy(file("new", source));
      expect(reports.map((r) => r.status)).toEqual(["started", "refused", "started"]);
      expect(reports[0]?.actual).toMatchObject({
        line: original,
        number: 5,
        deploy: "new",
        name: "job" + alias,
        program: listener,
        version: version(id),
        args: { repo },
      });
      expect(reports[2]?.actual).not.toHaveProperty("args");
      expect(calls[0]).toEqual({
        repo,
        "min-watch-interval": Duration.seconds(10),
        "catch-up-every": Duration.minutes(5),
      });
      expect(calls[1]).toEqual(["init", "config"]);
    }),
  depth,
);

it.effect.prop(
  "S1 bad forms, selections, bindings and arguments never initialize",
  draws,
  ({ id }) =>
    Effect.gen(function* () {
      const { open, calls, state } = yield* lab(id);
      const p = yield* open;
      const target = line("repo");
      const invalid = [
        target.slice(7),
        target.replace(" as changes", ""),
        target.replace("changes", "root"),
        target + "\n" + target,
        "from /packs/fabrika/other use listener\n" + target,
        "summon missing as changes",
        "summon $ref as changes",
        target.replace("--repo", "--other"),
        target.replace("10sec", "bad"),
        "from /packs/fabrika use broken\nsummon broken as changes",
        "from . use stale\nsummon stale as changes",
        "from . use other\nsummon other as changes",
        "from /packs/fabrika use sync_tickets\nsummon sync_tickets with { provider: @changes } as changes",
        "from /packs/fabrika use sync_tickets\nsummon sync_tickets with { provider: @missing } as changes",
        "from /packs/fabrika use sync_tickets\nsummon sync_tickets with { provider: @x } as y\nsummon sync_tickets with { provider: @y } as x",
      ];
      for (const [index, bad] of invalid.entries()) {
        const reports = yield* p.deploy(file("invalid" + index, imports + bad));
        expect(reports.length, bad).toBeGreaterThan(0);
        expect(
          reports.every((r) => r.status === "refused"),
          bad,
        ).toBe(true);
        expect(calls, bad).toEqual([]);
      }
      state.compatible = false;
      const reports = yield* p.deploy(file("incompatible", yield* rehearsal));
      expect(reports.at(-1)?.status).toBe("refused");
      expect(calls).toHaveLength(3);
    }),
  depth,
);

it.effect.prop(
  "S2 project grants select the operation and only the root runner writes history",
  draws,
  ({ id, order }) =>
    Effect.gen(function* () {
      const { open, denied, calls, project, host, raw, ledger, state } = yield* lab(id);
      const personal = {
        ...host,
        computer: { ...host.computer, _tag: "personal" as const, owner: HumanId.make("user") },
      };
      // @ts-expect-error JavaScript may still try installing the entry on a personal computer
      yield* Effect.flip(openStartup.pipe(Effect.provideService(StartupHost, personal)));
      const p = yield* open;
      const client = Sender.cases.command.make({
        actsFor: HumanId.make("member"),
        key: (yield* Sheet.make(Sheet.Label.make("command"))).key,
      });
      const human = yield* stamped(raw, [client]);
      const entry = { type: "forged", body: null, metadata: stamp(project) };
      for (const path of [human.client, human.runner])
        expect((yield* Effect.flip(path.append(history, key("fake"), entry)))._tag).toBe(
          "AdmissionRefused",
        );
      const wrong = "/packs/fabrika/other/listener";
      for (const [i, path] of ["root", listener, wrong].entries()) {
        denied.add(path);
        const reports = yield* p.deploy(
          file(
            "deny" + i,
            (path === wrong ? "from /packs/fabrika/other use listener\n" : imports) + line("x"),
          ),
        );
        expect(reports.at(-1)).toMatchObject({
          status: "refused",
          reason: "The project may not start this program here.",
        });
        denied.delete(path);
      }
      expect(calls).toHaveLength(0);
      state.launch = false;
      denied.add(wrong);
      if (order) denied.add("/packs/fabrika/sync_tickets");
      const reports = yield* p.deploy(file("allow", yield* rehearsal));
      expect(reports.map((r) => r.status)).toEqual([
        "started",
        "started",
        "started",
        order ? "refused" : "started",
      ]);
      const provider = reports[2]!.actual!;
      expect(calls).toHaveLength(order ? 3 : 4);
      if (!order) {
        expect(calls.at(-1)).toEqual(["/packs/fabrika/sync_tickets", provider.id, id]);
        yield* stop(p, host.root, reports[3]!.actual!);
        expect(Option.getOrThrow(yield* p.registry.whereis(board)).id).toBe(provider.id);
      }
      const [loaded] = yield* read(ledger, "os/code");
      const runner = Schema.decodeUnknownSync(
        Schema.Struct({
          registration: Schema.Literal("/bin/runner"),
          version: Schema.NonEmptyString,
        }),
      )(loaded!.body);
      for (const row of yield* read(ledger, history))
        expect(row.metadata).toEqual({ ...stamp(project), build: runner });
      for (const row of yield* read(ledger, lives))
        expect(row.metadata).toEqual({
          ...stamp(project),
          build: { registration: listener, version: version(id) },
        });
    }),
  depth,
);

it.effect.prop(
  "S3 concurrent starts and interrupted answers keep one first ready life and report",
  draws,
  ({ id }) =>
    Effect.gen(function* () {
      for (const cut of ["requested", "claim", "started", "reported", "race", "refused"]) {
        const { open, state, ledger, calls } = yield* lab(id);
        const input = deployed("r" + id);
        if (cut === "refused") state.init = Effect.fail("refused");
        yield* Effect.scoped(
          Effect.gen(function* () {
            const p = yield* open;
            if (cut === "claim") {
              state.init = Effect.never;
              yield* Effect.forkScoped(p.deploy(input));
              yield* waitFor(() => calls.length === 1);
              expect((yield* p.use(key("busy"), one))._tag).toBe("pending");
              return;
            }
            if (cut === "race" || cut === "refused") {
              const a = yield* Effect.all([p.deploy(input), p.deploy(input)], {
                concurrency: "unbounded",
              });
              expect(a[0]).toEqual(a[1]);
              return;
            }
            if (cut === "reported")
              state.ack = Effect.gen(function* () {
                if ((yield* read(ledger, history)).some((e) => e.type === "reported"))
                  return yield* Effect.die("lost acknowledgment");
              }).pipe(Effect.orDie);
            state.change = (tx) => ({
              ...tx,
              read: (stream, after, opts) => {
                const page = tx.read(stream, after, opts);
                if (page.entries.some((e) => e.type === cut)) throw new Error("host cut");
                return page;
              },
            });
            const result = yield* Effect.exit(p.deploy(input));
            expect(result._tag).toBe("Failure");
            if (cut === "reported") expect(yield* read(ledger, history + "/etc")).toHaveLength(1);
          }),
        );
        state.change = (tx) => tx;
        state.ack = Effect.void;
        state.init = Effect.void;
        yield* TestClock.adjust(100);
        const p = yield* open;
        const reports = yield* p.deploy(input);
        expect(reports).toHaveLength(1);
        const rows = yield* read(ledger, lives);
        expect(
          rows.filter((e) => e.type === "starting"),
          cut,
        ).toHaveLength(1);
        const first = rows.find((e) => e.type === "started");
        if (cut === "refused") {
          expect(first).toBeUndefined();
          expect(reports[0]?.status).toBe("refused");
          expect(reports[0]?.actual).toBeUndefined();
        } else {
          const ready = Schema.decodeUnknownSync(ProcessLedger.Started)(first?.body);
          expect(reports[0]?.actual).toMatchObject({
            id: ready.id,
            pid: ready.pid,
            at: first?.arrivedAt,
          });
        }
        const out = yield* read(ledger, history + "/deploy");
        const etc = yield* read(ledger, history + "/etc");
        expect(out.map((r) => r.body)).toEqual(reports);
        expect(etc.map((r) => [r.id, r.body])).toEqual(out.map((r) => [r.id, r.body]));
      }
    }),
  depth,
);

it.effect.prop(
  "S4 edited, removed and stopped names keep their history across retries",
  draws,
  ({ id, order }) =>
    Effect.gen(function* () {
      const { open, root, calls } = yield* lab(id);
      const p = yield* open;
      const a = deployed("x" + id);
      const first = yield* p.deploy(a);
      const actual = first[0]!.actual!;
      expect((yield* p.deploy(file("same", a.source, a.deploy)))[0]?.actual).toEqual(actual);
      const next = imports + line("y" + id);
      const changed = yield* p.deploy(file("edit", next));
      expect(changed[0]).toMatchObject({ status: "changed", actual, line: line("y" + id) });
      expect((yield* p.use(key("live"), one))._tag).toBe("ready");
      expect((yield* p.deploy(file("remove", "")))[0]).toMatchObject({ status: "removed", actual });
      expect(yield* p.deploy(a)).toEqual(first);
      expect((yield* p.use(key("live"), one))._tag).toBe("refused");
      expect((yield* p.use(key("missing"), one))._tag).toBe("refused");
      expect((yield* Effect.flip(p.deploy({ ...a, source: next }))).reason).toBe("conflict");
      yield* stop(p, root, actual);
      const source = order ? a.source : next;
      expect((yield* p.deploy(file("return", source, order ? a.deploy : "next")))[0]?.status).toBe(
        "stopped",
      );
      expect(calls).toHaveLength(1);
      const [b, c] = yield* Effect.all([p.use(key("b"), one), p.use(key("c"), one)], {
        concurrency: "unbounded",
      });
      expect(b).toEqual(c);
      expect(b._tag).toBe("ready");
      if ("starts" in b) {
        expect(b.starts[0]!.id).not.toEqual(actual.id);
        expect(b.starts[0]!.args).toMatchObject({ repo: (order ? "x" : "y") + id });
      }
      expect(calls).toHaveLength(2);
      expect((yield* Effect.flip(p.use(key("b"), []))).reason).toBe("conflict");
    }),
  depth,
);

it.effect.prop(
  "S5 check the full requirement set before starting any missing service",
  draws,
  ({ id }) =>
    Effect.gen(function* () {
      const { open, root, calls, state, denied } = yield* lab(id);
      const p = yield* open;
      const a = yield* p.deploy(file("x", both("x")));
      yield* stop(p, root, a[1]!.actual!);
      denied.add(listener);
      expect(yield* p.use(key("lastDenied"), two)).toMatchObject({
        _tag: "refused",
        name: changes,
        reason: "The project may not start this program here.",
      });
      expect(calls).toHaveLength(2);
      denied.clear();
      yield* p.deploy(file("y", "from . use config\nsummon config as board"));
      expect(yield* p.use(key("missing"), two)).toMatchObject({ _tag: "refused", name: changes });
      expect(yield* p.use(key("local"), [])).toEqual({ _tag: "ready", starts: [] });
      state.root = false;
      expect(yield* p.use(key("await"), [board])).toEqual({ _tag: "pending", name: board });
      state.root = true;
      denied.add("/etc/config");
      expect(yield* p.use(key("unauthorized"), [board])).toMatchObject({
        _tag: "refused",
        reason: "The project may not start this program here.",
      });
      expect(calls).toHaveLength(2);
      denied.clear();
      expect((yield* p.use(key("await"), [board]))._tag).toBe("ready");
    }),
  depth,
);

it.effect.prop(
  "S6 an imported service exhausts retries and holds the full set across reopen and final stop ends its wait",
  draws,
  ({ id, word }) =>
    Effect.gen(function* () {
      const { open, ledger, root, state, member, project, host } = yield* lab(
        id,
        1 + (word % 2),
        "imports",
      );
      expect(host.installation.entries.has("/packs/fabrika/sync_tickets")).toBe(true);
      const original = yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* open;
          const [r] = yield* p.deploy(file("first", both("x" + id)));
          yield* member.append("inbox/" + changes, key("crash"), {
            type: "message",
            body: { _tag: "crash", data: id },
          });
          for (let i = 0; i < 500; i++) {
            if ((yield* read(ledger, lives)).some((e) => e.type === "ended")) break;
            yield* Effect.yieldNow;
          }
          const rows = yield* read(ledger, lives);
          for (const type of ["exited", "owed", "ended"])
            expect(rows.some((e) => e.type === type)).toBe(true);
          const ready = r!.actual!;
          const decision = yield* p.use(key("wait"), two);
          expect(decision).toMatchObject({
            _tag: "waiting",
            for: [ready.id],
            starts: [{ name: board }, ready],
          });
          return ready;
        }),
      );
      const p = yield* open;
      let steps = 0;
      const admit = ledger.transaction((tx) => {
        const d = Result.getOrThrow(p.check(tx, key("wait")));
        if (d._tag === "ready") steps++;
        return d;
      });
      expect((yield* admit)._tag).toBe("waiting");
      for (const state of ["exited", "owed"]) {
        const rows = yield* read(ledger, lives);
        const last = rows.find((e) => e.type === state)!;
        const before = yield* ledger.transaction((tx) =>
          p.check(
            {
              ...tx,
              read: (stream, after, opts) =>
                stream !== lives
                  ? tx.read(stream, after, opts)
                  : {
                      entries: rows.filter(
                        (e) => e.revision > after && e.revision <= last.revision,
                      ),
                      next: Option.none(),
                    },
              head: (stream) => (stream !== lives ? tx.head(stream) : last),
            },
            key("wait"),
          ),
        );
        expect(Result.getOrThrow(before)).toMatchObject({ _tag: "waiting", for: [original.id] });
      }
      expect((yield* p.deploy(file("again", both("z"))))[0]?.status).toBe("waiting");
      const first = (yield* read(ledger, lives)).find((e) => e.type === "started")!;
      const ready = Schema.decodeUnknownSync(ProcessLedger.Started)(first.body);
      const pid = Process.Pid.make("recovered" + id);
      state.launch = false;
      yield* ledger.append(lives, key("started:" + pid), {
        type: "started",
        body: { ...ready, pid },
        metadata: stamp(project),
      });
      expect((yield* admit)._tag).toBe("refused");
      expect(steps).toBe(0);
      state.launch = true;
      expect(yield* admit).toMatchObject({ _tag: "ready", starts: [{ name: board }, original] });
      expect(steps).toBe(1);
      yield* stop(p, root, original);
      expect((yield* p.use(key("fresh"), two))._tag).toBe("ready");
      expect(yield* admit).toEqual({ _tag: "ended", id: original.id });
      expect(steps).toBe(1);
    }),
  depth,
);

const altered =
  (change: (e: Entry) => Entry) =>
  (tx: Transaction): Transaction => ({
    ...tx,
    read: (stream, after, opts) => {
      const page = tx.read(stream, after, { ...opts, limit: 1 });
      return { ...page, entries: page.entries.map(change) };
    },
  });
it.effect.prop(
  "S7 incomplete or inconsistent evidence never licenses work or another launch",
  draws,
  ({ id: n }) =>
    Effect.gen(function* () {
      const { open, state, calls, ledger, project, host } = yield* lab(n);
      const p = yield* open;
      const input = deployed("x" + n);
      const [r] = yield* p.deploy(input);
      state.change = altered((e) => e);
      expect((yield* p.use(key("good"), one))._tag).toBe("ready");
      const valid = r!.actual!;
      const edits: Array<
        [string, Partial<Entry> | ((body: Record<string, Schema.Json>) => Schema.Json)]
      > = [
        ["requested", { id: key("wrong") }],
        ["requested", { body: null }],
        ["requested", { stream: "other" }],
        ["requested", (b) => ({ ...b, project: ProjectId.make("other") })],
        ["requested", (b) => ({ ...b, root: id() })],
        ["requested", (b) => ({ ...b, place: Process.Place.make("elsewhere") })],
        ["starting", (b) => ({ ...b, request: JSON.stringify(["app", "other"]) })],
        ["starting", (b) => ({ ...b, program: "other" })],
        ["starting", (b) => ({ ...b, version: version(n + 1) })],
        ["starting", (b) => ({ ...b, room: "other" })],
        ["starting", (b) => ({ ...b, role: "flow" })],
        ["starting", (b) => ({ ...b, args: { repo: "x" } })],
        ["started", { arrivedAt: valid.at + 1 }],
        ["started", { id: key("wrong") }],
        ["started", (b) => ({ ...b, id: id() })],
        ["started", { body: null }],
      ];
      for (const [i, [type, edit]] of edits.entries()) {
        state.change = altered((e) =>
          e.type !== type
            ? e
            : {
                ...e,
                ...(typeof edit === "function"
                  ? {
                      body: edit(
                        Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Json))(e.body),
                      ),
                    }
                  : edit),
              },
        );
        expect((yield* Effect.flip(p.use(key("bad" + i), one))).reason, type).toBe("history");
      }
      for (const absent of [history, lives]) {
        state.change = (tx) => ({
          ...tx,
          read: (stream, after, opts) =>
            stream === absent ? { entries: [], next: Option.none() } : tx.read(stream, after, opts),
        });
        yield* Effect.flip(p.use(key("absent"), one));
      }
      state.change = (tx) => ({
        ...tx,
        get: (stream, id) => (stream === history + "/etc" ? Option.none() : tx.get(stream, id)),
      });
      expect((yield* Effect.flip(p.use(key("no-report"), one))).reason).toBe("history");
      state.change = () => {
        throw new Error("storage unavailable");
      };
      expect((yield* Effect.flip(p.deploy(input))).reason).toBe("unavailable");
      state.change = (tx) => tx;
      const foreign = id();
      const actor = name("other");
      yield* ledger.append(ProcessLedger.streamOf(actor), key("starting:" + foreign), {
        type: "starting",
        metadata: stamp(project),
        body: {
          _tag: "starting",
          process: actor,
          id: foreign,
          place: host.computer.place,
          journal: actor + "#" + foreign,
          program: listener,
          request: JSON.stringify(["app", "foreign"]),
          shutdown: 5,
        },
      });
      const [result] = yield* p.deploy(file("other", imports + line("x", "other")));
      expect(result?.status).toBe("refused");
      expect(result?.actual).toBeUndefined();
      expect(calls).toHaveLength(1);
      expect((yield* read(ledger, lives)).filter((e) => e.type === "starting")).toHaveLength(1);
    }),
  depth,
);
it.effect.prop(
  "S2 each recipient uses its own binding for a shared operation",
  draws,
  ({ id }) =>
    Effect.gen(function* () {
      for (const reverse of [false, true]) {
        const { open, calls } = yield* lab(id, 0, "shared", reverse);
        const p = yield* open;
        const reports = yield* p.deploy(
          file(
            "shared",
            [
              "from . use config",
              "from /packs/fabrika use sync_tickets, mirror",
              "summon config as first",
              "summon config as second",
              "summon sync_tickets with { provider: @first } as tracker",
              "summon mirror with { provider: @second } as copy",
            ].join("\n"),
          ),
        );
        expect(reports.map((r) => r.status)).toEqual(["started", "started", "started", "started"]);
        expect(calls.slice(2)).toEqual([
          ["/packs/fabrika/sync_tickets", reports[0]!.actual!.id, id],
          ["/packs/fabrika/mirror", reports[1]!.actual!.id, id],
        ]);
      }
    }),
  depth,
);

it.effect.prop(
  "S5 a missing sibling blocks every provider in either order",
  draws,
  ({ id }) =>
    Effect.gen(function* () {
      for (const reverse of [false, true]) {
        const { open, calls, state } = yield* lab(id, 0, "siblings", reverse);
        const p = yield* open;
        state.root = false;
        yield* p.deploy(
          file(
            "siblings",
            [
              "from . use config",
              "from /packs/fabrika use sync_tickets",
              "summon config as board",
              "summon sync_tickets with { provider: @board, other: @missing } as tracker",
            ].join("\n"),
          ),
        );
        state.root = true;
        expect(yield* p.use(key("work"), [name("tracker")])).toMatchObject({
          _tag: "refused",
          name: "missing",
        });
        expect(calls).toEqual([]);
      }
    }),
  depth,
);

it.effect.prop(
  "S3 one project registry restores a room flow alongside a service",
  draws,
  ({ id }) =>
    Effect.gen(function* () {
      const { open, root, state } = yield* lab(id);
      const shared = name("shared");
      const targets = [shared, changes];
      const before = yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* open;
          expect(state.opens).toBe(1);
          yield* p.registry.start(
            { name: shared, room: "public", role: "flow", program: flow },
            { id: "room", root, caller: { name: "root", pid: Process.Pid.make("caller") } },
          );
          yield* p.deploy(deployed("repo" + id));
          return yield* Effect.forEach(targets, (t) =>
            Effect.map(p.registry.whereis(t), (o) => Option.getOrThrow(o).id),
          );
        }),
      );
      const p = yield* open;
      expect(state.opens).toBe(2);
      for (const [index, t] of targets.entries())
        expect(Option.getOrThrow(yield* p.registry.whereis(t)).id).toBe(before[index]);
    }),
  depth,
);

it.effect.prop(
  "S2 installed scripts share an imported runner and keep their borrowed provider and children on reopen",
  draws,
  ({ id, order }) =>
    Effect.gen(function* () {
      const { open, ledger, member, calls } = yield* lab(id, 0, "script", order);
      const tracker = name("tracker");
      const starts = yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* open;
          const source =
            (yield* rehearsal) +
            "\nfrom /packs/fabrika use outer\nsummon outer with { provider: @board } as parent";
          const reports = yield* p.deploy(file("script", source));
          expect(reports.map((r) => r.status)).toEqual([
            "started",
            "started",
            "started",
            "started",
            "started",
          ]);
          const provider = reports[2]!.actual!;
          const actual = reports[3]!.actual!;
          expect(actual.bindings).toEqual([{ role: "provider", name: board, id: provider.id }]);
          const rows = yield* read(ledger, ProcessLedger.streamOf(tracker));
          expect(rows.find((e) => e.type === "starting")?.body).toMatchObject({
            role: "root",
            args: {
              name: tracker,
              version: actual.version,
              borrowed: [{ role: "provider", name: board, id: provider.id, room: provider.room }],
            },
          });
          yield* member.append("inbox/" + tracker, key("wake"), {
            type: "message",
            body: { _tag: "@wake" },
          });
          yield* waitFor(() => calls.includes("tick"));
          const parent = reports[4]!.actual!;
          const nested = Script.childName(parent.id, 0);
          const child = Effect.fnUntraced(function* (name: typeof Process.Name.Type) {
            return { name, id: Option.getOrThrow(yield* p.registry.whereis(name)).id };
          });
          yield* member.append("inbox/" + parent.name, key("start-parent"), {
            type: "message",
            body: { _tag: "@wake" },
          });
          yield* waitFor(() => calls.includes(nested));
          const inner = yield* child(nested);
          yield* member.append("inbox/" + nested, key("start-inner"), {
            type: "message",
            body: { _tag: "@wake" },
          });
          yield* waitFor(() => calls.filter((c) => c === "tick").length === 2);
          return [
            provider,
            actual,
            parent,
            inner,
            yield* child(Script.childName(actual.id, 0)),
            yield* child(Script.childName(inner.id!, 0)),
          ];
        }),
      );
      const p = yield* open;
      for (const target of starts)
        expect(Option.getOrThrow(yield* p.registry.whereis(target.name)).id).toBe(target.id);
    }),
  depth,
);

it.effect.prop(
  "V6 project startup records each loaded service before its claim and settlement",
  draws,
  ({ id }) =>
    Effect.gen(function* () {
      const { open, ledger, root } = yield* lab(id);
      const host = yield* open;
      const [report] = yield* host.deploy(deployed("repo"));
      expect(report?.status).toBe("started");
      const service = report!.actual!;
      yield* stop(host, root, service);
      const build = { registration: listener, version: version(id) };
      const facts = yield* read(ledger, lives);
      const journal = yield* read(ledger, "journal/" + changes + "#" + service.id);
      expect(facts.at(-1)?.type).toBe("released");
      expect(journal[0]?.type).toBe("opened");
      const loaded = yield* read(ledger, "os/code");
      const load = loaded.find(
        (row) =>
          row.type === "code.loaded" &&
          Schema.is(Schema.Struct({ registration: Schema.Literal(listener) }))(row.body),
      );
      for (const row of [...facts, ...journal]) {
        expect(row.metadata.build, row.type).toMatchObject(build);
        expect(row.position).toBeGreaterThan(load!.position);
      }
      for (const row of yield* read(ledger, history))
        expect(row.metadata.build).toMatchObject({ registration: "/bin/runner" });
      expect(loaded[0]?.body).toMatchObject({ registration: "/bin/runner" });
    }).pipe(Effect.scoped),
  depth,
);

// O7. Plants: in fabsh `inspectScript`, derive the script's needs from its own `use` lines only (drop the outstanding operation uses), and
// every part is red; drop the `serves` check of a script's provider in `ProjectStart`, and the part with a program that does not
// serve the role is red.
it.effect.prop(
  "O7 property: a start file's with reaches a role only a nested step needs, and a start line missing that role, or naming a program that does not serve it, refuses before anything starts",
  draws,
  ({ id, order }) =>
    Effect.gen(function* () {
      const { open, ledger, calls } = yield* lab(id, 0, "relay", order);
      const p = yield* open;
      const relay = name("relay");
      const prefix = "from . use config\nfrom /packs/fabrika use relay\nsummon config as board\n";
      const missing = yield* p.deploy(file("missing", prefix + "summon relay as relay"));
      expect(missing.at(-1)).toMatchObject({ status: "refused" });
      // The missing role is the reason, not a right the project lacks.
      expect(missing.at(-1)?.reason).toContain('"provider"');
      expect(missing.at(-1)).not.toMatchObject({
        reason: "The project may not start this program here.",
      });
      expect(yield* read(ledger, ProcessLedger.streamOf(relay))).toEqual([]);
      const wrong = yield* p.deploy(
        file(
          "wrong",
          "from /packs/fabrika use relay\nfrom /packs/fabrika/tickets/providers use local\n" +
            "summon local as spare\nsummon relay with { provider: @spare } as relay",
        ),
      );
      const answer = wrong.find((r) => r.name === relay);
      expect(answer).toMatchObject({ status: "refused" });
      // The reason names the role, the operation and what about it did not fit.
      for (const word of [
        "provider",
        contract.operation,
        "differs: " + (order ? "version" : "operation"),
      ])
        expect(answer?.reason).toContain(word);
      expect(yield* read(ledger, ProcessLedger.streamOf(relay))).toEqual([]);
      const reports = yield* p.deploy(
        file("bound", prefix + "summon relay with { provider: @board } as relay"),
      );
      // `spare` left the file, and `removed` only reports that it still runs.
      expect(reports.map((r) => [r.name, r.status])).toEqual([
        [name("board"), "running"],
        [relay, "started"],
        [name("spare"), "removed"],
      ]);
      const board = reports[0]!.actual!;
      const rows = yield* read(ledger, ProcessLedger.streamOf(relay));
      expect(rows.find((e) => e.type === "starting")?.body).toMatchObject({
        args: {
          borrowed: [{ role: "provider", name: name("board"), id: board.id, room: board.room }],
        },
      });
      expect(calls.filter((c) => typeof c === "string" && c.startsWith("flow/"))).toEqual([]);
      // With no `with`, a script's own `use @provider` is the program its own job names so, which has to serve what its steps need.
      const own = yield* lab(id, 0, "script", order);
      const [, other] = yield* (yield* own.open).deploy(
        file(
          "other",
          "from /packs/fabrika use sync_tickets\nfrom . use config\n" +
            "summon config as provider\nsummon sync_tickets as mine",
        ),
      );
      expect(other).toMatchObject({ name: name("mine"), status: "started" });
    }),
  depth,
);

// O39. Plant: start the project's programs without what each installed version serves, and the job waits for its provider for good.
it.effect.prop(
  "O39 property: in an opened project a script job knows what its running provider serves, and starts the step that needs it",
  draws,
  ({ id }) =>
    Effect.gen(function* () {
      const { open, ledger, member } = yield* lab(id, 0, "relay");
      const p = yield* open;
      const [, relay] = yield* p.deploy(
        file(
          "bound",
          "from . use config\nfrom /packs/fabrika use relay\nsummon config as board\nsummon relay with { provider: @board } as relay",
        ),
      );
      yield* member.append("inbox/" + relay!.actual!.name, key("wake"), {
        type: "message",
        body: { _tag: "@wake" },
      });
      const leaf = Script.childName(relay!.actual!.id, 0);
      // Real time, for a step that should have started and did not.
      const pause = Effect.promise(() => new Promise((done) => setTimeout(done, 20)));
      const rows = read(ledger, ProcessLedger.streamOf(leaf));
      let found = yield* rows;
      for (let n = 0; found.length === 0 && n < 150; n++) {
        yield* pause;
        found = yield* rows;
      }
      expect(found[0]?.type, "the step's start").toBe("starting");
    }),
  depth,
);

// O42. Plants: compare the program of an explicit `with` with one the project names; leave a role with no program out of what a line must
// bind.
it.effect.prop(
  "O42 property: a start file's with chooses the program for a script's own use @provider, which the project names no program for, and the script runs with it",
  draws,
  ({ id, order }) =>
    Effect.gen(function* () {
      const { open, member, calls } = yield* lab(id, 0, "script", order);
      const p = yield* open;
      const board =
        "from . use config\nfrom /packs/fabrika use sync_tickets\nsummon config as board\n";
      const alone = yield* p.deploy(file("alone", board + "summon sync_tickets as mine"));
      expect(alone.at(-1)).toMatchObject({ name: name("mine"), status: "refused" });
      const [, mine] = yield* p.deploy(
        file("with", board + "summon sync_tickets with { provider: @board } as mine"),
      );
      expect(mine).toMatchObject({ name: name("mine"), status: "started" });
      yield* member.append("inbox/mine", key("wake"), {
        type: "message",
        body: { _tag: "@wake" },
      });
      const started = yield* Effect.exit(waitFor(() => calls.includes("tick")));
      expect(started._tag, "its step started").toBe("Success");
    }).pipe(Effect.scoped),
);

// S12. Plant: take the mark off a provider's call, and the start is answered for good.
it.effect.prop(
  "S12 a provider's trouble while a program starts saves no end, and the program starts at the next open",
  draws,
  ({ id }) =>
    Effect.gen(function* () {
      const { open, calls, ledger, state } = yield* lab(id);
      state.supplied = Effect.die(new Error("trouble"));
      yield* Effect.exit(
        Effect.scoped(
          Effect.flatMap(open, (p) =>
            Effect.flatMap(rehearsal, (text) => p.deploy(file("first", text))),
          ),
        ),
      );
      const facts = Effect.map(read(ledger, ProcessLedger.streamOf(name("tracker"))), (rows) =>
        rows.map((row) => row.type),
      );
      expect(yield* facts).toEqual(["starting"]);
      state.supplied = Effect.void;
      calls.length = 0;
      yield* open;
      // The open does not wait for its `init`, which may end after it.
      const saved = yield* Effect.repeat(Effect.andThen(Effect.yieldNow, facts), {
        until: (rows) => rows.length > 1,
      });
      expect(saved).toEqual(["starting", "started"]);
      expect(calls).toContainEqual(["/packs/fabrika/sync_tickets", expect.anything(), id]);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: read the starter only from a person's stamp, and it is red: the question fails as unavailable.
it.effect.prop(
  "S8 a person is asked about, and can stop or kill, a job no person started, and the question names the start file",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw.id);
      const p = yield* f.open;
      const [report] = yield* p.deploy(deployed("repo"));
      const { id: job, room } = report!.actual!;
      const { submit } = yield* f.controller;
      const to = { name: changes, id: job, room, computer: f.host.computer.place };
      const action = draw.order ? "stop" : "kill";
      const ask = jobOf(to, action, "ask", { _tag: "ask" });
      expect(yield* submit(command(ask), "prompt", ask)).toMatchObject({
        _tag: "confirmationRequired",
        question: {
          details: expect.arrayContaining([action + " @changes · started by the start file"]),
        },
      });
      const yes = jobOf(to, action, "yes");
      expect((yield* submit(command(yes), "prompt", yes))._tag).toBe("ending");
      const rows = yield* read(f.ledger, "os/endings");
      expect(rows).toMatchObject([{ body: { choice: { target: { id: job } } } }]);
      expect(JSON.stringify(rows)).not.toContain('"starter"');
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S-A a start-file script's own wait ends at its deadline for somebody who lost access meanwhile, and starts nothing",
  draws,
  ({ id }) =>
    Effect.gen(function* () {
      const { open, ledger, root, member, revoke, calls } = yield* lab(id, 0, "imports");
      const p = yield* open;
      const [, board, tracker] = yield* p.deploy(
        file(
          "wait",
          both("x" + id) +
            "\nfrom /packs/fabrika use sync_tickets\nsummon sync_tickets with { provider: @board } as tracker",
        ),
      );
      expect(tracker).toMatchObject({ name: name("tracker"), status: "started" });
      const stream = ProcessLedger.streamOf(name("tracker"));
      const types = Effect.map(read(ledger, stream), (rows) => rows.map((e) => e.type));
      yield* stop(p, root, board!.actual!);
      yield* member.append("inbox/tracker", key("wake"), {
        type: "message",
        body: { _tag: "@wake" },
      });
      yield* until(Effect.map(read(ledger, "os/binding-deadlines"), (rows) => rows.length > 0));
      yield* revoke;
      yield* TestClock.adjust("14 minutes");
      yield* quiet;
      expect(yield* types).toEqual(["starting", "started"]);
      yield* TestClock.adjust("1 minute");
      yield* until(Effect.map(types, (all) => all.length > 2));
      expect(yield* types).toContain("exited");
      expect(calls).not.toContain("tick");
    }).pipe(Effect.scoped),
  depth,
);

// Nobody stands behind a line of the start file, so there is nobody to send a start message as.
it.effect.prop(
  "ST4 a start line for a program that only works for its starter is refused, and the others start with no message",
  draws,
  ({ id, order }) =>
    Effect.gen(function* () {
      const { open, calls, ledger } = yield* lab(id, 0, "message", order);
      const summons = ["summon once as alone", "summon both as mixed", "summon config as board"];
      const deployed = file(
        "message",
        [
          "from /packs/fabrika use once, both",
          "from . use config",
          ...(order ? summons.toReversed() : summons),
        ].join("\n"),
      );
      for (let life = 0; life < 2; life++)
        yield* Effect.scoped(
          Effect.gen(function* () {
            const p = yield* open;
            const reports = yield* p.deploy(deployed);
            expect(reports).toHaveLength(3);
            for (const [alias, said] of [
              ["alone", { status: "refused", reason: expect.stringContaining("person") }],
              ["mixed", { status: "started" }],
              ["board", { status: "started" }],
            ] as const)
              expect(
                reports.find((r) => r.name === alias),
                alias,
              ).toMatchObject(said);
            expect(yield* p.registry.whereis(name("alone"))).toEqual(Option.none());
          }),
        );
      const inits = calls.filter((c) => JSON.stringify(c).includes("init"));
      expect(new Set(inits.map((c) => JSON.stringify(c)))).toEqual(
        new Set(['["init","both"]', '["init","config"]']),
      );
      expect(calls.filter((c) => JSON.stringify(c).includes("@wake"))).toEqual([]);
      for (const alias of ["alone", "mixed", "board"])
        expect(yield* read(ledger, "inbox/" + alias)).toEqual([]);
    }),
  depth,
);

// D15. Plants: leave the check out; skip it for a line with no `with`; ask it although the line gives a value; look for the program's name alone.
it.effect.prop(
  "D15 property: a start line whose program has no accepted answer is refused before it starts, chosen by a `with` or by the role's own name, and takes that program's own answer once there is one",
  draws,
  ({ id, order }) =>
    Effect.gen(function* () {
      const { open, ledger, member, calls } = yield* lab(id, 0, "default");
      const p = yield* open;
      const urgent = "/packs/fabrika/tickets/providers/urgent";
      const answer = (program: string, at: number, seconds: number, operation = "maxAge") => ({
        program,
        operation,
        version: version(at),
        answer: { _tag: "Millis", value: seconds * 1000 },
        source: "project file" as const,
      });
      const source = [
        "from . use config",
        "from /packs/fabrika use land",
        "from /packs/fabrika/tickets/providers use urgent",
        "summon config as config",
        "summon urgent as spare",
        "summon land as plain",
        "summon land --age 45sec with { config: @spare } as given",
        "summon land with { config: @spare } as other",
      ].join("\n");
      const own = answer("/etc/config", 1, 300);
      const why = "@spare has no accepted answer for maxAge, so --age cannot ask it. Supply --age.";
      for (const [i, answers] of [
        undefined,
        [],
        [own],
        [own, answer(urgent, 4, 30)],
        [own, answer(urgent, 3, 30, "minAge")],
      ].entries()) {
        const reports = yield* p.deploy({
          ...file("none" + i, source),
          ...(answers && { answers }),
        });
        const old = i ? "running" : "started";
        // The role's own name is a choice like any other: it starts once its own program's answer is there.
        const plain = i < 2 ? "refused" : i === 2 ? "started" : "running";
        expect(reports.map((r) => r.status)).toEqual([old, old, plain, old, "refused"]);
        if (i < 2) expect(reports[2]!.reason).toBe(why.replace("@spare", "@config"));
        expect(reports.at(-1)!.reason).toBe(why);
      }
      const seconds = 30 + id;
      const last = [own, answer(urgent, 3, seconds)];
      const reports = yield* p.deploy({
        ...file("accepted", source),
        answers: order ? last : last.toReversed(),
      });
      expect(reports.at(-1)!.status).toBe("started");
      yield* member.append("inbox/other", key("wake-other"), {
        type: "message",
        body: { _tag: "@wake" },
      });
      const built = () => calls.filter((call) => Array.isArray(call) && call[0] === "build");
      yield* until(Effect.sync(() => built().length === 1));
      expect(built()).toEqual([["build", Duration.seconds(seconds)]]);
      expect((yield* read(ledger, "os/defaults")).map((row) => row.body)).toMatchObject([
        { request: { program: urgent, version: version(3) }, activation: "accepted" },
      ]);
    }),
  depth,
);

// D14, D3 and D11 through a start file. Plants: take the answer or the id from the start's own `Choice.activation`; skip the check of a chosen program's
// answer at the start.
it.effect.prop(
  "D14 property: a start line may leave a default out, and a job reserved under one activation and first asked after the next takes the next one's answer, source and id",
  draws,
  ({ id, order }) =>
    Effect.gen(function* () {
      const { open, ledger, member, calls, project } = yield* lab(id, 0, "default");
      const p = yield* open;
      const land = name("t7");
      const answer = (seconds: number, source: "project file" | "start flag") => ({
        program: "/etc/config",
        operation: "maxAge",
        version: version(1),
        answer: { _tag: "Millis", value: seconds * 1000 },
        source,
      });
      const lines = (...more: string[]) =>
        [
          "from . use config",
          "from /packs/fabrika use land",
          "from /packs/fabrika/tickets/providers use local",
          "summon config as config",
          "summon land as t7",
          ...more,
        ].join("\n");
      const x = yield* p.deploy({ ...file("x", lines()), answers: [answer(10, "start flag")] });
      expect(x.map((r) => r.status)).toEqual(["started", "started"]);
      expect(x[1]!.actual).toMatchObject({ activation: "x", launch: { args: {} } });
      const y = yield* p.deploy({
        ...file(
          "y",
          lines(
            "summon land --age 45sec as given",
            "summon land --age 5mni as wrong",
            "summon local as spare",
            `summon land ${order ? "--age 45sec " : ""}with { config: @spare } as other`,
          ),
        ),
        answers: [answer(20 + id, "project file")],
      });
      expect(y.map((r) => r.status)).toEqual([
        "running",
        "running",
        "started",
        "refused",
        "started",
        "refused",
      ]);
      // A program chosen with `with` must answer the default too, also when this line gives a value.
      expect(y.at(-1)!.reason).toBe("@spare does not answer maxAge, so --age cannot ask for it.");
      const built = () => calls.filter((call) => Array.isArray(call) && call[0] === "build");
      const wake = (to: string) =>
        member.append("inbox/" + to, key("wake-" + to), {
          type: "message",
          body: { _tag: "@wake" },
        });
      expect(yield* read(ledger, "os/defaults")).toEqual([]);
      yield* wake(land);
      yield* until(Effect.sync(() => built().length === 1));
      expect(built()).toEqual([["build", Duration.seconds(20 + id)]]);
      const rows = yield* read(ledger, "os/defaults");
      const job = y[1]!.actual!;
      expect(rows.map((row) => row.body)).toMatchObject([
        {
          request: {
            from: { name: land, id: job.id, room: job.room },
            to: { name: "config", id: y[0]!.actual!.id, room: "etc" },
            program: "/etc/config",
            version: version(1),
            operation: "maxAge",
          },
          answer: { _tag: "Millis", value: (20 + id) * 1000 },
          source: "project file",
          activation: "y",
        },
      ]);
      expect(rows[0]!.metadata).toMatchObject(stamp(project));
      yield* wake("given");
      yield* until(Effect.sync(() => built().length === 2));
      expect(built()[1]).toEqual(["build", Duration.seconds(45)]);
      expect(yield* read(ledger, "os/defaults")).toHaveLength(1);
    }),
  depth,
);

// M2 through a start file. Plant: take the interval from the latest start line, and the job runs.
it.effect.prop(
  "M2 property: a job is refused for the interval its running listener was started with, also when the start file now says a shorter one",
  draws,
  ({ id }) =>
    Effect.gen(function* () {
      const told: string[] = [];
      const logger = Logger.map(Logger.formatStructured, ({ message }) => {
        told.push(Array.isArray(message) ? message.join(" ") : String(message));
      });
      const { open, member, calls, ledger } = yield* lab(id, 0, "default");
      yield* Effect.gen(function* () {
        const p = yield* open;
        const lines = (every: string, ...more: string[]) =>
          [
            "from . use config",
            "from /packs/fabrika use listener, follow",
            line("r").replace("10sec", every),
            ...more,
          ].join("\n");
        yield* p.deploy(file("slow", lines("60sec")));
        const reports = yield* p.deploy(
          file(
            "fast",
            lines("10sec", "summon follow --age 30sec with { provider: @changes } as job"),
          ),
        );
        expect(reports.map((r) => r.status)).toEqual(["changed", "started"]);
        yield* member.append("inbox/job", key("wake-job"), {
          type: "message",
          body: { _tag: "@wake" },
        });
        const job = ProcessLedger.streamOf(name("job"));
        const over = () =>
          Effect.map(read(ledger, job), (rows) => rows.some((row) => row.type === "released"));
        const started = () => calls.some((call) => Array.isArray(call) && call[0] === "watcher");
        yield* until(Effect.map(over(), (ended) => ended || started()));
        expect(started()).toBe(false);
        expect(told.filter((text) => text.includes("Step "))).toEqual([
          "Step w needs watch from @provider checked every 30sec, but @provider checks no more often than every 1min. Give 1min or longer.",
        ]);
      }).pipe(Effect.provide(Logger.layer([logger])));
    }),
  depth,
);

// Plant: let a start with a launch change version, and this is red.
it.effect.prop(
  "D14 property: a script's job never changes version, so no version can bring an argument it was never asked for",
  draws,
  ({ id }) =>
    Effect.gen(function* () {
      const registration = "/packs/fabrika/land";
      const builds: NonNullable<StartupHost["Service"]["replacements"]>[number][] = [];
      const { open, host } = yield* lab(id, 0, "default", false, { builds });
      const land = host.installation.entries.get(registration)!;
      const to = version(20);
      // A later build of that name which is no script: only the job's own launch stands in its way.
      const pack = yield* assemble("fabrika", [native("land", source("land", "land", []), to)]);
      const restart = ProcessLedger.restartAfter([]);
      const { entries } = yield* prepareStartup({
        packs: [pack],
        restart,
        changes: [],
        direct: [],
      });
      expect(entries.get(registration)!.source).toEqual(land.source);
      builds.push(entries.get(registration)!);
      const p = yield* open;
      const lines = `from . use config
from /packs/fabrika use land
summon config as config
summon land as t7`;
      const accepted = {
        program: "/etc/config",
        operation: "maxAge",
        version: version(1),
        answer: { _tag: "Millis", value: 1000 },
        source: "project file" as const,
      };
      const [, job] = yield* p.deploy({ ...file("x", lines), answers: [accepted] });
      const start = job!.actual!;
      expect(land.plan?.defaults.map(({ arg }) => arg)).toEqual(["age"]);
      const change = { name: start.name, id: start.id, registration, from: start.version, to };
      expect(yield* p.changeService({ request: key("change"), ...change })).toMatchObject({
        _tag: "refused",
        reason: "Service or replacement unavailable.",
      });
    }).pipe(Effect.provide(Digest.layerWebCrypto)),
  depth,
);
