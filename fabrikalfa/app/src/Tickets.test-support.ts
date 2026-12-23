// What the laws of the project's own tickets share: a real project file with two people and one person's agent, one room that B may not use,
// and the ticket host as the app installs it. One member at a time has the file open, and B may join from another computer.
import { createHash } from "node:crypto";
import { dirname } from "node:path";

import { FileTicket } from "@kalfa/fabrika/tickets/file_ticket";
import { ReadTicket } from "@kalfa/fabrika/tickets/read_ticket";
import { unassign, UnassignTicket } from "@kalfa/fabrika/tickets/unassign_ticket";
import { CommitId } from "@kalfa/git/CommitId";
import { AgentId, AgentName, Change, HumanId, Membership, Sender, Signed } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { child, EntryId, EntryName, Ledger, LedgerMiddleware, RemoteLedger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { SendDoor, Tree } from "@kalfa/os";
import * as Node from "@kalfa/os/node";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Context, Effect, Layer, Schema, Stream } from "effect";

import {
  computer,
  database,
  key,
  place,
  project,
  publicationsOf,
  read,
} from "./CI.test-support.ts";
import type { buildPacks } from "./Packs.ts";
import { ticketHosts } from "./Tickets.ts";
import { TicketAdmission, tracker } from "./Tracker.ts";

const tickets = "/packs/fabrika/tickets";
export const TRACKER = "tracker/" + project;
export const AGENT = AgentId.make("helper");
/** B may use every room but `/public/desk`. The agent works for A. */
const rooms = {
  desk: ["human:a", "agent:helper"],
  team: ["human:a", "human:b", "agent:helper"],
} as const;
export const text = `[access]
repository = "sample/one"
roles = []
relationships = []
controls = { pause = "allow", resume = "allow", stop = "allow", kill = "allow" }
${Object.entries(rooms)
  .map(([id, who]) => {
    const lists = ["read", "write", "use"].map((list) => `${list} = ${JSON.stringify(who)}`);
    return ["[[access.rooms]]", `id = "${id}"`, `path = "/public/${id}"`, ...lists].join("\n");
  })
  .join("\n")}
`;

/** Two members with a command key each, and an agent that A summoned, as pairing leaves them. */
const joined = Effect.fnUntraced(function* (file: string) {
  const [a, b] = [HumanId.make("a"), HumanId.make("b")];
  const [device, sheet, command] = [yield* key("d"), yield* key("s"), yield* key("c")];
  const [other, otherSheet] = [yield* key("d2"), yield* key("s2")];
  const [invite, guest] = [yield* key("i"), yield* key("c2")];
  const people = {
    a: Sender.cases.command.make({ key: command.key, actsFor: a }),
    b: Sender.cases.command.make({ key: guest.key, actsFor: b }),
    agent: Sender.cases.agent.make({ id: AGENT, name: AgentName.make("helper"), actsFor: a }),
  };
  yield* Effect.scoped(Node.open({ computer, file, programs: [], senders: [people.a] }));
  const db = Sqlite.fromNodeSqlite(yield* database(file));
  const members = yield* Membership.make.pipe(
    Effect.provide(Identity.layer),
    Effect.provideService(RemoteLedger, yield* Ledger.pipe(Effect.provide(Sqlite.layer(db)))),
  );
  const submit = (change: Change.Change, signer = device) =>
    Effect.flatMap(Signed.make(change, signer), (signed) => members.submit(signed));
  yield* submit(Change.Created.make({ project, human: a, device: device.key, sheet: sheet.key }));
  yield* submit(Change.Granted.make({ project, key: command.key, kind: "command" }));
  yield* submit(
    Change.Joined.make({ project, agent: { id: people.agent.id, name: people.agent.name } }),
  );
  const brings = { _tag: "newHuman" } as const;
  yield* submit(Change.Invited.make({ project, human: b, invite: invite.key, brings }));
  yield* members.submit(
    yield* Signed.accept({ project, kind: "human", sheet: otherSheet.key }, other, invite),
  );
  yield* submit(
    Change.Granted.make({ project, key: other.key, kind: "human", invite: invite.key }),
  );
  yield* submit(Change.Granted.make({ project, key: guest.key, kind: "command" }), other);
  return { people, device: other };
}, Effect.scoped);

export type Who = keyof Effect.Success<ReturnType<typeof joined>>["people"];
type Pack = Effect.Success<ReturnType<typeof buildPacks>>;
/** What a law puts between the project and the ticket host, and between a job and the ticket host. */
export interface Between {
  readonly host?: (host: Node.ProjectHost) => Node.ProjectHost;
  readonly ask?: <A>(asked: Effect.Effect<A>) => Effect.Effect<A>;
}

type Prompt = Effect.Success<ReturnType<ReturnType<Runner["fabsh"]>["prompt"]>>;
type Runner = Pick<Node.Runner<readonly Program.Any[]>, "fabsh">;
/** Everything a member is shown of a room: its rows, its export, the jobs, and their own requests there. */
const look = Effect.fnUntraced(function* (at: Prompt) {
  const display = yield* at.display;
  const { inspect, followJobs } = display;
  if (!inspect || !followJobs) return yield* Effect.die("nothing to look with");
  const query = { follow: Program.DeliveryId.make(crypto.randomUUID()), history: true } as const;
  const exported = (format: "text" | "jsonl", mine: boolean) =>
    Effect.map(at.exportHistory(format, mine), ({ body }) => body);
  return {
    rows: (yield* followJobs(query)).rows,
    posts: yield* display.read,
    notices: yield* display.notices,
    requests: yield* inspect(),
    text: [yield* exported("text", false), yield* exported("text", true)],
    jsonl: [yield* exported("jsonl", false), yield* exported("jsonl", true)],
  };
});

export const stage = Effect.fnUntraced(function* (file: string, pack: Pack) {
  const { people, device } = yield* joined(file);
  const access = yield* Node.setUp({
    file,
    computer,
    sender: people.a,
    installed: pack.changes,
    approved: {
      text,
      revision: CommitId.make("1".repeat(40)),
      digest: createHash("sha256").update(text).digest("hex"),
    },
  });
  /** Works on the closed file, through a connection of its own. */
  const closed = <A, E, R>(use: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const db = Sqlite.fromNodeSqlite(yield* database(file));
      return yield* use.pipe(Effect.provide(Sqlite.layer(db)));
    }).pipe(Effect.scoped);
  const programs = yield* Effect.all({
    file_ticket: Effect.flatMap(pack.inspect(tickets, "file_ticket"), pack.resolve),
    read_ticket: Effect.flatMap(pack.inspect(tickets, "read_ticket"), pack.resolve),
    unassign_ticket: Effect.flatMap(pack.inspect(tickets, "unassign_ticket"), pack.resolve),
  }).pipe(Effect.provide(Tree.layer({ project, computer: place, senders: [people.a] })), closed);
  type Name = keyof typeof programs;

  /** What the app does not install yet: the tracker's own answer to one `unassign_ticket`, for B in the team's room. */
  const unassigning = (ledger: Ledger["Service"]) =>
    UnassignTicket.of({
      contract: unassign,
      call: ({ change }) => {
        const senders = [people.b] as const;
        const request = {
          issuer: Process.Id.make(crypto.randomUUID()),
          local: EntryId.make(crypto.randomUUID()),
        };
        const operation = "unassign_ticket" as const;
        const scope = {
          project,
          computer: place,
          room: "team",
          recipient: Process.Id.make(crypto.randomUUID()),
          writer: programs[operation].version,
          sentAt: 1,
          request,
        };
        const id = Program.DeliveryId.make(child(EntryName.make(request.issuer), request.local));
        const metadata = {
          identity: { _tag: "stamped", senders },
          tickets: { ...scope, operation },
        } as const;
        return tracker()
          .bind({ ...scope, senders, _tag: operation, change })
          .pipe(
            Effect.flatMap((bound) => bound.unassigning.call({ change, id, metadata })),
            Effect.orDie,
            Effect.provideService(Ledger, ledger),
            Effect.provideService(SendDoor, SendDoor.bound(project, place, senders)),
          );
      },
    });

  /** One life of the project, opened by one member, from here to the end of the scope. */
  const open = Effect.fnUntraced(function* (who: Who, between: Between = {}) {
    const senders = [people[who]] as const;
    // A project that starts again has made its ticket host again.
    const hosts = ticketHosts(
      (path) => Effect.succeed(programs[path.slice("tickets/".length) as Name].version),
      tracker(),
    );
    /** What the ticket host answered each time a job asked it. */
    const answers: { readonly _tag: string; readonly reason?: string }[] = [];
    const heard = <A extends { readonly _tag: string }>(asked: Effect.Effect<A>) =>
      (between.ask ?? ((same) => same))(asked).pipe(
        Effect.tap((answer) => Effect.sync(() => answers.push(answer))),
      );
    const packs = new Map([["fabrika", pack]]);
    let trusted: Node.ProjectHost | undefined;
    const all = Object.values(programs);
    const runner = yield* Node.openWith(
      {
        file,
        computer,
        access,
        programs: all.map(({ program }) => program),
        versions: new Map(all.map(({ program, version }) => [program, version])),
        senders,
        admissions: hosts.admissions,
        authorityHome: dirname(file) + "/authority",
        shell: { packs },
      },
      (host) => {
        trusted = host;
        return hosts
          .install({ project, computer: place }, { ...host, ...between.host?.(host) })
          .pipe(
            Effect.map((given) => {
              // SAFETY: these are the two services the host is for. Without one, the first line of a law fails by its name.
              const own = given as Context.Context<FileTicket | ReadTicket>;
              const filing = Context.get(own, FileTicket);
              const reading = Context.get(own, ReadTicket);
              const taking = unassigning(host.ledger);
              return Context.make(FileTicket, {
                ...filing,
                call: (input) => heard(filing.call(input)),
              }).pipe(
                Context.add(ReadTicket, {
                  ...reading,
                  call: (input) => heard(reading.call(input)),
                }),
                Context.add(UnassignTicket, {
                  ...taking,
                  call: (input) => heard(taking.call(input)),
                }),
              );
            }),
            Effect.orDie,
          );
      },
    );
    const { ledger, agentLedger } = trusted!;
    if (!agentLedger) return yield* Effect.die("no runner Ledger");
    const door = SendDoor.bound(project, place, senders);
    const live = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.provideService(SendDoor, door));
    const shell = runner.fabsh({ packs: packs });
    const opened = new Map<string, Effect.Success<ReturnType<typeof shell.prompt>>>();
    /** This member's prompt in a room. It stays open, so a line sent again there is the same request. */
    const prompt = Effect.fnUntraced(function* (room: string) {
      const at = opened.get(room) ?? (yield* live(shell.prompt("/public" + room)));
      opened.set(room, at);
      return at;
    });
    /** The job a sent line started. */
    const jobOf = Effect.fnUntraced(function* (entry: string) {
      const sent = (yield* live(runner.find())).find(
        ({ decision }) => decision._tag === "accepted" && decision.entry === entry,
      )!;
      const step = yield* Effect.repeat(live(runner.step(sent.send)), {
        until: (value) => !!value,
      });
      if (step?.result._tag !== "started") return yield* Effect.die("not started");
      const { name, id } = step.result.to;
      return { name, id, owner: step.to.id };
    });
    type Job = Effect.Success<ReturnType<typeof jobOf>>;
    /** Types one line in a room, and gives its reply and the job it started. */
    const type = Effect.fnUntraced(function* (
      room: string,
      program: Name,
      line: string,
      id: string = crypto.randomUUID(),
    ) {
      const at = yield* prompt(room);
      const imported = yield* live(at.line(`from ${tickets} use ${program}`));
      if (imported._tag !== "local") return yield* Effect.die(imported);
      const reply = yield* live(at.line(line, Program.DeliveryId.make(id)));
      if (reply._tag !== "accepted") return yield* Effect.die(reply);
      return { reply, job: yield* jobOf(reply.entry) };
    });
    /** Everything a job published, once it said how it ended. */
    const ended = Effect.fnUntraced(function* (program: Name, job: Job) {
      const seen = publicationsOf(ledger, programs[program].program, programs[program].version);
      const events = yield* seen.published(job, 1).pipe(
        Effect.timeoutOrElse({
          duration: "30 seconds",
          orElse: () => Effect.die(`${program} did not end, after: ${JSON.stringify(answers)}`),
        }),
      );
      return events.map(({ event }) => event);
    });
    /** Types a filing and waits for its result. */
    const files = Effect.fnUntraced(function* (room: string, drawn: Drawn, id?: string) {
      const typed = yield* type(room, "file_ticket", filing(drawn), id);
      return { ...typed, events: yield* ended("file_ticket", typed.job) };
    });
    const reads = Effect.fnUntraced(function* (room: string, ticket: number, more = "") {
      const typed = yield* type(room, "read_ticket", `read_ticket --ticket ${ticket}${more}`);
      return { ...typed, events: yield* ended("read_ticket", typed.job) };
    });
    const shown = (room: string) => Effect.flatMap(prompt(room), (at) => live(look(at)));
    /** B's own computer, joined to this project over its real socket. */
    const laptop = Effect.gen(function* () {
      const { gateway } = runner;
      if (!gateway) return yield* Effect.die("no way in for a member");
      const home = dirname(file) + "/laptop";
      const owner = people.b.actsFor;
      const binding = yield* gateway.register(yield* Node.prepare(project, owner, device, home));
      const at = { name: "tickets", hostname: "mini.local", bind: "127.0.0.1", port: 0 };
      const setup = JSON.stringify(yield* gateway.setup(at));
      const own = yield* Node.openWith(
        {
          computer: Node.Computer.cases.personal.make({
            project,
            place: Process.Place.make("personal"),
            owner,
          }),
          file: home + "/history.db",
          programs: [],
          senders: [binding.sender],
        },
        () => Effect.succeed(Context.empty()),
      );
      const { door, connect } = yield* own.attach(binding, []);
      const { remote } = yield* connect(setup);
      const joined = Effect.provideService(SendDoor, door);
      return {
        /** Types one line there, which the project takes. */
        type: Effect.fnUntraced(function* (room: string, program: Name, line: string) {
          const at = yield* own.fabsh({ remote }).prompt("/public" + room);
          const imported = yield* at.line(`from ${tickets} use ${program}`);
          if (imported._tag !== "local") return yield* Effect.die(imported);
          const reply = yield* at.line(line);
          if (reply._tag !== "accepted") return yield* Effect.die(reply);
        }, joined),
        shown: (room: string) =>
          own
            .fabsh({ remote })
            .prompt("/public" + room)
            .pipe(Effect.flatMap(look), joined),
      };
    });
    return {
      ledger,
      agentLedger,
      answers,
      prompt,
      live,
      type,
      ended,
      /** Sends one message to a job of a room. */
      send: ({ name, id }: Job, room: string, message: Schema.Json) =>
        live(
          runner.submit(
            { name, id, room, computer: place },
            Program.DeliveryId.make(crypto.randomUUID()),
            message,
          ),
        ),
      files,
      reads,
      shown,
      laptop,
      filed: read(ledger, TRACKER),
    };
  });

  /** The saved tickets of the closed project. */
  const saved = closed(Effect.flatMap(Ledger, (ledger) => read(ledger, TRACKER)));
  /** The mail that the jobs of one program got, as the closed file holds it. */
  const mail = (program: Name) =>
    closed(
      Effect.gen(function* () {
        const ledger = yield* Ledger;
        const names = yield* Stream.runCollect(ledger.streams("processes/"));
        const facts = yield* Effect.forEach(names, (name) => read(ledger, name));
        const jobs = facts.flat().flatMap(({ body }) => {
          const start = Schema.decodeUnknownOption(ProcessLedger.Starting)(body);
          return start._tag === "Some" && start.value.program === `${tickets}/${program}`
            ? [start.value.process]
            : [];
        });
        const rows = yield* Effect.forEach(jobs, (job) => read(ledger, InboxLedger.streamOf(job)));
        return rows.flat().map(({ arrivedAt, body }) => ({
          arrivedAt,
          body: Schema.decodeUnknownSync(ProcessLedger.Addressed)(body),
        }));
      }),
    );
  /** Damages the closed file: a row of the tickets that no reader understands. It gives back what mends it. */
  const damage = Effect.gen(function* () {
    const id = EntryId.make(crypto.randomUUID());
    yield* closed(
      Effect.flatMap(Ledger, (ledger) =>
        ledger.append(TRACKER, id, { type: "ticket", body: { damaged: true } }),
      ),
    );
    return Effect.scoped(
      Effect.map(database(file), (db) => {
        db.prepare("DELETE FROM ledger_entries WHERE stream=? AND id=?").run(TRACKER, id);
      }),
    );
  });
  /** Takes one right in a room away from B, as A who owns the room may do while the project is open. */
  const take = Effect.fnUntraced(function* (
    ledger: Ledger["Service"],
    room: string,
    relation: "reader" | "writer" | "user",
  ) {
    const stamp = yield* LedgerMiddleware.stamp(Identity.Stamp).pipe(
      Effect.provide(Identity.stamp),
      Effect.provideService(Identity.Senders, Effect.succeed([people.a] as const)),
    );
    yield* ledger.append(
      Permissions.STREAM,
      EntryId.make(crypto.randomUUID()),
      stamp({
        type: "Delete",
        body: { object: "room:" + room, relation, subject: "human:b" },
        metadata: { tree: { project, sentAt: 1 } },
      }),
    );
  });
  /** B adds a criterion to a ticket, on the closed file: no installed program changes a ticket yet. */
  const change = Effect.fnUntraced(function* (ticket: number, room: string, words: string) {
    const other = tracker();
    const db = Sqlite.fromNodeSqlite(yield* database(file));
    const senders = [people.b] as const;
    const origin = {
      project,
      computer: place,
      senders,
      room,
      recipient: Process.Id.make(crypto.randomUUID()),
      writer: programs.read_ticket.version,
      sentAt: 1,
      request: {
        issuer: Process.Id.make(crypto.randomUUID()),
        local: EntryId.make(crypto.randomUUID()),
      },
    };
    return yield* other
      .editCriterion(origin, { _tag: "add", ticket, expected: 1, words })
      .pipe(
        Effect.provide(
          Sqlite.layer(db, undefined, [TicketAdmission]).pipe(
            Layer.provide(Layer.succeed(TicketAdmission, other.admission)),
          ),
        ),
        Effect.provideService(SendDoor, SendDoor.bound(project, place, senders)),
      );
  }, Effect.scoped);
  return { people, open, saved, mail, damage, take, change };
});

/** A line holds no line break, and any other printable text can stand between its quotes. */
const letters = [..."abc XYZ019 -_.,:;!?()[]{}<>|&$#@*+=~^%/'`\"\\ğşİıçöüéßЖ中語", "\u{1f375}"];
const words = Schema.Array(Schema.Literals(letters))
  .check(Schema.isMaxLength(12))
  .pipe((letters) => Arbitrary.schema(letters));
const joinedWords = Arbitrary.map(words, (list) => list.join(""));
const spoken = Arbitrary.filter(joinedWords, (said) => /\S/u.test(said));
export const drawn = Arbitrary.all({
  title: spoken,
  body: joinedWords,
  criteria: Arbitrary.array(spoken, { maxLength: 3 }),
});
export type Drawn = {
  readonly title: string;
  readonly body: string;
  readonly criteria: readonly string[];
};
const quoted = (said: string) => `"${said.replaceAll(/["\\]/gu, "\\$&")}"`;
/** The line that files a drawn ticket, as a person types it. */
export const filing = ({ title, body, criteria }: Drawn, more = "") =>
  `file_ticket --title ${quoted(title)} --body ${quoted(body)} --criteria ${quoted(JSON.stringify(criteria))}${more}`;
/** The brief a ticket must have after it was filed, by the contract alone. */
export const briefOf = ({ title, body, criteria }: Drawn, ticket: number, who: Who) => ({
  ticket,
  revision: 1,
  author: who === "agent" ? { _tag: "agent", id: AGENT, owner: "a" } : { _tag: "human", id: who },
  title,
  titleVersion: 1,
  body,
  bodyVersion: 1,
  criteria: criteria.map((words, at) => ({
    id: at + 1,
    words,
    version: 1,
    opening: 1,
    state: "open",
    evidence: [],
  })),
  status: "triage",
  assignmentVersion: 1,
  links: [],
});
export const ending = (name: string, data: Schema.Json) => [{ _tag: "ending", name, data }];
export const refused = [{ _tag: "ended", reason: { _tag: "defect", class: "Refused" } }];
