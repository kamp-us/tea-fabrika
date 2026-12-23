import { expect } from "@effect/vitest";
import { CodeHost, HostCommit, RepositoryPath, Settings, type Write } from "@kalfa/codehost";
import * as Memory from "@kalfa/codehost/memory";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { TooMany } from "@kalfa/git/Repository";
import { Path as File } from "@kalfa/git/Tree";
import { EntryId, Ledger } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import {
  Arbitrary,
  ConfigProvider,
  Context,
  Effect,
  HashMap,
  Layer,
  Option,
  Result,
  Schema,
} from "effect";
import { Digest } from "effect/crypto";

import { approve } from "./AccessFile.test-support.ts";
import { readAccess } from "./AccessFile.ts";
import { assemble } from "./build-pack.ts";
import { job, line } from "./Confirmation.test-support.ts";
import { controls } from "./Control.ts";
import { BranchHosts, BranchWrites, Tree } from "./index.ts";
import { native, source, version } from "./Pack.test-support.ts";
import { id, read } from "./Send.test-support.ts";
import { draws, fixture } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

const word = Arbitrary.schema(Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,10}$/u)));
export const cases = {
  ...draws,
  left: word,
  right: word,
  parts: Arbitrary.array(word, { minLength: 2, maxLength: 5 }),
  bytes: Arbitrary.array(Arbitrary.schema(Schema.Int), { minLength: 1, maxLength: 16 }),
};
export const decisions = "os/branch-writes";
export const subject = "program:fabrika/changerequest";
export const branch = Ref.BranchName.make;
export const repo = RepositoryPath.RepositoryPath.make;

export function configuration(
  repository: RepositoryPath.RepositoryPath,
  pattern?: string,
  who = subject,
  env = {},
  configured = repository,
) {
  const rows = [
    "[access]",
    `repository = "${repository}"`,
    "roles = []",
    "rooms = []",
    ...(pattern === undefined ? ["relationships = []"] : []),
    "[access.controls]",
    ...["pause", "resume", "stop", "kill"].map((control) => control + ' = "allow"'),
    ...(pattern === undefined
      ? []
      : [
          "[[access.relationships]]",
          'relation = "pusher"',
          "subject = " + JSON.stringify(who),
          "object = " + JSON.stringify("branches:" + configured + "/" + pattern),
        ]),
  ];
  return readAccess(approve(rows.join("\n"))).pipe(
    Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown(env)),
    Effect.map(({ relationships }) => relationships),
  );
}

export const lab = Effect.fnUntraced(function* (
  draw: Parameters<typeof fixture>[0] & {
    left: string;
    right: string;
    parts: readonly string[];
    bytes: readonly number[];
  },
) {
  const prefix = "A" + draw.left;
  const other = "B" + draw.right;
  const nested = draw.parts.join("/");
  const target = branch(prefix + "/" + nested);
  const repository = repo("org/" + draw.id + "/" + draw.word);
  const base = CommitId.make("a" + draw.id.toString(16).padStart(39, "0"));
  const winner = CommitId.make("b" + draw.word.toString(16).padStart(39, "0"));
  const path = File.make(draw.left + "/file");
  const bytes = Uint8Array.from(draw.bytes);
  const ask = {
    repository,
    on: new HostCommit.NewBranch({ branch: target, parent: base }),
    message: draw.right,
    changes: new Map([[path, bytes]]),
  };
  const projects = yield* fixture(draw);
  const { project, computer, room, host, guest, ledger } = projects;
  const senders = [host, guest] as const;
  const pack = yield* assemble(
    "fabrika",
    ["changerequest", "work/push", "other/changerequest", "deliver"].map((path, i) =>
      native(path, source(path.split("/").at(-1)!, path, []), version(i + draw.id)),
    ),
  ).pipe(Effect.provide(Digest.layerWebCrypto));
  for (const change of pack.changes) yield* projects.change(change);
  const tree = yield* projects.browser();
  const resolve = Effect.fnUntraced(function* (path: string, name: string) {
    const selected = yield* pack
      .inspect("/packs/fabrika" + path, name)
      .pipe(Effect.provideService(Tree, tree));
    return yield* pack.resolve(selected).pipe(Effect.provideService(Tree, tree));
  });
  const entry = yield* resolve("", "changerequest");
  yield* projects.add("public", room, projects.name, "own");
  yield* projects.setup(room);
  yield* projects.grant(room, "user");
  // The runner records the decision under its own current identity, even for a revoked sender.
  const { runner, client } = yield* stamped(Context.make(Ledger, ledger), [host]);
  const issuer = id();
  const submit = (yield* controls({ project, place: computer }, [host])).forRunner(runner, issuer);
  const start = Effect.fnUntraced(function* (
    name = Process.Name.make("worker" + draw.word),
    selected = entry,
    owner: { readonly name: string; readonly id: typeof Process.Id.Type } = {
      name: "root",
      id: issuer,
    },
  ) {
    const registration = id();
    const life = {
      process: name,
      id: registration,
      place: computer,
      program: selected.name,
      parent: { process: owner.name, id: owner.id, pid: Process.Pid.make("root") },
      journal: name + "#" + registration,
    };
    const fact = (body: Schema.Json & { _tag: string }) =>
      runner.append("processes/" + name, EntryId.make(crypto.randomUUID()), {
        type: body._tag,
        body,
      });
    yield* fact({
      ...life,
      _tag: "starting",
      room,
      version: selected.version,
      shutdown: 5,
      request: JSON.stringify([
        owner.id === issuer ? JSON.stringify(["root", issuer]) : owner.id,
        registration,
      ]),
    });
    let pid = Process.Pid.make(crypto.randomUUID());
    yield* fact({ ...life, _tag: "started", pid });
    return {
      name,
      id: registration,
      entry: selected,
      /** Its restarts ran out: no pid is live, and it still holds its name. */
      fall: Effect.suspend(() =>
        Effect.andThen(
          fact({ _tag: "exited", pid, down: true, reason: { _tag: "defect", class: "Stop" } }),
          fact({ _tag: "ended", pid }),
        ),
      ),
      /** The same process under a new pid, as an approved restart starts it. */
      rise: Effect.suspend(() => {
        pid = Process.Pid.make(crypto.randomUUID());
        return fact({ ...life, _tag: "started", pid });
      }),
      stop: fact({ _tag: "closing", process: name, id: registration }),
      /** A person stops it. Its host has not closed it yet. */
      stopping: Effect.suspend(() => {
        const yes = job({ name, id: registration, room, computer }, "stop", registration);
        return Effect.map(submit(line(yes), "prompt", yes), ({ _tag }) =>
          expect(_tag).toBe("ending"),
        );
      }),
      release: fact({ _tag: "released", process: name, id: registration }),
    };
  });
  const current = yield* start();
  const relationships = yield* configuration(repository, prefix + "/**");
  let serial = 0;
  const binding = () => ({
    project,
    computer,
    room,
    senders,
    name: current.name,
    id: current.id,
    entry,
    repository,
    branch: target,
    relationships,
    request: EntryId.make("request" + draw.id),
    attempt: EntryId.make("attempt" + ++serial),
  });
  let initial = Memory.empty;
  for (const commit of [base, winner])
    initial = Result.getOrThrow(
      Memory.hold(initial, repository, commit, { message: "seed", files: new Map(), parents: [] }),
    );
  const context = yield* Layer.build(Memory.layer(initial, { most: Settings.Most.make(10) }));
  const writer = Context.get(context, CodeHost.CommitWriter);
  const store = Memory.get.pipe(
    Effect.provideContext(context),
    Effect.map((h) => HashMap.getUnsafe(h.repositories, repository)),
  );
  const point = (at?: CommitId) =>
    Memory.update((h) => Memory.point(h, repository, target, Option.fromUndefinedOr(at))).pipe(
      Effect.provideContext(context),
      Effect.orDie,
    );
  const rows = read(runner, decisions);
  const calls: string[] = [];
  const writes: Write.Write<"commit">[] = [];
  const hooks = { failRead: false, beforeWrite: Effect.void };
  const local = BranchHosts.local(
    repository,
    {
      readRefs: (ref) =>
        Effect.gen(function* () {
          calls.push("read");
          expect((yield* rows.pipe(Effect.orDie)).at(-1)?.body).toMatchObject({ push: "allowed" });
          if (hooks.failRead) return yield* new TooMany({ limit: "refs", most: 1 });
          const refs = [new Ref.Ref({ name: Ref.RefName.make(ref + "/near"), commit: winner })];
          for (const [name, commit] of (yield* store).branches)
            if (Ref.toRef(name) === ref) refs.push(new Ref.Ref({ name: ref, commit }));
          return refs;
        }),
    },
    Effect.sync(() => {
      calls.push("acquire");
      return CodeHost.CommitWriter.of({
        write: (write) =>
          Effect.gen(function* () {
            calls.push("write");
            writes.push(write);
            yield* hooks.beforeWrite;
            return yield* writer.write(write);
          }),
      });
    }),
  );
  const run = (
    input: unknown = ask,
    b: Parameters<typeof BranchWrites.bind>[0] = binding(),
    log = runner,
  ) =>
    BranchWrites.bind(b)
      .commit(input)
      .pipe(Effect.provideService(Ledger, log), Effect.provideService(BranchHosts, local));
  const uncertain = Memory.update((h) =>
    Result.succeed(Memory.trouble(h, "commit", new Memory.Unclear({ applies: true }))),
  ).pipe(Effect.provideContext(context));
  return {
    ...projects,
    issuer,
    ask,
    base,
    winner,
    prefix,
    other,
    nested,
    repository,
    target,
    entry,
    current,
    path,
    resolve,
    start,
    senders,
    binding,
    runner,
    context,
    local,
    client,
    rows,
    calls,
    writes,
    hooks,
    store,
    point,
    run,
    uncertain,
  };
});
