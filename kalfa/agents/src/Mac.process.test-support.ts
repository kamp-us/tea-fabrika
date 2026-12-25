/**
 * The project's side of `Mac.integration.test.ts`: `Mac.make` with the real container package, both books in files, and a
 * harness that is a perl script in the container. It keeps all it needs in one folder, so a second one over the same folder
 * goes on where the first was cut. Run as a program, it is that side as a process of its own.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";

import { NodeServices } from "@effect/platform-node";
import { type Containers, make } from "@kalfa/container";
import { AgentId, Change, HumanId, KeyId, ProjectId, Signed } from "@kalfa/identity";
import { Ledger } from "@kalfa/ledger";
import * as SQLite from "@kalfa/ledger/sqlite";
import { Process, Program } from "@kalfa/program";
import {
  Cause,
  Deferred,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Queue,
  Schedule,
  Schema,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { OPENING } from "./Chat.test-support.ts";
import { HarnessFailed, NoSession } from "./index.ts";
import { ending, homeOf, keys, type Point, seen } from "./Mac.test-support.ts";
import * as Mac from "./mac.ts";
import { first, second, servicesOver, setup, view } from "./Program.test-support.ts";
import { HandOff, type TurnOperation } from "./program/turn.ts";

/** A harness in perl alone, since the image has no JSON library: it reads what it needs from each line, and its prompts are in
 * hex. It keeps each conversation in a file, and knows only the ones it finds there. */
export const AGENT = `
use strict; use IO::Socket::INET; $| = 1;
my $kept = "/session/conversations"; mkdir $kept;
sub answer { print '{"jsonrpc":"2.0","id":', $_[0], ',', $_[1], "}\\n" }
while (my $line = <STDIN>) {
  my ($id) = $line =~ /"id":("[^"]*"|[0-9]+)/ or next;
  my ($method) = $line =~ /"method":"([^"]+)"/ or next;
  my ($session) = $line =~ /"sessionId":"([0-9a-f]+)"/;
  if ($method eq "initialize") {
    answer($id, '"result":{"protocolVersion":1,"agentCapabilities":{"sessionCapabilities":{"resume":{}}}}');
  } elsif ($method eq "session/new") {
    open(my $random, "<", "/dev/urandom"); read($random, my $bytes, 16); $session = unpack("H*", $bytes);
    open(my $file, ">", "$kept/$session"); close $file;
    answer($id, qq("result":{"sessionId":"$session"}));
  } elsif (!-e "$kept/$session") {
    answer($id, '"error":{"code":-32002,"message":"no such conversation"}');
  } elsif ($method eq "session/prompt") {
    my ($hex) = $line =~ /"text":"(?:[^"]*\\\\n)?([0-9a-f]*)"/; my $text = pack("H*", $hex);
    open(my $file, ">>", "$kept/$session"); print $file "$text\\n"; close $file;
    if ($text =~ /^listen (.*)/s) {
      my $word = $1;
      my $server = IO::Socket::INET->new(Listen => 5, LocalPort => 7000, ReuseAddr => 1) or die;
      if (!fork) { close STDOUT; close STDIN; while (my $one = $server->accept) { print $one "$word\\n"; close $one } exit }
      close $server;
    } elsif ($text =~ /^run (.*)/s) { system("/usr/bin/bash", "-c", "exec </dev/null >/dev/null 2>&1; $1") }
    answer($id, '"result":{"stopReason":"end_turn"}');
  } else { answer($id, '"result":{}') }
}`;

const Saved = Schema.fromJsonString(
  Schema.Struct({
    start: Process.Id,
    agent: AgentId,
    asker: HumanId,
    owner: HumanId,
    project: ProjectId,
    keys: Schema.Array(KeyId),
    image: Schema.String,
  }),
);
const Asked = Schema.fromJsonString(
  Schema.Struct({ op: HandOff, role: Schema.String, job: Schema.String }),
);
export interface Session {
  readonly role: string;
  readonly job: string;
}
const small = { bytes: 100_000, time: Duration.seconds(30) };
/** Runs bash in the folder of a home, and gives back what it printed. The input goes over standard input. */
export const bash = <E>(home: Mac.SessionHome<E>, script: string, input = "", ...args: string[]) =>
  home
    .read(
      ["/usr/bin/bash", "-c", 'cd "$0" && ' + script, home.folder, ...args],
      small,
      Stream.make(new TextEncoder().encode(input)),
    )
    .pipe(Effect.map((bytes) => new TextDecoder().decode(bytes)));

/** The exit code of a process that ended at its point. */
export const CUT = 9;
type Fill = Mac.Sessions["fill"];
type SignIn = NonNullable<Mac.Sessions["harnesses"][string]["signIn"]>;
export interface Given {
  readonly image: string;
  readonly tool: string;
  /** Where this process ends by itself, without a last word to the containers it runs. */
  readonly at?: Point | undefined;
  readonly fill?: Fill;
  /** Hears each line the asker is told. */
  readonly told?: (words: string) => void;
  readonly signIn?: SignIn;
  readonly unpublished?: Mac.Sessions["unpublished"];
  /** Runs a chat instead of the script, with this image in the settings. */
  readonly chat?: { readonly image: string };
  /** Puts something of the caller's between this side and the container tool. */
  readonly over?: (real: Containers) => Containers;
}

/** A refusal runs the `container` command itself, by that name. In a law it is the tool of this run. */
const asTool = (tool: string) => (real: ChildProcessSpawner.ChildProcessSpawner["Service"]) =>
  ChildProcessSpawner.make((command) =>
    real.spawn(
      ChildProcess.isStandardCommand(command) && command.command === "container"
        ? ChildProcess.make(tool, command.args, command.options)
        : command,
    ),
  );

/** One more process of the project's side over this folder. */
export const side = Effect.fnUntraced(function* (dir: string, given: Given) {
  const scope = yield* Effect.scope;
  const end = ending(given.at, () => process.exit(CUT));
  const { here } = end;
  const file = (name: string) => join(dir, name);
  const open = (name: string) =>
    Effect.map(
      Effect.acquireRelease(
        Effect.sync(() => new DatabaseSync(file(name))),
        (db) => Effect.sync(() => db.close()),
      ),
      (db) => SQLite.layer(SQLite.fromNodeSqlite(db)),
    );
  const world = yield* Layer.build(servicesOver(yield* open("shared.db")));
  if (!existsSync(file("world.json"))) {
    const draw = { human: "owner", name: "helper", n: 1, text: "", id: AgentId.make("helper") };
    const saved = yield* Effect.gen(function* () {
      const { members, request, human, other, addOther, summon } = yield* setup(draw);
      yield* addOther;
      for (const [key, signer] of [
        [keys[0], first],
        [keys[1], second],
      ] as const)
        yield* members.submit(
          yield* Signed.make(
            Change.Granted.make({ project: request.project, key, kind: "window" }),
            signer,
          ),
        );
      const { project } = request;
      const { id: start } = yield* summon(
        { ...request, model: { typed: null, resolved: null } },
        draw.id,
      );
      return {
        start,
        agent: draw.id,
        asker: other,
        owner: human,
        project,
        keys: [...keys],
        image: given.image,
      };
    }).pipe(Effect.provideContext(world));
    writeFileSync(file("world.json"), Schema.encodeSync(Saved)(saved));
  }
  const saved = Schema.decodeSync(Saved)(readFileSync(file("world.json"), "utf8"));
  const { start, agent, asker, owner, project, image } = saved;
  const membership = yield* view.pipe(Effect.provideContext(world));
  const senders = saved.keys.map((key) => Option.getOrThrow(membership.sender(key)));
  const originOf = ({ role, job }: Session): Mac.Origin => ({
    start,
    work: { agent, starter: asker, room: "room", role, job },
    caller: "asker",
  });
  const homeName = (session: Session) => homeOf(originOf(session));

  const asked = existsSync(file("asked"))
    ? readFileSync(file("asked"), "utf8")
        .trim()
        .split("\n")
        .map((line) => Schema.decodeSync(Asked)(line))
    : [];
  const origins = new Map(asked.map((one) => [one.op.reference, originOf(one)]));
  const outcomes = new Map<string, Deferred.Deferred<string>>();
  const answer = (reference: string) => {
    const one = outcomes.get(reference) ?? Deferred.makeUnsafe<string>();
    outcomes.set(reference, one);
    return one;
  };
  const refusals: string[] = [];
  const failures: Cause.Cause<unknown>[] = [];
  const starts: string[] = [];

  const made = yield* make({ tool: given.tool });
  const real = given.over?.(made) ?? made;
  const containers: typeof real = {
    ...real,
    make: (spec) =>
      here("before make").pipe(
        Effect.andThen(real.make(spec)),
        Effect.tap(() => here("after make")),
      ),
    open: (spec) =>
      here("before open").pipe(
        Effect.andThen(real.open(spec)),
        Effect.tap(() => here("after open")),
      ),
    remove: (spec) =>
      here("before remove").pipe(
        Effect.andThen(real.remove(spec)),
        Effect.tap(() => here("after remove")),
      ),
  };
  const harness: Mac.Sessions["harnesses"][string]["harness"] = {
    start: Effect.fnUntraced(function* (folder) {
      yield* here("at the harness");
      starts.push(folder);
      const lines = yield* Queue.unbounded<Uint8Array>();
      const child = yield* ChildProcess.make("/usr/bin/perl", ["-e", AGENT], {
        cwd: folder,
        stdin: Stream.fromQueue(lines),
        stderr: "ignore",
      }).pipe(Effect.mapError(() => new HarnessFailed({ operation: "start" })));
      return {
        input: yield* Stream.toReadableStreamEffect(child.stdout),
        output: new WritableStream<Uint8Array>({
          write: (bytes) => void Queue.offerUnsafe(lines, bytes),
        }),
      };
    }),
  };
  const book = yield* Effect.provide(Ledger, yield* open("private.db"));
  const registry = yield* Process.pipe(Effect.provideContext(world));
  // The agent's own program is over after a restart. Here its place in the registry is all a session asks for.
  const processes = Process.of({
    ...registry,
    whereis: (name) =>
      Effect.map(registry.whereis(name), (found) =>
        Option.orElseSome(found, () => ({
          pid: Process.Pid.make("00000000-0000-4000-8000-000000000000"),
          place: Process.Place.make("here"),
          program: "agent",
          id: start,
        })),
      ),
  });
  const host = yield* Mac.make(
    seen(book, end),
    {
      lookup: (input) => {
        const origin = origins.get(input.reference);
        return origin ? Effect.succeed({ ...input, ...origin }) : new NoSession();
      },
      authorize: (origin) => Effect.succeed(origin.work),
      look: (origin) => Effect.succeed(origin.work),
      open: (origin) => ({
        permissions: { _tag: "reject" },
        declaration: Program.make(origin.work.role, {
          args: {},
          inputs: {},
          outputs: {},
          events: {},
          startup: { actions: [] },
          needs: [],
        }),
        caller: {
          sender: origin.work.agent,
          check: () => Effect.succeed(true),
          send: () => Effect.void,
        },
      }),
      transport: () => Effect.succeed([]),
      send: ({ reference, outcome }) =>
        here().pipe(Effect.andThen(Deferred.succeed(answer(reference), outcome))),
      failure: (cause) => Effect.sync(() => void failures.push(cause)),
      project: {
        admit: () => Effect.as(here(), { _tag: "yes" } as const),
        changed: () => Effect.never,
        record: () => here(),
      },
    },
    {
      containers,
      spec: { image: given.chat?.image ?? image, size: "1G", cpus: 1, memory: "512M" },
      fill: (origin, home) =>
        here("in fill").pipe(
          Effect.andThen(given.fill?.(origin, home) ?? Effect.void),
          Effect.tap(() => here("after fill")),
        ),
      unpublished: (origin, home) =>
        here("in the judge").pipe(
          Effect.andThen(given.unpublished?.(origin, home) ?? Effect.succeed(undefined)),
        ),
      harnesses: {
        first: given.chat
          ? { chat: true }
          : {
              harness,
              signIn: (home, who) =>
                here("in the sign-in").pipe(
                  Effect.andThen(given.signIn?.(home, who) ?? Effect.void),
                  Effect.tap(() => here("after the sign-in")),
                ),
            },
      },
      current: (origin) =>
        Effect.as(here(), {
          origin,
          owner,
          payer: owner,
          senders: [senders[1]!],
          refuse: (reason) =>
            Effect.sync(() => {
              const words = reason._tag === "access" ? "access" : reason.why;
              refusals.push(words);
              given.told?.(words);
            }),
        }),
      mayUse: () => Effect.succeed(true),
    },
  ).pipe(
    Effect.updateService(ChildProcessSpawner.ChildProcessSpawner, asTool(given.tool)),
    Effect.provideService(Process, processes),
    Effect.provideContext(world),
  );
  const call = (op: TurnOperation) =>
    host.provider
      .call(op)
      .pipe(Effect.sandbox, Effect.ignore, Effect.forkIn(scope, { startImmediately: true }));
  // What an agent does after a restart: it asks again for all it has no answer for.
  for (const { op } of asked) yield* call(op);

  const send = Effect.fnUntraced(function* (session: Session, text: string) {
    const origin = originOf(session);
    const { reference } = yield* host.issue(origin, {
      _tag: "prompt",
      // A chat is sent only what begins with the project's words. The script here reads the hex behind them.
      text: (given.chat ? OPENING : "") + Buffer.from(text).toString("hex"),
    });
    origins.set(reference, origin);
    const delivery = Program.DeliveryId.make(reference);
    const op = Schema.decodeUnknownSync(HandOff)({
      _tag: "prompt",
      agent,
      reference,
      delivery,
      turn: "turn:" + reference,
      token: { tool: "agents.prompt", id: crypto.randomUUID() },
    });
    appendFileSync(file("asked"), Schema.encodeSync(Asked)({ op, ...session }) + "\n");
    yield* call(op);
    return reference;
  });
  const outcome = (reference: string) =>
    Deferred.await(answer(reference)).pipe(
      Effect.timeoutOrElse({
        duration: "80 seconds",
        orElse: () =>
          Effect.die(
            new Error("no answer: " + refusals.join() + failures.map(Cause.pretty).join()),
          ),
      }),
    );
  return {
    host,
    project,
    owner,
    asker,
    refusals,
    failures,
    starts,
    originOf,
    homeName,
    send,
    outcome,
    /** One prompt, from the asking to its end. */
    prompt: Effect.fnUntraced(function* (session: Session, text: string) {
      return yield* outcome(yield* send(session, text));
    }),
    /** Every prompt this folder has seen, oldest first. */
    asked: asked.map(({ op, role, job }) => ({ reference: op.reference as string, role, job })),
    home: (session: Session) => host.home(originOf(session)),
    reopen: (session: Session, reference: string) =>
      host.reopen(originOf(session), reference).pipe(Effect.provideService(Process, processes)),
  };
});
export type Side = Effect.Success<ReturnType<typeof side>>;

/** What a law tells the process, one line of JSON each. The process ends by itself when its input does. */
export const Order = Schema.fromJsonString(
  Schema.Struct({ role: Schema.String, job: Schema.String, text: Schema.String }),
);
export const Line = Schema.fromJsonString(
  Schema.Struct({
    role: Schema.String,
    job: Schema.String,
    outcome: Schema.String,
    /** The conversations in the home, once a turn has ended. */
    conversations: Schema.optionalKey(Schema.String),
  }),
);
/** An order that never ends says so with a file. */
export const BUSY = "/session/busy";

/** What a job's project gives it. It leaves notes of what it found and how often it ran. */
export const fillOnce: Fill = (origin, home) =>
  Effect.asVoid(
    bash(
      home,
      '[ -e /session/found ] || ls -A | tr "\\n" " " >/session/found && cat >mine && printf x >>fills',
      origin.work.job,
    ),
  );

if (import.meta.main) {
  const [, , dir, image, tool, at] = process.argv;
  const tell = (line: typeof Line.Type) => console.log(Schema.encodeSync(Line)(line));
  const main = Effect.gen(function* () {
    const now = yield* side(dir!, {
      image: image!,
      tool: tool!,
      fill: fillOnce,
      at: at as Point | undefined,
      told: console.error,
    });
    const last = new Map<string, string>();
    for (const { reference, role, job } of now.asked) {
      last.set(role + "/" + job, reference);
    }
    const work = Effect.gen(function* () {
      // The turns an earlier process left. Each has its answer before anything new.
      for (const { reference, role, job } of now.asked)
        if (last.get(role + "/" + job) === reference) {
          tell({ role, job, outcome: "again " + (yield* now.outcome(reference)) });
          yield* now.reopen({ role, job }, reference);
        }
      const lines = Stream.fromAsyncIterable(createInterface({ input: process.stdin }), String);
      yield* Stream.runForEach(lines, (line) =>
        Effect.gen(function* () {
          const { text, ...session } = Schema.decodeSync(Order)(line);
          const reference = yield* now.send(session, text);
          if (text.includes(BUSY)) {
            const home = yield* now
              .home(session)
              .pipe(Effect.retry({ times: 300, schedule: Schedule.spaced("100 millis") }));
            yield* bash(home, `until [ -e ${BUSY} ]; do sleep 0.1; done`);
            return tell({ ...session, outcome: "busy" });
          }
          const outcome = yield* now.outcome(reference);
          const home = yield* now.home(session);
          tell({
            ...session,
            outcome,
            conversations: yield* bash(home, "ls /session/conversations"),
          });
        }),
      );
    });
    yield* work;
  });
  const exit = await Effect.runPromiseExit(
    main.pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
  if (Exit.isFailure(exit)) console.error("the process ends on: " + Cause.pretty(exit.cause));
  process.exit(Exit.isSuccess(exit) ? 0 : 1);
}
