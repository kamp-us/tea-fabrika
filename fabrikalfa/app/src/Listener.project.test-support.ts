// The listener on a real project file, for the provider's laws over the Ledger: the pack installed as the app installs it, the project host
// opened and closed as a computer that stops and starts, and what the provider did at the host's own door, noted by a recorder around `bind`.
// Nothing here starts a process of the operating system or reaches the network.
import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { CodeHost } from "@kalfa/codehost";
import { Setting } from "@kalfa/config";
import * as listener from "@kalfa/fabrika/listener";
import type { GitHub } from "@kalfa/github";
import { Change, HumanId, Membership, Sender, Signed } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import {
  EntryId,
  LedgerMiddleware,
  RemoteLedger,
  Revision,
  type StorageFailed,
} from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Door, SendDoor, SendFailed, Tree } from "@kalfa/os";
import * as Node from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Context, type Duration, Effect, Layer, Option, Schedule, Schema, Stream } from "effect";

import {
  computer,
  database,
  key,
  mounted,
  place,
  project,
  publicationsOf,
  read,
  Target,
} from "./CI.test-support.ts";
import { gated, LARGEST, localHost, REPO } from "./Listener.test-support.ts";
import { installListener } from "./Listener.ts";
import type { buildPacks } from "./Packs.ts";
import { livesOn } from "./Runner.test-support.ts";

type Asked = typeof listener.read.input.Type;
type JointAsked = typeof listener.readAll.input.Type;

/** One answer the provider offered the project host: its key and message, and how the host took it. */
interface Offer {
  readonly watch: string;
  readonly key: string;
  readonly message: Schema.Json;
  took?: boolean | "failed";
}

/** What an offer comes to: the real call, or one a law puts in its place. */
type Answering = (call: Effect.Effect<boolean, SendFailed>) => Effect.Effect<boolean, SendFailed>;

/** The project host's door saying it cannot answer now. */
export const failed: Effect.Effect<never, SendFailed> = Effect.suspend(() =>
  Effect.fail(new SendFailed({ reason: "unavailable" })),
);

/** What a law puts around the listener's check of a delivery: `call` around the whole check, `read` around the check's read of the Ledger. */
export interface Checking {
  readonly call: (check: Effect.Effect<boolean>) => Effect.Effect<boolean>;
  readonly read: Effect.Effect<void, StorageFailed>;
}

/** Who gives the listener its services: an app of today, or a host written before deliveries, which has no `root` or gives the Reader alone. */
export type Giving = "an app" | "a host with no root" | "a host with the Reader alone";

/** Whether a read of the Ledger is the check's own, so a law's fault reaches no other read. */
const Checks = Context.Reference<boolean>("t3520/Checks", { defaultValue: () => false });

/**
 * The script door the project host gives its installer, by its key: the one door that sends as another issuer than the project
 * host, a flow, through the host's own checks. A law forges with it what a script of a member's would send.
 */
class ScriptDoor extends Context.Service<
  ScriptDoor,
  {
    readonly dispatch: (
      issuer: typeof Process.Id.Type,
      action: {
        readonly to: typeof ProcessLedger.Addressed.fields.to.Type;
        readonly local: Program.DeliveryId;
        readonly message: Schema.Json;
        readonly metadata: Program.Metadata;
      },
    ) => Effect.Effect<void>;
  }
>()("@kalfa/os/ScriptHost") {}

/** Asks until there is a value, on the live clock. The law's own time limit ends a wait for what never comes. */
export const until = <A, E, R>(
  ask: Effect.Effect<A | undefined, E, R>,
  every: Duration.Input = "10 millis",
): Effect.Effect<A, E, R> =>
  Effect.gen(function* () {
    for (;;) {
      const seen = yield* ask;
      if (seen !== undefined) return seen;
      yield* Effect.sleep(every);
    }
  });

const Shown = Schema.Struct({
  watches: Schema.Record(
    Schema.String,
    Schema.Struct({
      checked: Schema.optionalKey(Schema.String),
      due: Schema.optionalKey(Schema.String),
    }),
  ),
});

/** As much of a message to a process as the laws look at. */
const Mail = Schema.Struct({
  send: Schema.Struct({ issuer: Schema.String }),
  senders: Schema.NonEmptyArray(Schema.Json),
  message: Schema.Struct({ _tag: Schema.String }),
});

const Event = Schema.Struct({
  name: Schema.String,
  data: Schema.Struct({
    watch: Schema.String,
    answer: Schema.optionalKey(Schema.Json),
    account: Schema.optionalKey(Schema.Json),
  }),
});

/** Two people whose identities, as the project host stamps them on a message, have the same number, so the listener takes them for one asker. */
export const lookalikes = Effect.gen(function* () {
  const [one, two] = yield* Effect.all([key("one"), key("two")]);
  const numbered = (n: number, command: typeof one) => {
    // (names of many different letters, so that their numbers are spread out and two soon meet)
    const human = HumanId.make(
      "h" + createHash("sha256").update(String(n)).digest("hex").slice(0, 20),
    );
    const sender = Sender.cases.command.make({ key: command.key, actsFor: human });
    return { human, command, number: listener.numberOf(stampOf([sender])) };
  };
  const seen = new Map<number, ReturnType<typeof numbered>>();
  for (let n = 0; ; n += 1) {
    const [a, b] = [numbered(n, one), numbered(n, two)];
    seen.set(a.number, a);
    const twin = seen.get(b.number);
    if (twin !== undefined) return [twin, b] as const;
  }
});
const stampOf = (senders: ReadonlyArray<Sender>) => JSON.stringify({ _tag: "stamped", senders });

/**
 * The settings the laws' listener runs with: short waits, so a law takes seconds. The limit of one read is the app's own, since many laws hold
 * a read while they do more, and a short one would end it as `unavailable` on a busy machine. A law about that limit gives a short one.
 */
export const values = {
  readTimeout: Setting.DurationText.make("30 seconds"),
  readWait: Setting.DurationText.make("200 millis"),
  answerRetry: Setting.DurationText.make("20 millis"),
  answerBytes: LARGEST,
  redeliverWindow: Setting.DurationText.make("3 days"),
  redeliverOverlap: Setting.DurationText.make("1 minute"),
  redeliverPause: Setting.DurationText.make("20 millis"),
};

/** What a law may give the project past its file: the App's GitHub, how often a dead listener starts again, and a read's time limits. */
export interface Given {
  readonly github?: GitHub["Service"];
  /** The code host the listener reads in place of the local one, for a law about the size of an answer. */
  readonly host?: CodeHost.CodeHost["Service"];
  /** With this the listener is supervised, by the policy a flow has: this many restarts at once, then it ends for good. */
  readonly restarts?: number;
  readonly readTimeout?: typeof Setting.DurationText.Type;
  readonly readWait?: typeof Setting.DurationText.Type;
  /** Runs before each of the provider's own reads of the Ledger, but the check of a delivery. */
  readonly reading?: Effect.Effect<void, StorageFailed>;
}

/** What a job is told to send, and to which process. */
const Told = Schema.Struct({ to: Schema.String, message: Schema.Json });
/** A job that sends what it is told, as a program of a pack would send to the listener. */
const jobVersion = ProgramVersion.make("c".repeat(64));
const relaying = Program.make("relay").pipe(
  Program.inputs(Told, ({ to, message }) => Process.send(Process.Name.make(to), message)),
);
/** The same, sent by a step of the job: a child it starts under the name `step`. */
const scripting = Program.make("script").pipe(
  Program.inputs(
    Schema.Struct({ ...Told.fields, step: Schema.String }),
    Effect.fnUntraced(function* ({ step, ...told }) {
      const name = Process.Name.make(step);
      yield* Process.startChild({ name, program: relaying, version: jobVersion, room: "public" });
      yield* Process.send(name, told);
    }),
  ),
);
const JOBS = { relay: relaying, script: scripting };

/** A job the project's own person started. */
export interface Job {
  readonly name: typeof Process.Name.Type;
  readonly id: typeof Process.Id.Type;
}

/** A project file with the pack in it, and a local code host that outlives every opening of it. */
export const scene = Effect.fnUntraced(function* (
  file: string,
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
  given: Given = {},
) {
  const { caller, device } = yield* mounted(file, pack, true);
  const senders = [caller] as const;
  // The project host takes no private home behind a directory alias, and a Mac's temporary directory is behind one.
  const authorityHome = join(
    yield* Effect.promise(() => realpath(dirname(file))),
    basename(file) + "-authorities",
  );
  const local = yield* localHost;
  const host = gated(given.host ?? local.host);
  /** Installs the listener as an app does. With `other`, the pack gives it the name or the version of another program of the pack. */
  const install = (other?: "name" | "version") =>
    Effect.gen(function* () {
      const db = Sqlite.fromNodeSqlite(yield* database(file));
      const tree = Tree.layer({ project, computer: place, senders });
      const resolve: typeof pack.resolve = Effect.fnUntraced(function* (selection) {
        const loaded = yield* pack.resolve(selection);
        if (other === undefined) return loaded;
        const { name, version } = yield* pack.inspect("/packs/fabrika", "ci");
        return { ...loaded, ...(other === "name" ? { name } : { version }) };
      });
      return yield* installListener(
        { ...pack, resolve },
        {
          ...values,
          readTimeout: given.readTimeout ?? values.readTimeout,
          readWait: given.readWait ?? values.readWait,
        },
        given.github,
      ).pipe(Effect.provide(tree.pipe(Layer.provide(Sqlite.layer(db)))));
    }).pipe(Effect.scoped);
  const door = SendDoor.bound(project, place, senders);
  const { restarts } = given;
  // (one supervised program for the whole scene: the project host knows a program by the very value it was given)
  const supervised =
    restarts === undefined
      ? undefined
      : yield* Effect.gen(function* () {
          const db = Sqlite.fromNodeSqlite(yield* database(file));
          const tree = Tree.layer({ project, computer: place, senders });
          const loaded = yield* Effect.flatMap(
            pack.inspect("/packs/fabrika", "listener"),
            pack.resolve,
          ).pipe(Effect.provide(tree.pipe(Layer.provide(Sqlite.layer(db)))));
          return loaded.supervise({ restart: Schedule.recurs(restarts) });
        }).pipe(Effect.scoped);

  /** One life of the project host, from here to the end of the scope. */
  const open = Effect.fnUntraced(function* (
    answering: Answering = (call) => call,
    other?: "name" | "version",
    checking: Checking = { call: (check) => check, read: Effect.void },
    giving: Giving = "an app",
    messageBytes?: number,
  ) {
    const selected = yield* install(other);
    const { version } = selected;
    const program = supervised ?? selected.program;
    const offers: Offer[] = [];
    const asked: Asked[] = [];
    const joints: JointAsked[] = [];
    const binds: string[] = [];
    const checks: Array<boolean | "died"> = [];
    let scripts: ScriptDoor["Service"] | undefined;
    let reader: listener.Reader["Service"] | undefined;
    let trusted: Node.RootedHost | undefined;
    const runner = yield* Node.openWith(
      {
        file,
        computer,
        programs: [program, relaying, scripting],
        versions: new Map<Program.Any, string>([
          [program, version],
          [relaying, jobVersion],
          [scripting, jobVersion],
        ]),
        senders,
        authorityHome,
        ...(messageBytes === undefined ? {} : { messageBytes }),
      },
      (opened) => {
        trusted = opened;
        const bind: Node.ProjectHost["bind"] = (name, at, watch, message) => {
          binds.push(watch);
          return Effect.map(opened.bind(name, at, watch, message), (original) => ({
            ...original,
            answer: (key, body) =>
              Effect.suspend(() => {
                const offer: Offer = { watch, key, message: body };
                offers.push(offer);
                return answering(original.answer(key, body)).pipe(
                  Effect.tap((took) => Effect.sync(() => void (offer.took = took))),
                  Effect.tapCause(() => Effect.sync(() => void (offer.took = "failed"))),
                );
              }),
          }));
        };
        const ledger: Node.ProjectHost["ledger"] = {
          ...opened.ledger,
          transaction: (step) =>
            Effect.flatMap(Checks, (own) =>
              Effect.andThen(
                own ? checking.read : (given.reading ?? Effect.void),
                opened.ledger.transaction(step),
              ),
            ),
        };
        return Effect.serviceOption(ScriptDoor).pipe(
          Effect.tap((door) => Effect.sync(() => void (scripts = Option.getOrUndefined(door)))),
          Effect.andThen(
            selected.services(
              giving === "a host with no root" ? { ledger, bind } : { ...opened, ledger, bind },
            ),
          ),
          Effect.provideService(CodeHost.CodeHost, host.service),
          Effect.map((services) => {
            const real = Context.get(services, listener.Reader);
            const { contract, origin, redeliver, readAll, fromAsker } = real;
            reader = real;
            const call: typeof real.call = (input) =>
              Effect.suspend(() => {
                asked.push(input);
                return real.call(input);
              });
            // (what the installer gave goes on as it is: a law of a delivery fails if there was no origin)
            if (origin === undefined || giving === "a host with the Reader alone") {
              return Context.make(listener.Reader, { contract, call });
            }
            return Context.make(listener.Reader, {
              contract,
              call,
              ...(redeliver === undefined ? {} : { redeliver }),
              ...(fromAsker === undefined ? {} : { fromAsker }),
              ...(readAll === undefined
                ? {}
                : {
                    readAll: {
                      ...readAll,
                      call: (input: JointAsked) =>
                        Effect.suspend(() => {
                          joints.push(input);
                          for (const { watch, request } of input.watches)
                            asked.push({
                              read: { step: input.step, watch },
                              request,
                              // SAFETY: the laws look only at a joint token's id, which each of its watches is noted with.
                              token: input.token as unknown as Asked["token"],
                            });
                          return readAll.call(input);
                        }),
                    },
                  }),
              origin: {
                ...origin,
                call: (input) =>
                  checking.call(origin.call(input).pipe(Effect.provideService(Checks, true))).pipe(
                    Effect.tap((real) => Effect.sync(() => void checks.push(real))),
                    Effect.tapDefect(() => Effect.sync(() => void checks.push("died"))),
                  ),
              },
            });
          }),
        );
      },
    );
    if (!trusted || !reader || !scripts) return yield* Effect.die("installer missing");
    const { ledger, root } = trusted;
    const { dispatch } = scripts;
    const provider = reader;
    const seen = publicationsOf(ledger, program, version);

    /** Starts the listener for the host's repository, by the line a person types. */
    const start = Effect.fnUntraced(
      function* (catchUp: "1sec" | "2sec" | "10min", alias = "changes") {
        const typed: typeof pack =
          supervised === undefined
            ? pack
            : {
                ...pack,
                resolve: (selection) =>
                  Effect.map(pack.resolve(selection), (loaded) =>
                    loaded.version === version
                      ? // SAFETY: the prompt only compares the program with the ones the project host was given, and that is this one.
                        { ...loaded, program: supervised as typeof loaded.program }
                      : loaded,
                  ),
              };
        const prompt = yield* runner
          .fabsh({ packs: new Map([["fabrika", typed]]) })
          .prompt("/public");
        const imported = yield* prompt.line("from /packs/fabrika use listener");
        if (imported._tag !== "local") return yield* Effect.die(imported);
        const line = yield* prompt.line(
          "listener --repo " +
            REPO +
            " --min-watch-interval 0sec --catch-up-every " +
            catchUp +
            " as " +
            alias,
        );
        if (line._tag !== "accepted") return yield* Effect.die(line);
        const accepted = (yield* runner.find()).find(
          (row) => row.decision._tag === "accepted" && row.decision.entry === line.entry,
        )!;
        const step = yield* Effect.repeat(runner.step(accepted.send), {
          until: (value) => !!value,
        });
        if (step?.result._tag !== "started") return yield* Effect.die("no started decision");
        const { to } = step.result;
        return { to, target: Target.make({ name: to.name, id: to.id, owner: step.to.id }) };
      },
      Effect.provideService(SendDoor, door),
    );

    type Started = Effect.Success<ReturnType<typeof start>>;

    /** Sends one message and gives the id of its inbox entry, which names a watch. */
    const send = Effect.fnUntraced(
      function* ({ to }: Started, id: string, message: Schema.Json) {
        const receipt = yield* runner.submit(to, Program.DeliveryId.make(id), message);
        if (receipt._tag !== "accepted") return yield* Effect.die(receipt);
        return receipt.entry;
      },
      Effect.provideService(SendDoor, door),
    );
    /** Sends one message as another person, as a script of theirs would, through the host's own checks, and gives its inbox entry's id. */
    const sendAs = Effect.fnUntraced(function* (
      who: Sender,
      { to, target }: Started,
      id: string,
      message: Schema.Json,
    ) {
      yield* dispatch(target.owner, {
        to,
        local: Program.DeliveryId.make(id),
        message,
        metadata: { identity: { _tag: "stamped", senders: [who] } },
      });
      const rows = yield* read(ledger, InboxLedger.streamOf(target.name));
      const isSent = Schema.is(
        Schema.Struct({ send: Schema.Struct({ local: Schema.Literal(id) }) }),
      );
      const sent = [...rows].find((row) => row.type === "addressed" && isSent(row.body));
      return sent === undefined ? yield* Effect.die("the message was not sent") : sent.id;
    });

    /** What the listener shows, and the events it published, as plain values. */
    const plain = (view: Effect.Success<ReturnType<typeof seen.view>>) => ({
      shown: view && Schema.decodeUnknownSync(Shown)(view.outputs).watches,
      events: (view?.events ?? []).map(({ event }) => {
        const { name, data } = Schema.decodeUnknownSync(Event)(event);
        return { name, ...data };
      }),
    });
    type Seen = ReturnType<typeof plain>;
    const look = ({ target }: Started) => Effect.map(seen.view(target), plain);
    /** Waits until the listener's own journal shows what `choose` looks for. Each look replays the journal, so it leaves the listener room. */
    const waiting = <A>(app: Started, choose: (now: Seen) => A | undefined) =>
      until(Effect.map(look(app), choose), "100 millis");
    /** The answers one watch was told, in order. */
    const answersIn = ({ events }: Seen, watch: string) =>
      events.flatMap((event) =>
        event.name === "answered" && event.watch === watch ? [event.answer] : [],
      );
    const shown = (app: Started) => Effect.map(look(app), (now) => now.shown);
    const events = (app: Started) => Effect.map(look(app), (now) => now.events);
    const answered = (app: Started, watch: string) =>
      Effect.map(look(app), (now) => answersIn(now, watch));
    /** Waits until every one of these watches was told `count` answers, and gives each watch's, in order. */
    const told = (app: Started, watches: ReadonlyArray<string>, count: number) =>
      waiting(app, (now) => {
        const all = watches.map((watch) => answersIn(now, watch));
        return all.every((each) => each.length >= count) ? all : undefined;
      });
    /** Waits until a watch shows when it is next read, which it does once its read has ended. */
    const due = (app: Started, watch: string) =>
      waiting(app, ({ shown }) => (shown?.[watch]?.due === undefined ? undefined : shown[watch]));
    /** The same for many watches, seen in one look: each look replays the journal, so one wait per watch costs a replay per watch. */
    const allDue = (app: Started, watches: ReadonlyArray<string>) =>
      waiting(
        app,
        ({ shown }) => watches.every((watch) => shown?.[watch]?.due !== undefined) || undefined,
      );
    /** Waits until an event of this name came. */
    const event = (app: Started, name: string) =>
      waiting(app, (now) => now.events.find((one) => one.name === name));
    /** The bodies of the listener's own journal after its first `after` rows, in order, as the Ledger holds them. */
    const journal = Effect.fnUntraced(function* ({ target: { name, id } }: Started, after = 0) {
      const rows = (stream: string, from = 0) =>
        Stream.runCollect(ledger.read(stream, Revision.make(from))).pipe(
          Effect.map((all) => [...all].map(({ body }) => body)),
        );
      const started = (yield* rows(ProcessLedger.streamOf(name)))
        .filter(Schema.is(ProcessLedger.Started))
        .find((row) => row.id === id);
      if (!started) return yield* Effect.die("missing process journal");
      return yield* rows("journal/" + started.journal, after);
    });
    /** Hands the provider a read again, as the project host does on a wake. */
    const hand = (id: typeof Process.Id.Type, input: Asked) =>
      provider.call(input).pipe(Effect.provideService(ProcessLedger.Recipient, id));
    /** Hands the provider a joint read, whoever its watches are for. */
    const handAll = (id: typeof Process.Id.Type, input: JointAsked) =>
      Effect.suspend(() =>
        provider.readAll === undefined
          ? Effect.die(new Error("the provider answers no joint read"))
          : provider.readAll.call(input),
      ).pipe(Effect.provideService(ProcessLedger.Recipient, id));

    /**
     * Lets one more person in, by an invite of the first one's device, and gives the key they send with and a way to take that key away: what it
     * sent before stays, and nothing goes under it any more. `chosen` is the person's id and key, when a law
     * picks them.
     */
    const joined = Effect.fnUntraced(function* (
      name: string,
      chosen?: {
        readonly human: HumanId;
        readonly command: Effect.Success<ReturnType<typeof key>>;
      },
    ) {
      if (device === undefined) return yield* Effect.die("this file has no device to invite with");
      const members = yield* Membership.make.pipe(
        Effect.provide(Identity.layer),
        Effect.provideService(RemoteLedger, ledger),
      );
      const human = chosen?.human ?? HumanId.make(name);
      const command = chosen?.command ?? (yield* key(name + "-command"));
      const [invite, own] = yield* Effect.all([key(name + "-invite"), key(name + "-device")]);
      yield* members.submit(
        yield* Signed.make(
          Change.Invited.make({ project, invite: invite.key, human, brings: { _tag: "newHuman" } }),
          device,
        ),
      );
      yield* members.submit(
        yield* Signed.accept(
          { project, kind: "human", sheet: (yield* key(name + "-sheet")).key },
          own,
          invite,
        ),
      );
      yield* members.submit(
        yield* Signed.make(
          Change.Granted.make({ project, key: own.key, kind: "human", invite: invite.key }),
          device,
        ),
      );
      yield* members.submit(
        yield* Signed.make(
          Change.Granted.make({ project, key: command.key, kind: "command" }),
          own,
        ),
      );
      const revoke = Signed.make(Change.Revoked.make({ project, key: command.key }), own).pipe(
        Effect.flatMap(members.submit),
      );
      return { sender: Sender.cases.command.make({ key: command.key, actsFor: human }), revoke };
    });

    const { close, fall, rise } = livesOn(ledger, senders);

    /** Starts a job under this name, as the project host does: it keeps its id over every later opening. */
    const job = Effect.fnUntraced(function* (of: keyof typeof JOBS, name: string) {
      const target = {
        room: "public",
        name: Process.Name.make(name),
        id: Program.DeliveryId.make("job-" + name),
      };
      const answer = yield* runner
        .start(target, { name: target.name, program: JOBS[of], version: jobVersion })
        .pipe(
          Effect.provideService(Door, {
            check: () => Effect.succeed({ project, sender: caller, senders }),
          }),
        );
      if (answer._tag !== "started" || !answer.id) return yield* Effect.die(answer);
      return { name: target.name, id: answer.id } satisfies Job;
    });
    /** Tells a job what to send, as the project's own person. */
    const tell = Effect.fnUntraced(
      function* ({ name, id }: Job, delivery: string, told: Schema.Json) {
        const receipt = yield* runner.submit(
          { name, id, room: "public", computer: place },
          Program.DeliveryId.make(delivery),
          told,
        );
        if (receipt._tag !== "accepted") return yield* Effect.die(receipt);
      },
      Effect.provideService(SendDoor, door),
    );
    /**
     * Puts a message of the older kind, which is not addressed, in a process's inbox under this person's name: a job told so then sends for
     * them. Only the scene's own host Ledger writes such a row; a connected computer has no way to append one.
     */
    const tellAs = Effect.fnUntraced(function* (
      who: Sender,
      { name }: Job,
      delivery: string,
      told: Schema.Json,
    ) {
      const stamp = yield* LedgerMiddleware.stamp(Identity.Stamp).pipe(
        Effect.provide(Identity.stamp),
        Effect.provideService(Identity.Senders, Effect.succeed([who] as const)),
      );
      yield* ledger.append(
        InboxLedger.streamOf(name),
        EntryId.make(delivery),
        // (the Ledger takes such a row with a writer's role on it)
        stamp({ type: "message", body: told, metadata: { writer: { _tag: "client" } } }),
      );
    });
    /** Types one line at a prompt opened now, as the project's own person does. */
    const line = Effect.fnUntraced(
      function* (text: string) {
        const prompt = yield* runner
          .fabsh({ packs: new Map([["fabrika", pack]]) })
          .prompt("/public");
        const answer = yield* prompt.line(text);
        if (answer._tag !== "accepted") return yield* Effect.die(answer);
      },
      Effect.provideService(SendDoor, door),
    );
    /** Every message sent to the listener, in the order it takes them, each with the id that names it and who sent it. */
    const mail = Effect.fnUntraced(function* ({ target: { name } }: Started) {
      const rows = yield* read(ledger, InboxLedger.streamOf(name));
      return [...rows].flatMap((row) =>
        Option.match(Schema.decodeUnknownOption(Mail)(row.body), {
          onNone: () => [],
          onSome: ({ send, senders, message }) => [
            { entry: row.id, issuer: send.issuer, sender: senders[0], message },
          ],
        }),
      );
    });

    return {
      offers,
      asked,
      joints,
      binds,
      checks,
      joined,
      runner,
      ledger,
      root,
      dispatch,
      start,
      send,
      sendAs,
      events,
      shown,
      answered,
      told,
      due,
      allDue,
      event,
      job,
      tell,
      tellAs,
      line,
      mail,
      journal,
      hand,
      handAll,
      /** Closes the listener for good, by the fact the project host's own runner writes when it stops a process. */
      close: ({ target }: Started) => close(target),
      /** Its last restart went wrong: no life of it runs, and it keeps its name. */
      fall: ({ target }: Started) => fall(target),
      /** The same process under a new pid, as an approved restart starts it. */
      rise: ({ target }: Started) => rise(target),
    };
  });
  return { open, local, reads: host.reads, gate: host.gate, door, senders, device, file };
});
