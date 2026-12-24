import { createHash, generateKeyPairSync } from "node:crypto";

import { Change, KeyId, Signed, type Sender } from "@kalfa/identity";
import { Ledger } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import {
  type Cause,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Option,
  Schema,
  Scope,
  Stream,
} from "effect";
import { ChildProcessSpawner } from "effect/process";

import { computer, image } from "./Containers.test-support.ts";
import { NoSession, type Permissions } from "./index.ts";
import { memory, normal } from "./Ledger.test-support.ts";
import type { AgentsUnavailable } from "./ledger.ts";
import * as Mac from "./mac.ts";
import { options, peer, type Wire } from "./Peer.test-support.ts";
import {
  first,
  type inputs,
  project as paidBy,
  second,
  setup,
  view,
} from "./Program.test-support.ts";
import { type Reply, Turns, type TurnOperation } from "./program.ts";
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
export const keys = [windowKey(), windowKey()] as const;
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
/** Places in a worker's life where it can end, in the order it reaches them. */
export const points = [
  "asked first",
  "after making",
  "before make",
  "after make",
  "after began",
  "before open",
  "after open",
  "in fill",
  "after fill",
  "after filled",
  "in the sign-in",
  "after the sign-in",
  "asked again",
  "at the harness",
  "after opened",
  "after ready",
  "after dispatch",
  "after ended",
] as const;
/** The same for the removal of a home, which begins with `finish`. No start of a turn gets to one of these. */
export const removals = [
  "in the judge",
  "after removing",
  "before remove",
  "after remove",
  "after removed",
] as const;
export type Point = (typeof points)[number] | (typeof removals)[number];

/** A process that ends at its point: nothing it calls answers any more, and it cleans nothing up. */
export const ending = (at: Point | undefined, ended = () => {}) => {
  let gone = false;
  const here = (point?: string) =>
    Effect.suspend(() => {
      if (!gone && point !== undefined && point === at) {
        gone = true;
        ended();
      }
      return gone ? Effect.never : Effect.void;
    });
  return {
    here,
    gone: () => gone,
    end: () => {
      gone = true;
    },
  };
};
/** The private book as one process sees it. */
export const seen = (book: Ledger["Service"], { here }: ReturnType<typeof ending>) =>
  Ledger.of({
    ...book,
    append: (name, id, row, options) =>
      here().pipe(
        Effect.andThen(book.append(name, id, row, options)),
        Effect.tap(() => here("after " + row.type)),
      ),
    read: (...args) => Stream.unwrap(Effect.as(here(), book.read(...args))),
    wait: (...args) => Effect.andThen(here(), book.wait(...args)).pipe(Effect.tap(() => here())),
    transaction: (step) =>
      Effect.suspend(() => {
        const saved: string[] = [];
        return here().pipe(
          Effect.andThen(
            book.transaction((tx) => {
              saved.length = 0;
              return step({
                ...tx,
                append: (name, id, row) => {
                  saved.push(row.type);
                  return tx.append(name, id, row);
                },
              });
            }),
          ),
          Effect.tap(() => Effect.forEach(saved, (type) => here("after " + type))),
        );
      }),
  });

/** What the plan says a job's home is called: SHA-256 of the job's key. */
export const homeOf = ({ start, work }: Pick<Origin, "start" | "work">) => {
  const { starter, room, agent, role, job } = work;
  const digest = createHash("sha256")
    .update(JSON.stringify([start, starter, room, agent, role, job]))
    .digest("hex");
  return { digest, folder: "/session/" + digest, name: "kalfa-" + digest.slice(0, 32) };
};

const small = { bytes: 10_000, time: Duration.seconds(5) };
/** Writes one file of a stand-in home, over standard input. */
export const put = (home: Mac.SessionHome, name: string, text: string) =>
  home.read(["put", name], small, Stream.make(new TextEncoder().encode(text)));
export const said = <E>(home: Mac.SessionHome<E>, ...args: readonly [string, ...string[]]) =>
  home.read(args, small).pipe(Effect.map((bytes) => new TextDecoder().decode(bytes)));

/** Puts the two halves of the check in one place, as `Mac.make` does, or in two. */
export type Install = typeof Mac.make<ReturnType<typeof target>, string>;
export const fixture = Effect.fnUntraced(function* (
  draw: Draw,
  script?: Parameters<typeof peer>[1],
  count = 2,
  requester: "window" | "computer" = "window",
  opened?: { name: string; input: string },
  install: Install = Mac.make,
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
  /** How a harness answers a prompt when the law gives it no script of its own. */
  const answers = { prompt: (wire: Wire, _text: string): void => wire.respond(normal) };
  /** What each session is told before its first prompt, and whether its harness says it takes that. */
  const brief: {
    of: (origin: Origin) => Effect.Effect<string | null, NoSession | AgentsUnavailable>;
    taken: boolean;
  } = { of: () => Effect.succeed(null), taken: true };
  /** Known once the agent has started, which is before any prompt. */
  let start: Origin["start"];
  const jobs = Array.from({ length: count }, (_, i) => {
    const n = draw.n + i;
    const wires: Wire[] = [];
    const p: ReturnType<typeof peer> = peer(
      n,
      script ??
        Array.from({ length: 40 }, () => (wire: Wire) => {
          const { method, params } = p.calls.at(-1)!;
          if (method === "initialize")
            return wire.respond({
              protocolVersion: 1,
              agentCapabilities: {
                sessionCapabilities: { resume: {}, ...(brief.taken ? { systemPrompt: {} } : {}) },
              },
            });
          if (method !== "session/prompt") return wire.respond({ sessionId: p.remote });
          wires.push(wire);
          return answers.prompt(wire, Object(params).prompt[0].text);
        }),
    );
    const work = {
      agent: draw.id,
      starter: i === 4 ? human : other,
      room: "room/|:" + draw.text,
      role: roles[i] ?? "builder",
      job: "job/|:" + draw.n + (i < 3 || i === 4 ? "" : "/" + i),
    };
    return {
      p,
      work,
      wires,
      get home() {
        return homeOf({ start, work });
      },
    };
  });
  const job = jobs[0]!;
  const { work, p } = job;
  const box = computer();
  /** What the project puts into each home, how often, and whether an agent had been there. */
  const fills: { readonly job: string; readonly found: string; readonly used: boolean }[] = [];
  const signIns: { readonly origin: Origin; readonly owner: string }[] = [];
  /** Each start of a harness: in which folder, and in whose container. */
  const entered: { readonly folder: string; readonly name: string | undefined }[] = [];
  const parts: {
    fill: Mac.Sessions["fill"];
    signIn: NonNullable<Mac.Sessions["harnesses"][string]["signIn"]>;
    unpublished: Mac.Sessions["unpublished"];
    /** Runs as the harness starts. */
    harness: Effect.Effect<void>;
    at: Parameters<typeof box.process>[0];
    /** The approved image in the settings of the next process. */
    image: string;
  } = {
    fill: () => Effect.void,
    signIn: () => Effect.void,
    unpublished: () => Effect.succeed(undefined),
    harness: Effect.void,
    at: () => Effect.void,
    image,
  };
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
    look: true,
    answer: true,
    permissions: { _tag: "reject" } as Permissions,
  };
  const paid = paidBy();
  const callbacks: Mac.Host<ReturnType<typeof target>, string> = {
    lookup: (input) =>
      Effect.suspend(() => {
        const origin = origins.get(input.reference);
        return origin && grants.delivery
          ? Effect.succeed({ ...origin, ...input })
          : new NoSession();
      }),
    authorize: (o, a) =>
      a === "start" && !grants.start ? new NoSession() : Effect.succeed(o.work),
    look: (o) => (grants.look ? Effect.succeed(o.work) : new NoSession()),
    systemPrompt: (o) => Effect.suspend(() => brief.of(o)),
    open: (o) => ({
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
    refuse: (r: Parameters<Effect.Success<ReturnType<Mac.Sessions["current"]>>["refuse"]>[0]) =>
      Effect.sync(() => {
        const words = r._tag === "access" ? "access" : r.why;
        inbox.get(o.work.starter)!.push(words);
        refusals.push(words);
      }),
    origin: o,
    senders: [senders[o.work.starter === other ? 1 : 0]!, ...contributors],
    owner: human,
    payer: human,
  });
  const contributors: Sender[] = [];
  const change: {
    current: (o: Origin) => ReturnType<typeof current>;
    before?: (action: Parameters<Mac.Sessions["current"]>[1]) => Effect.Effect<void>;
  } = { current };
  /** The sessions of one process on this computer. */
  const sessionsOf = (process: ReturnType<typeof ending>): Mac.Sessions => {
    const { here, gone } = process;
    return {
      containers: box.process(
        (moment, name) =>
          Effect.andThen(
            here(moment),
            Effect.suspend(() => parts.at!(moment, name)),
          ),
        gone,
      ),
      spec: { image: parts.image, size: "1G" },
      harnesses: {
        first: {
          harness: {
            start: Effect.fnUntraced(function* (folder) {
              const name = box.nameOf(yield* ChildProcessSpawner.ChildProcessSpawner);
              yield* here("at the harness");
              entered.push({ folder, name });
              yield* Effect.suspend(() => parts.harness);
              const found = jobs.find((j) => j.home.folder === folder) ?? job;
              return yield* found.p.row.start(folder);
            }),
          },
          signIn: Effect.fnUntraced(function* (home, who) {
            signIns.push(who);
            yield* here("in the sign-in");
            yield* parts.signIn(home, who);
            yield* here("after the sign-in");
          }),
        },
      },
      fill: Effect.fnUntraced(function* (o, home) {
        const { name, folder } = homeOf(o);
        fills.push({
          job: o.work.job,
          found: yield* said(home, "names"),
          used: entered.some((one) => one.name === name),
        });
        yield* put(home, folder + "/first", "files of " + o.work.job);
        yield* here("in fill");
        yield* parts.fill(o, home);
        yield* put(home, folder + "/second", "more files of " + o.work.job);
        yield* here("after fill");
      }),
      unpublished: (o, home) =>
        Effect.andThen(
          here("in the judge"),
          Effect.suspend(() => parts.unpublished(o, home)),
        ),
      current: (o, action) =>
        Effect.gen(function* () {
          yield* here(signIns.length ? "asked again" : "asked first");
          if (change.before) yield* change.before(action);
          return change.current(o);
        }),
      mayUse: (s) => Effect.sync(() => grants.room || s.actsFor === other),
    };
  };
  const sessions = sessionsOf(ending(undefined));
  const connect = (
    book: Ledger["Service"] = local,
    using?: Partial<Mac.Sessions>,
    host = callbacks,
  ) =>
    // Without a change these sessions themselves, so that a law can break one of their calls.
    install(book, host, using ? { ...sessions, ...using } : sessions).pipe(
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    );
  const host = yield* connect();
  const route = { to: host, moved: Deferred.makeUnsafe<void>() };
  /** One more process on the same computer and book, which gets what the agent asks from now on. It ends at its point. */
  const life = Effect.fnUntraced(function* (
    at?: Point,
    own: Partial<typeof callbacks> = {},
    book = local,
  ) {
    const process = ending(at);
    const scope = yield* Scope.make();
    yield* Effect.addFinalizer(() => {
      process.end();
      return Effect.forkDetach(Scope.close(scope, Exit.void));
    });
    const { here } = process;
    const next = yield* connect(seen(book, process), sessionsOf(process), {
      ...callbacks,
      ...own,
      send: (receipt, message) => Effect.andThen(here(), callbacks.send(receipt, message)),
      failure: (cause) => Effect.andThen(here(), callbacks.failure(cause)),
      project: {
        admit: (ask) => Effect.andThen(here(), callbacks.project.admit(ask)),
        changed: callbacks.project.changed,
        record: (report) => Effect.andThen(here(), callbacks.project.record(report)),
      },
    }).pipe(Scope.provide(scope));
    route.to = next;
    return {
      host: next,
      gone: process.gone,
      /** The process ends here, wherever it is. */
      end: () => process.end(),
      /** The agent asks this process for everything again, as it does after a restart. */
      moved: Effect.gen(function* () {
        yield* Deferred.succeed(route.moved, undefined);
        for (const op of calls) yield* next.provider.call(op);
      }),
    };
  });
  const provider = Turns.of({
    ...host.provider,
    call: (op) =>
      Effect.suspend(() => {
        calls.push(op);
        const { to } = route;
        const moved = Effect.suspend(() => (route.to === to ? Effect.never : Effect.void));
        // An ended process never lets go of what it was doing, so nobody waits for it.
        return Effect.flatMap(
          Effect.forkDetach(to.provider.call(op), { startImmediately: true }),
          (asked) =>
            Effect.raceFirst(
              Fiber.join(asked),
              Deferred.await(route.moved).pipe(
                Effect.andThen(moved),
                Effect.andThen(Effect.suspend(() => route.to.provider.call(op))),
              ),
            ).pipe(Effect.onInterrupt(() => Fiber.interrupt(asked))),
        );
      }),
    retire: (id, how) => Effect.suspend(() => route.to.provider.retire(id, how)),
  });
  const summon = (agent: typeof draw.id) =>
    session
      .summon({ ...request, model: { typed: null, resolved: null } }, agent)
      .pipe(Effect.provideService(Turns, provider));
  start = (yield* summon(draw.id)).id;
  const origin = { start, work, caller: "caller-" + draw.n };
  const prompt = { _tag: "prompt" as const, text: "private-" + draw.n + draw.text };
  const issue = Effect.fnUntraced(function* (w = work, text = prompt.text, from = origin) {
    const o = { ...from, work: w };
    const data = yield* route.to.issue(o, { ...prompt, text });
    origins.set(data.reference, o);
    return data.reference;
  });
  const deliver = (reference: string) =>
    process.send(address, { _tag: "prompt", data: { reference } }, { id: reference });
  const send = (...args: Parameters<typeof issue>) =>
    Effect.tap(issue(...args), (reference) => deliver(reference));
  const finish = Effect.fnUntraced(function* (w = work, text = prompt.text, from = origin) {
    const ref = yield* send(w, text, from);
    yield* until(() => replies.some((r) => r.reference === ref) || errors.length > 0);
    return replies.find((r) => r.reference === ref);
  });
  const revoke = (key: KeyId = keys[1]) =>
    Effect.flatMap(Signed.make(Change.Revoked.make({ project, key }), first), members.submit);
  return {
    ...session,
    sessions,
    callbacks,
    local,
    job,
    jobs,
    origin,
    work,
    box,
    fills,
    signIns,
    entered,
    parts,
    answers,
    brief,
    life,
    p,
    prompt,
    paid,
    host,
    connect,
    issue,
    deliver,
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
