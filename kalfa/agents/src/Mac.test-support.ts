import { generateKeyPairSync } from "node:crypto";
import { constants } from "node:fs";

import { Change, KeyId, Signed, type Sender } from "@kalfa/identity";
import type { Ledger } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { Cause, Effect, Option, Schema } from "effect";
import { ChildProcessSpawner } from "effect/process";

import { NoSession, type Permissions } from "./index.ts";
import { memory, normal } from "./Ledger.test-support.ts";
import * as Mac from "./mac.ts";
import { type Disk, inspectWith } from "./mac/worker.ts";
import { handshake, options, peer } from "./Peer.test-support.ts";
import {
  first,
  type inputs,
  project as paidBy,
  second,
  setup,
  view,
} from "./Program.test-support.ts";
import {
  type makeTurns,
  type Reply,
  Turns,
  type TurnOperation,
  Work as MacWork,
} from "./program.ts";
import type { Origin } from "./program/work.ts";
import { until } from "./ProgramTurn.test-support.ts";
import { client } from "./Share.test-support.ts";

type Draw = { [K in keyof typeof inputs]: (typeof inputs)[K]["Type"] };
const spawner = ChildProcessSpawner.make(() => Effect.die("unexpected spawn"));
const windowKey = () =>
  KeyId.make(
    "ed25519:" +
      generateKeyPairSync("ed25519")
        .publicKey.export({ format: "der", type: "spki" })
        .subarray(-32)
        .toString("base64url"),
  );
const keys = [windowKey(), windowKey()] as const;
const target = (role: string, input = "note") =>
  Program.make(role, {
    args: {},
    inputs: {
      [input]: Schema.Struct({ line: Schema.String }).annotate({
        actions: [],
        description: "Record a line.",
      }),
    },
    events: {},
    outputs: {},
    startup: { actions: [] },
    needs: [],
  });
const folder = (path: string, inode: number) => ({
  path,
  inode: String(inode),
  device: "1",
});
export const roots = { service: folder("/service", 1), book: folder("/book", 2) };
export const modes = [constants.R_OK, constants.X_OK, constants.W_OK];
export const diskFor = (place: Mac.Place) => {
  const { folder, objects, home, uid } = place;
  const stats = new Map(
    [folder, objects, home, { ...folder, path: folder.path + "/.git", inode: "777777" }].map(
      (f) => [
        f.path,
        {
          dev: BigInt(f.device),
          ino: BigInt(f.inode),
          mode: 0o700n,
          uid: BigInt(uid),
          isDirectory: (): boolean => true,
          isFile: (): boolean => false,
        },
      ],
    ),
  );
  const files = new Map<string, string>();
  const entries: string[] = [];
  const probes: [string, number][] = [];
  const disk: Disk = {
    uid: () => uid,
    euid: () => uid,
    realpath: (path) => Promise.resolve(path),
    stat: (path) =>
      stats.has(path) ? Promise.resolve(stats.get(path)!) : Promise.reject({ code: "ENOENT" }),
    read: (path: string) =>
      files.has(path) ? Promise.resolve(files.get(path)!) : Promise.reject({ code: "ENOENT" }),
    list: () => Promise.resolve(entries),
    access: (path, mode) => {
      probes.push([path, mode]);
      return Promise.reject({ code: "EACCES" });
    },
  };
  const config: Mac.Configuration = { place, login: place.owner, clean: true, inherited: [] };
  return { disk, stats, probes, config, files, entries };
};

export const fixture = Effect.fnUntraced(function* (
  draw: Draw,
  script?: Parameters<typeof peer>[1],
  count = 2,
  requester: "window" | "computer" = "window",
  opened?: { name: string; input: string },
) {
  const session = yield* setup(draw);
  const { request, human, other, process, address, members } = session;
  yield* session.addOther;
  const project = request.project;
  for (const [key, signer] of [
    [keys[0], first],
    [keys[1], second],
  ] as const)
    yield* members.submit(
      yield* Signed.make(
        Change.Granted.make({ project, key, kind: signer === second ? requester : "window" }),
        signer,
      ),
    );
  const membership = yield* view;
  const senders = keys.map((k) => Option.getOrThrow(membership.sender(k)));
  const local = yield* memory();
  const roles = ["builder", "planner", "reviewer"];
  const jobs = Array.from({ length: count }, (_, i) => {
    const n = draw.n + i;
    const root = "/draft-" + n;
    const place: Mac.Place = {
      project,
      owner: human,
      harness: "first",
      uid: 501 + n,
      setup: "worker-" + n,
      folder: folder(root, n * 3),
      objects: folder(root + "/.git/objects", n * 3 + 1),
      home: folder("/home-" + n, n * 3 + 2),
    };
    const p = peer(n, script ?? [...handshake(n), normal, normal, normal]);
    const work = {
      agent: draw.id,
      starter: i === 4 ? human : other,
      room: "room/|:" + draw.text,
      role: roles[i] ?? "builder",
      job: "job/|:" + draw.n + (i === 3 ? "/second" : ""),
    };
    const disk = diskFor(place);
    const after = { inspect: (): void => {} };
    const row: Mac.Workers["rows"][number] = {
      place,
      harness: p.row,
      inspect: (excluded) =>
        inspectWith(disk.disk, disk.config, excluded).pipe(
          Effect.tap(() => Effect.sync(after.inspect)),
        ),
    };
    return { p, work, place, row, after, ...disk };
  });
  const job = jobs[0]!;
  const { work, place, p } = job;
  const origins = new Map<string, Origin>();
  const replies: Reply[] = [],
    errors: Cause.Cause<unknown>[] = [],
    refusals: string[] = [],
    calls: TurnOperation[] = [];
  const clients: Effect.Success<ReturnType<typeof client>>[] = [];
  const messages: unknown[] = [];
  const grants = {
    room: true,
    tool: true,
    start: true,
    delivery: true,
    answer: true,
    permissions: { _tag: "reject" } as Permissions,
  };
  const paid = paidBy();
  const locate = (origin: Origin) =>
    jobs.find((j) => Schema.toEquivalence(MacWork)(j.work, origin.work)) ?? job;
  const callbacks: Parameters<typeof makeTurns<ReturnType<typeof target>, string>>[1] = {
    lookup: (input) =>
      Effect.suspend(() => {
        const origin = origins.get(input.reference);
        return origin && grants.delivery
          ? Effect.succeed({ ...origin, ...input })
          : new NoSession();
      }),
    authorize: (o, a) =>
      a === "start" && !grants.start ? new NoSession() : Effect.succeed(o.work),
    look: (o) => Effect.succeed(o.work),
    open: (o) => ({
      folder: locate(o).place.folder.path,
      permissions: grants.permissions,
      declaration: target(opened?.name ?? o.work.role, opened?.input),
      caller: {
        sender: o.work.agent,
        check: () => Effect.sync(() => grants.tool),
        send: (_, m) =>
          Effect.sync(() => {
            messages.push(m);
          }),
      },
    }),
    transport: (server) =>
      Effect.gen(function* () {
        clients.push(yield* client(server));
        return options(draw.n + jobs.findIndex((j) => j.work.role === server.name)).servers;
      }),
    send: (receipt, message) =>
      Effect.gen(function* () {
        replies.push(receipt);
        return (
          grants.answer &&
          (yield* Effect.isSuccess(process.send(address, message, { id: receipt.token.id })))
        );
      }),
    failure: (cause) =>
      Effect.sync(() => {
        errors.push(cause);
      }),
    project: paid.host,
  };
  const inbox = new Map([
    [other, [] as string[]],
    [human, [] as string[]],
  ]);
  const current = (o: Origin) => ({
    refuse: (r: { readonly _tag: "access" | "separation" }) =>
      Effect.sync(() => {
        inbox.get(o.work.starter)!.push(r._tag);
        refusals.push(r._tag);
      }),
    origin: o,
    senders: [...contributors, senders[o.work.starter === other ? 1 : 0]!],
    owner: human,
    payer: human,
    place: locate(o).place,
  });
  const contributors: Sender[] = [];
  const change: {
    current: (o: Origin) => ReturnType<typeof current>;
    before?: (action: Parameters<Mac.Workers["current"]>[1]) => Effect.Effect<void>;
  } = { current };
  const workers: Mac.Workers = {
    rows: jobs.map((j) => j.row),
    storage: Effect.succeed(roots),
    current: (o, action) =>
      Effect.gen(function* () {
        if (change.before) yield* change.before(action);
        return change.current(o);
      }),
    mayUse: (s) => Effect.sync(() => grants.room || s.actsFor === other),
  };
  const connect = (book: Ledger["Service"] = local, pool = workers) =>
    Mac.make(book, callbacks, pool).pipe(
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    );
  const host = yield* connect();
  const provider = Turns.of({
    ...host.provider,
    call: (op) =>
      Effect.suspend(() => {
        calls.push(op);
        return host.provider.call(op);
      }),
  });
  const summon = (agent: typeof draw.id) =>
    session
      .summon({ ...request, model: { typed: null, resolved: null } }, agent)
      .pipe(Effect.provideService(Turns, provider));
  const { id: start } = yield* summon(draw.id);
  const origin = { start, work, caller: "caller-" + draw.n };
  const prompt = { _tag: "prompt" as const, text: "private-" + draw.n + draw.text };
  const send = Effect.fnUntraced(function* (w = work, text = prompt.text) {
    const o = { ...origin, work: w };
    const data = yield* host.issue(o, { ...prompt, text });
    origins.set(data.reference, o);
    yield* process.send(address, { _tag: "prompt", data }, { id: data.reference });
    return data.reference;
  });
  const finish = Effect.fnUntraced(function* (w = work, text = prompt.text) {
    const ref = yield* send(w, text);
    yield* until(() => replies.some((r) => r.reference === ref) || errors.length > 0);
    return replies.find((r) => r.reference === ref);
  });
  const revoke = (key: KeyId = keys[1]) =>
    Effect.flatMap(Signed.make(Change.Revoked.make({ project, key }), first), members.submit);
  return {
    ...session,
    workers,
    callbacks,
    local,
    job,
    jobs,
    origin,
    work,
    place,
    p,
    prompt,
    paid,
    host,
    connect,
    send,
    finish,
    replies,
    errors,
    inbox,
    refusals,
    calls,
    clients,
    messages,
    grants,
    origins,
    current,
    change,
    contributors,
    senders,
    revoke,
    provider,
    summon,
  };
});
