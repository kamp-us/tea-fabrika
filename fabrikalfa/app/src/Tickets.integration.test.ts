// K1 to K9 of tickets 4206 and 4493, and E1 to E6 of ticket 4320: people file, read, reserve and assign tickets, check their plans and hand in
// a merge on a real project file, through the ticket host that the app installs.
import dns from "node:dns";
import { createRequire } from "node:module";

import { NodeServices } from "@effect/platform-node";
import { beforeAll, expect, inject, it } from "@effect/vitest";
import { plan } from "@kalfa/fabrika/tickets/read_ticket";
import { EntryId, Ledger } from "@kalfa/ledger";
import { SendFailed } from "@kalfa/os";
import type { PayingHost } from "@kalfa/os/node";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  Deferred,
  Effect,
  FileSystem,
  Option,
  Schedule,
  Schema,
  type Scope,
} from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";
import { vi } from "vitest";

import type * as Support from "./Tickets.test-support.ts";
import { TicketAdmission } from "./Tracker.ts";

const load = createRequire(import.meta.url);
const {
  away,
  briefOf,
  drawn,
  ending,
  filing,
  losing,
  refused,
  repository,
  stage,
  TRACKER,
  withHold,
}: typeof Support = load("./Tickets.test-support.ts");
const { loadPack }: typeof import("@kalfa/os/build") = load("@kalfa/os/build");

let pack: Effect.Success<ReturnType<typeof loadPack>>;
beforeAll(async () => {
  pack = await Effect.runPromise(
    loadPack(withHold(inject("pack"))).pipe(Effect.provide(Digest.layerWebCrypto)),
  );
});

type Stage = Effect.Success<ReturnType<typeof stage>>;
/** The waits are real: a job that asks again waits between its tries. */
const lab = <A, E>(law: (f: Stage) => Effect.Effect<A, E, Scope.Scope>) =>
  Effect.gen(function* () {
    const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    return yield* law(yield* stage(dir + "/project.db", pack));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive);
const depth = {
  arbitrary: { runs: runsFor({ fast: 3, full: 12 }), maxShrinks: 2 },
  timeout: 180_000,
};
/** A run of these waits for a script's ending, or for many tries, each of ten seconds or more. */
const few = { ...depth, arbitrary: { runs: runsFor({ fast: 3, full: 5 }), maxShrinks: 2 } };
const one = <const Values extends readonly [string, ...string[]]>(...values: Values) =>
  Arbitrary.schema(Schema.Literals(values));
const upTo = (least: number, most: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: least, maximum: most })));

/** A gate that says when somebody waits at it. */
const gate = Effect.gen(function* () {
  const reached = yield* Deferred.make<void>();
  const opened = yield* Deferred.make<void>();
  const pass = Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(opened));
  return {
    pass,
    reached: Deferred.await(reached).pipe(Effect.timeout("20 seconds")),
    open: Deferred.succeed(opened, undefined),
  };
});
/** A joined computer finds the project's by its name, which only this computer knows here. */
const named = Effect.acquireRelease(
  Effect.sync(() => {
    const original = dns.lookup;
    return vi.spyOn(dns, "lookup").mockImplementation((host, ...args) => {
      if (host !== "mini.local" && host !== "127.0.0.1") throw new Error("unexpected network");
      Reflect.apply(original, dns, ["127.0.0.1", ...args]);
    });
  }),
  (spy) => Effect.sync(() => spy.mockRestore()),
);
// B files from a computer of B's own, so there the project's own opener is another person than the author.
// Plants in Tickets.ts: `sentAt: 0`; another `local` in the request.
for (const who of ["a", "agent", "b"] as const)
  it.effect.prop(
    `K1 property: a filed ticket is read back as it was typed, with the one who filed it as its author for good (${who})`,
    { ticket: drawn, next: one("a", "b"), added: one("later", "zz") },
    ({ ticket, next, added }) =>
      lab((f) =>
        Effect.gen(function* () {
          const brief = briefOf(ticket, 1, who);
          yield* Effect.gen(function* () {
            const host = yield* f.open(who === "b" ? "a" : who);
            if (who === "b") {
              yield* named;
              yield* (yield* host.laptop).type("/team", "file_ticket", filing(ticket));
              yield* Effect.repeat(Effect.andThen(Effect.sleep("10 millis"), host.filed), {
                until: (rows) => rows.length > 0,
              }).pipe(Effect.timeout("20 seconds"));
            } else {
              const { events } = yield* host.files("/team", ticket);
              expect(events).toEqual(ending("filed", { ticket: 1, revision: 1 }));
            }
            expect((yield* host.reads("/team", 1)).events).toEqual(ending("found", { brief }));
          }).pipe(Effect.scoped);
          const [row] = yield* f.saved;
          expect(row!.body).toMatchObject({ senders: [brief.author], room: "team" });
          // The filing job's own mail says when the project got the request, and which one it is.
          const [mail, ...others] = yield* f.mail("file_ticket");
          expect(others).toEqual([]);
          expect(row!.body).toHaveProperty("sentAt", mail!.arrivedAt);
          expect(row!.body).toHaveProperty("request", mail!.body.send);
          yield* Effect.gen(function* () {
            const host = yield* f.open("b");
            expect((yield* host.reads("/team", 1)).events).toEqual(ending("found", { brief }));
          }).pipe(Effect.scoped);
          expect(yield* f.change(1, "team", added)).toMatchObject({ ticket: 1, revision: 2 });
          yield* Effect.gen(function* () {
            const host = yield* f.open(next);
            const { id, ...line } = briefOf({ ...ticket, criteria: [added] }, 1, who).criteria[0]!;
            const criteria = [...brief.criteria, { ...line, id: brief.criteria.length + id }];
            expect((yield* host.reads("/team", 1)).events).toEqual(
              ending("found", { brief: { ...brief, revision: 2, criteria } }),
            );
          }).pipe(Effect.scoped);
        }),
      ),
    depth,
  );

it.effect.prop(
  "K2 property: one request files one ticket, however often its line is sent and its answer is lost",
  { ticket: drawn, lost: upTo(1, 3), again: upTo(1, 3) },
  ({ ticket, lost, again }) =>
    lab((f) =>
      Effect.gen(function* () {
        let left = lost;
        const host = yield* f.open("a", { host: losing(() => left-- > 0) });
        const first = yield* host.files("/desk", ticket, "one");
        for (let n = 0; n < again; n++)
          expect(yield* host.files("/desk", ticket, "one")).toEqual(first);
        expect(first.events).toEqual(ending("filed", { ticket: 1, revision: 1 }));
        expect(host.answers.map(({ _tag }) => _tag)).toEqual([
          ...Array.from({ length: lost }, () => "failed"),
          "filed",
        ]);
        expect(yield* host.filed).toHaveLength(1);
      }),
    ),
  depth,
);

for (const trouble of ["not saved", "answer lost"] as const)
  it.effect.prop(
    `K3 property: a restart changes no saved ticket, and a job that was still asking files its ticket once (${trouble})`,
    { first: drawn, second: drawn },
    ({ first, second }) =>
      lab((f) =>
        Effect.gen(function* () {
          yield* Effect.gen(function* () {
            const host = yield* f.open("a");
            yield* host.files("/desk", first);
          }).pipe(Effect.scoped);
          const before = yield* f.saved;
          expect(before).toHaveLength(1);
          const job = yield* Effect.gen(function* () {
            const host = yield* f.open("a", {
              host: (real) =>
                trouble === "answer lost"
                  ? losing(() => true)(real)
                  : { ...real, bind: () => Effect.fail(new SendFailed({ reason: "unavailable" })) },
            });
            const { job } = yield* host.type("/desk", "file_ticket", filing(second));
            yield* Effect.repeat(Effect.sleep("10 millis"), {
              until: () => host.answers.length > 1,
            }).pipe(Effect.timeout("20 seconds"));
            return job;
          }).pipe(Effect.scoped);
          const stopped = yield* f.saved;
          expect(stopped.slice(0, 1)).toEqual(before);
          expect(stopped).toHaveLength(trouble === "answer lost" ? 2 : 1);
          yield* Effect.gen(function* () {
            const host = yield* f.open("a");
            const filed = ending("filed", { ticket: 2, revision: 1 });
            expect(yield* host.ended("file_ticket", job)).toEqual(filed);
            const brief = briefOf(second, 2, "a");
            expect((yield* host.reads("/desk", 2)).events).toEqual(ending("found", { brief }));
          }).pipe(Effect.scoped);
          const after = yield* f.saved;
          expect(after).toHaveLength(2);
          expect(after.slice(0, stopped.length)).toEqual(stopped);
        }),
      ),
    depth,
  );

// Plant: wait in the program's own recovery until each process is ready.
for (const program of ["file_ticket", "unassign_ticket"] as const)
  it.effect.prop(
    `K9 property: a project opens at once while ${program} still asks over a damaged row of the tickets, and the job ends once the row is mended`,
    { ticket: drawn },
    ({ ticket }) =>
      lab((f) =>
        Effect.gen(function* () {
          const mend = yield* f.damage;
          const again = (answers: readonly { readonly _tag: string }[]) =>
            Effect.repeat(Effect.sleep("10 millis"), { until: () => answers.length > 0 }).pipe(
              Effect.timeout("20 seconds"),
            );
          const job = yield* Effect.gen(function* () {
            const host = yield* f.open("b");
            const filed = program === "file_ticket";
            const { job } = yield* host.type("/team", program, filed ? filing(ticket) : program);
            if (!filed)
              yield* host.send(job, "/team", {
                _tag: "unassign",
                data: { ticket: 9, expected: { assignmentVersion: 1 } },
              });
            yield* again(host.answers);
            return job;
          }).pipe(Effect.scoped);
          yield* Effect.gen(function* () {
            const opened = yield* f.open("b").pipe(Effect.timeoutOption("10 seconds"));
            if (Option.isNone(opened)) return yield* Effect.die("the project is still closed");
            yield* again(opened.value.answers);
            const { jobs } = (yield* opened.value.shown("/team")).requests;
            expect(jobs.find(({ id }) => id === job.id)?.state).toBe("working");
          }).pipe(Effect.scoped);
          yield* mend;
          const host = yield* f.open("b");
          expect(yield* host.ended(program, job)).toEqual(
            program === "file_ticket"
              ? ending("filed", { ticket: 1, revision: 1 })
              : // Any answer but `unavailable` ends it. B is not the ticket's assigner, and the tracker says so.
                ending("rejected", { why: "Request refused" }),
          );
          expect(yield* host.filed).toHaveLength(program === "file_ticket" ? 1 : 0);
        }),
      ),
    depth,
  );

/** What one job shows, without what tells any two jobs apart: ids, places in the record and times. */
const plain = (shown: unknown, ticket: number): unknown =>
  JSON.parse(
    JSON.stringify(shown, (name, value) => {
      if (["position", "revision", "at", "through"].includes(name)) return "some " + name;
      if (name === "ticket" && value === ticket) return "the number";
      return typeof value === "string"
        ? value
            .replaceAll(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gu, "an id")
            .replaceAll(/\/(?:[0-9a-f]{2}){8,}/gu, "/a name")
            // An occurrence is a digest over the job's id.
            .replaceAll(/\b[0-9a-f]{64}\b/gu, "a digest")
            .replace("--ticket " + ticket, "--ticket the number")
        : value;
    }),
  );

it.effect.prop(
  "K4 property: a person without a ticket's room sees the same as for a number that does not exist, and cannot file there",
  { ticket: drawn, missing: upTo(2, 99), hiddenFirst: Arbitrary.schema(Schema.Boolean) },
  ({ ticket, missing, hiddenFirst }) =>
    lab((f) =>
      Effect.gen(function* () {
        yield* Effect.gen(function* () {
          yield* (yield* f.open("a")).files("/desk", ticket);
        }).pipe(Effect.scoped);
        const before = yield* f.saved;
        yield* Effect.gen(function* () {
          const host = yield* f.open("b");
          const seen = new Map<number, unknown>();
          for (const number of hiddenFirst ? [1, missing] : [missing, 1]) {
            const { job, events } = yield* host.reads("/team", number);
            const shown = yield* host.shown("/team");
            const rows = shown.rows.filter((row) => row.job.id === job.id);
            const requests = shown.requests.team.filter((item) => item.job === job.id);
            const jobs = shown.requests.jobs.filter(({ id }) => id === job.id);
            const exported = shown.jsonl.map((body) =>
              body
                .split("\n")
                .filter((line) => line.includes(job.id))
                .map((line): unknown => JSON.parse(line)),
            );
            expect(rows.map(({ text }) => text)).toContain(
              "failed to find the ticket: no such ticket, or this person cannot read it",
            );
            expect([requests.length, jobs.length]).toEqual([2, 1]);
            seen.set(number, plain({ events, rows, requests, jobs, exported }, number));
          }
          expect(seen.get(1)).toEqual(seen.get(missing));
          const desk = yield* host.prompt("/desk");
          yield* host.live(desk.line("from /packs/fabrika/tickets use file_ticket"));
          expect(yield* host.live(desk.line(filing(ticket)))).toMatchObject({
            _tag: "refused",
            fault: { code: "denied" },
          });
        }).pipe(Effect.scoped);
        expect(yield* f.saved).toEqual(before);
      }),
    ),
  depth,
);

for (const held of ["before the check", "after the check"] as const)
  it.effect.prop(
    `K5 property: a person who loses a right in the room ${held} is refused, and nothing is saved`,
    {
      ticket: drawn,
      program: one("file_ticket", "read_ticket"),
      right: one("user", "of the work"),
    },
    ({ ticket, program, right }) =>
      lab((f) =>
        Effect.gen(function* () {
          const at = yield* gate;
          yield* Effect.gen(function* () {
            yield* (yield* f.open("b")).files("/team", ticket);
          }).pipe(Effect.scoped);
          const before = yield* f.saved;
          expect(before).toHaveLength(1);
          yield* Effect.gen(function* () {
            const host = yield* f.open("b", {
              host: (real) => ({
                ...real,
                bind: (...given) =>
                  held === "before the check"
                    ? Effect.andThen(at.pass, real.bind(...given))
                    : Effect.tap(real.bind(...given), () => at.pass),
              }),
            });
            const line = program === "file_ticket" ? filing(ticket) : "read_ticket --ticket 1";
            const { job } = yield* host.type("/team", program, line);
            yield* at.reached;
            const work = program === "file_ticket" ? "writer" : "reader";
            yield* f.take(host.ledger, "team", right === "user" ? "user" : work);
            yield* at.open;
            expect(yield* host.ended(program, job)).toEqual(refused);
            expect(host.answers).toEqual([{ _tag: "failed", reason: "denied" }]);
          }).pipe(Effect.scoped);
          expect(yield* f.saved).toEqual(before);
        }),
      ),
    depth,
  );

const Forged = Schema.Struct({
  how: Schema.Literals(["made up", "copied", "changed"]),
  stream: Schema.Literals([TRACKER, "tracker/other", "reservations/trial"]),
  field: Schema.Natural,
  runner: Schema.Boolean,
});
it.effect.prop(
  "K6 property: nobody else writes a ticket or a reservation in the project's record",
  { ticket: drawn, forged: Arbitrary.schema(Schema.Array(Forged).check(Schema.isMinLength(4))) },
  ({ ticket, forged }) =>
    lab((f) =>
      Effect.gen(function* () {
        const host = yield* f.open("a");
        yield* host.files("/desk", ticket);
        const before = yield* host.filed;
        expect(before).toHaveLength(1);
        const real = Schema.decodeUnknownSync(Schema.JsonObject)(before[0]!.body);
        const fields = Object.keys(real);
        for (const { how, stream, field, runner } of forged) {
          const name = fields[field % fields.length]!;
          const body: Schema.Json = {
            "made up": { ticket: field },
            copied: real,
            changed: { ...real, [name]: "another" },
          }[how];
          const through = runner ? host.agentLedger : host.ledger;
          const refusal = yield* Effect.flip(
            through.append(stream, EntryId.make(crypto.randomUUID()), {
              type: before[0]!.type,
              body,
            }),
          );
          expect(refusal, `${how} ${name}`).toMatchObject({
            _tag: "AdmissionRefused",
            admission: TicketAdmission.key,
          });
        }
        expect(yield* host.filed).toEqual(before);
        yield* host.ledger.append("another", EntryId.make("one"), { type: "said", body: real });
      }),
    ),
  depth,
);

/** Each trouble on the way to an answer, and what the job must hear of it. */
const troubles = {
  "the record cannot be read": "unavailable",
  "the record crashes": "unavailable",
  "the check cannot be made": "unavailable",
  "the check crashes": "unavailable",
  "the sender is not known": "denied",
  "the sender may not": "denied",
  "the message is another": "invalid",
  "the row is no request": "invalid",
  "there is no row": "denied",
} as const;
type Trouble = keyof typeof troubles;
const troubled = (trouble: Trouble, left: () => boolean, real: PayingHost): PayingHost => {
  const read =
    (alter: (body: Schema.Json) => Schema.Json): Ledger["Service"]["transaction"] =>
    (step) =>
      real.ledger.transaction((tx) =>
        step({
          ...tx,
          get: (stream, id) =>
            Option.map(tx.get(stream, id), (row) =>
              stream.startsWith("inbox/") ? { ...row, body: alter(row.body) } : row,
            ),
        }),
      );
  const bound = (bind: PayingHost["bind"]): PayingHost => ({
    ...real,
    bind: (...given) => (left() ? bind(...given) : real.bind(...given)),
  });
  const stored = (transaction: Ledger["Service"]["transaction"]): PayingHost => ({
    ...real,
    ledger: Ledger.of({
      ...real.ledger,
      transaction: (step) => (left() ? transaction(step) : real.ledger.transaction(step)),
    }),
  });
  const body = Schema.decodeUnknownSync(Schema.JsonObject);
  switch (trouble) {
    case "the record cannot be read":
      return stored(() => Effect.fail(away()));
    case "the record crashes":
      return stored(() => Effect.die("crash"));
    case "the check cannot be made":
      return bound(() => Effect.fail(new SendFailed({ reason: "unavailable" })));
    case "the check crashes":
      return bound(() => Effect.die("crash"));
    case "the sender is not known":
      return bound(() => Effect.fail(new SendFailed({ reason: "unauthenticated" })));
    case "the sender may not":
      return bound(() => Effect.fail(new SendFailed({ reason: "denied" })));
    case "the message is another":
      return stored(read((saved) => ({ ...body(saved), message: { _tag: "@wake", data: 1 } })));
    case "the row is no request":
      return stored(read((saved) => ({ ...body(saved), more: true })));
    case "there is no row":
      return stored((step) =>
        real.ledger.transaction((tx) => step({ ...tx, get: () => Option.none() })),
      );
  }
};
const words = {
  denied: "file_ticket was refused: you may not do this here.",
  invalid: "file_ticket was refused: the project could not use the values it was given.",
};
// Every trouble on each run: the drawn part is the ticket and how long the trouble stays.
it.effect.prop(
  "K7 property: a job asks again while the record is away, and ends at once when its request can never work",
  { ticket: drawn, times: upTo(1, 3) },
  ({ ticket, times }) =>
    lab((f) =>
      Effect.gen(function* () {
        let trouble: Trouble = "the record crashes";
        let left = 0;
        let filed = 0;
        const host = yield* f.open("a", {
          host: (real) => {
            const all = new Map(
              (Object.keys(troubles) as Trouble[]).map((name) => [
                name,
                troubled(name, () => left > 0 && left-- > 0, real),
              ]),
            );
            return {
              ...real,
              ledger: Ledger.of({
                ...real.ledger,
                transaction: (step) =>
                  Effect.suspend(() => all.get(trouble)!.ledger.transaction(step)),
              }),
              bind: (...given) => Effect.suspend(() => all.get(trouble)!.bind(...given)),
            };
          },
        });
        for (const [name, reason] of Object.entries(troubles)) {
          trouble = name as Trouble;
          left = times;
          host.answers.length = 0;
          const { events } = yield* host.files("/desk", ticket);
          left = 0;
          const failed = { _tag: "failed", reason };
          if (reason === "unavailable") {
            const result = { ticket: ++filed, revision: 1 };
            expect(events, name).toEqual(ending("filed", result));
            expect(host.answers, name).toEqual([
              ...Array.from({ length: times }, () => failed),
              { _tag: "filed", ...result },
            ]);
          } else {
            expect(events, name).toEqual(refused);
            expect(host.answers, name).toEqual([failed]);
            const { notices } = yield* host.shown("/desk");
            expect(notices.at(-1)?.text, name).toBe(words[reason]);
          }
          expect(yield* host.filed, name).toHaveLength(filed);
        }
      }),
    ),
  depth,
);

/** Words that stand nowhere else, whatever a view does to its text. */
const marked = Arbitrary.map(
  Arbitrary.schema(
    Schema.Array(Schema.Literals([..."bcdfgkmp"])).check(Schema.isBetweenLength(6, 9)),
  ),
  (letters) => letters.join(""),
).pipe(
  Arbitrary.map((mark) => ({
    title: "qtitle" + mark,
    body: "qbody" + mark,
    criteria: ["qfirst" + mark, "qsecond" + mark],
  })),
);
for (const held of ["before the answer", "after the answer"] as const)
  it.effect.prop(
    `K8 property: a read in a wider room shows its other readers nothing of a closed room's ticket, held ${held} and after its end`,
    { ticket: marked },
    ({ ticket }) =>
      lab((f) =>
        Effect.gen(function* () {
          const marks = [ticket.title, ticket.body, ...ticket.criteria];
          const found = (shown: unknown) =>
            marks.filter((mark) => JSON.stringify(shown).includes(mark));
          const at = yield* gate;
          let reading = false;
          yield* named;
          const host = yield* f.open("a", {
            ask: (asked) => {
              if (!reading) return asked;
              return held === "before the answer"
                ? Effect.andThen(at.pass, asked)
                : Effect.tap(asked, () => at.pass);
            },
          });
          yield* host.files("/desk", ticket);
          const other = yield* host.laptop;
          reading = true;
          const line = "read_ticket --ticket 1 as reading";
          const { job } = yield* host.type("", "read_ticket", line);
          yield* at.reached;
          const during = yield* other.shown("");
          expect(during.requests.jobs).toMatchObject([
            { id: job.id, name: "reading", starter: "a", args: { ticket: 1 } },
          ]);
          expect(during.requests.jobs[0]!.state).not.toBe("ended");
          expect(found(during)).toEqual([]);
          yield* at.open;
          const brief = briefOf(ticket, 1, "a");
          expect(yield* host.ended("read_ticket", job)).toEqual(ending("found", { brief }));
          const after = yield* other.shown("");
          expect(found(after)).toEqual([]);
          expect(after.rows.map(({ text }) => text)).toContain("found ticket 1");
          for (const exported of [...after.text, ...after.jsonl])
            expect(exported).toContain("found ticket 1");
          // The same search finds every word for A, who asked.
          expect(found(yield* host.shown(""))).toEqual(marks);
        }),
      ),
    depth,
  );

type Host = Effect.Success<ReturnType<Stage["open"]>>;
type Job = Parameters<Host["ended"]>[1];
type Ticket = Support.Drawn;
const A = { _tag: "human", id: "a" } as const;
const B = { _tag: "human", id: "b" } as const;
/** A commit nobody merged. */
const loose = "c".repeat(40);
const criterion = (ticket: number) => `--ticket ${ticket} --criterion 1 --opening 1`;
const evidenceFor = (ticket: number, reference = loose) => ({
  project: "trial",
  ticket,
  criterion: 1,
  opening: 1,
  version: 1,
  kind: "merge",
  source: repository,
  reference,
});
/** Every way to ask the five, in an order in which each can be answered, and what each says to it of a ticket nobody has touched. */
const uses = (drawn: Ticket, ticket: number) => {
  const filed = briefOf(drawn, ticket, "a");
  const named = {
    ...filed,
    revision: 2,
    assignmentVersion: 2,
    assignee: A,
    status: "in_progress",
  };
  const given = { ...named, revision: 3, assignmentVersion: 3, assignee: B };
  // The host's word for a no, and what the program says of it.
  const no = { _tag: "failed", reason: "denied" };
  return {
    take: {
      program: "reserve",
      slot: 0,
      line: "hold",
      data: { brief: filed },
      says: ending("held", { brief: filed }),
      no: { _tag: "failed", why: "Request refused" },
      refuses: ending("failed", { why: "Request refused" }),
    },
    if_empty: {
      program: "assign_ticket",
      slot: 1,
      line: "hold",
      input: "name",
      data: { brief: filed },
      says: ending("assigned", { brief: named }),
      no,
      refuses: refused,
    },
    assign: {
      program: "assign_ticket",
      line: "assign_ticket",
      data: { ticket, expected: { assignmentVersion: 2, assignee: A }, assignee: B },
      says: ending("assigned", { brief: given }),
      no,
      refuses: refused,
    },
    check: {
      program: "check_plan",
      slot: 2,
      line: "hold",
      data: { brief: filed },
      says: ending("blocked", { why: "There is no recorded plan." }),
      no: { _tag: "wait", reason: "denied" },
      refuses: ending("blocked", { why: "The plan check was refused." }),
    },
    verify: {
      program: "verify_landing",
      line: "verify_landing " + criterion(ticket),
      data: { commit: loose },
      says: ending("rejected", { why: "This commit is not a verified merge" }),
      no: { _tag: "rejected", why: "No local ticket" },
      refuses: ending("rejected", { why: "No local ticket" }),
    },
    record: {
      program: "record_evidence",
      line: "record_evidence " + criterion(ticket),
      data: { evidence: evidenceFor(ticket) },
      says: ending("rejected", { why: "Evidence does not fit this criterion" }),
      no,
      refuses: refused,
    },
  } as const;
};
type Use = keyof ReturnType<typeof uses>;
const every = ["take", "if_empty", "assign", "check", "verify", "record"] as const;
/** A ticket whose first criterion a merge can be offered for. */
const withCriterion = Arbitrary.map(drawn, (ticket) => ({
  ...ticket,
  criteria: ["code", ...ticket.criteria],
}));
/** Starts what asks in this way, sends it its message, and gives the job and the one step that asks. */
const asks = Effect.fnUntraced(function* (
  host: Host,
  room: string,
  drawn: Ticket,
  ticket: number,
  use: Use,
) {
  const one = uses(drawn, ticket)[use];
  const name = one.line === "hold" ? "hold" : one.program;
  const { job } = yield* host.type(room, name, one.line);
  yield* host.send(job, room, { _tag: "input" in one ? one.input : use, data: one.data });
  const step = "slot" in one ? yield* host.stepOf(job, one.slot) : job;
  return { job, step, events: host.ended(one.program, step) };
});

it.effect.prop(
  "E1 property: each program gets the answer for its own request, and a saved row names who asked and the script it is for",
  { ticket: withCriterion },
  ({ ticket }) =>
    lab((f) =>
      Effect.gen(function* () {
        const host = yield* f.open("a");
        yield* host.files("/desk", ticket);
        const jobs = new Map<Use, Job>();
        const steps = new Map<Use, Job>();
        for (const use of every) {
          const { job, step, events } = yield* asks(host, "/desk", ticket, 1, use);
          expect(yield* events, use).toEqual(uses(ticket, 1)[use].says);
          jobs.set(use, job);
          steps.set(use, step);
        }
        // Each script hands on what its step was told.
        const { take, if_empty, check } = uses(ticket, 1);
        const why = { why: "There is no recorded plan." };
        expect([
          yield* host.ended("hold", jobs.get("take")!),
          yield* host.ended("hold", jobs.get("if_empty")!),
          yield* host.ended("hold", jobs.get("check")!),
        ]).toEqual([take.says, ending("held", if_empty.says[0]!.data), ending("refused", why)]);
        expect(check.data).toEqual(take.data);

        const about = (use: Use) => ({
          id: jobs.get(use)!.id,
          step: steps.get(use)!.name,
          project: "trial",
          ticket: 1,
          revision: 1,
        });
        expect((yield* host.reserved).map(({ type, body }) => ({ type, body }))).toMatchObject([
          { type: "take", body: { origin: { senders: [A] }, job: about("take"), work: "land" } },
        ]);
        const rows = yield* host.filed;
        expect(rows.map(({ type }) => type)).toEqual(["file", "if_empty", "assign"]);
        expect(rows[1]!.body).toMatchObject({
          senders: [A],
          mutation: { job: about("if_empty") },
        });
        expect(rows[2]!.body).toMatchObject({ senders: [A] });
      }),
    ),
  few,
);

/** What a step asks with instead of what it was sent, each time something its sender could have asked for. */
const swapped = (use: Use, input: Readonly<Record<string, unknown>>, other: Ticket) => {
  const brief = briefOf(other, 2, "a");
  switch (use) {
    case "take":
    case "check":
      return { ...input, brief };
    case "if_empty":
      return { ...input, change: { _tag: "if_empty", brief } };
    case "assign":
      return { ...input, change: { ...uses(other, 1).assign.data, _tag: "assign", assignee: A } };
    case "verify":
      return { ...input, commit: "d".repeat(40) };
    case "record":
      return { ...input, evidence: evidenceFor(1, "d".repeat(40)) };
  }
};
it.effect.prop(
  "E2 property: a step that asks with something else than it was sent is refused, and nothing is saved",
  { ticket: withCriterion, other: withCriterion },
  ({ ticket, other }) =>
    lab((f) =>
      Effect.gen(function* () {
        let use: Use = "take";
        const host = yield* f.open("a", {
          swap: (input, program) =>
            program === uses(ticket, 1)[use].program ? swapped(use, input, other) : input,
        });
        yield* host.files("/desk", ticket);
        yield* host.files("/desk", other);
        const before = yield* host.filed;
        for (const next of every) {
          use = next;
          host.answers.length = 0;
          const { no, refuses } = uses(ticket, 1)[use];
          const { events } = yield* asks(host, "/desk", ticket, 1, use);
          expect(yield* events, use).toEqual(refuses);
          // The one that is told a reason hears that its message was another.
          expect(host.answers, use).toEqual([use === "record" ? { ...no, reason: "invalid" } : no]);
        }
        expect(yield* host.filed).toEqual(before);
        expect(yield* host.reserved).toEqual([]);
      }),
    ),
  depth,
);

/** A look at a room that moves meanwhile is cut off with "denied", so whoever waits for something there looks again. */
const whole = <A, E, R>(look: Effect.Effect<A, E, R>) =>
  Effect.retry(look, {
    while: (cause) => Schema.is(SendFailed)(cause) && cause.reason === "denied",
    schedule: Schedule.spaced("50 millis"),
  }).pipe(Effect.timeout("20 seconds"));

// Fixed: each is one path, and the end of B's script waits for a look that comes every ten seconds (4000).
for (const [input, why] of [
  ["take", "Request refused"],
  ["name", "No local ticket"],
  ["check", "The plan check was refused."],
] as const)
  it.effect(
    `E3 scenario: B connects A's read of a closed room's ticket to B's own script, and the script gets no text (${input})`,
    () =>
      lab((f) =>
        Effect.gen(function* () {
          const ticket = { title: "qtitlebcd", body: "qbodyfgk", criteria: ["qfirstmpb"] };
          const marks = [ticket.title, ticket.body, ...ticket.criteria];
          const found = (shown: unknown) =>
            marks.filter((mark) => JSON.stringify(shown).includes(mark));
          const at = yield* gate;
          let reading = false;
          yield* named;
          const host = yield* f.open("a", {
            ask: (asked, program) =>
              reading && program === "read_ticket" ? Effect.andThen(at.pass, asked) : asked,
          });
          yield* host.files("/desk", ticket);
          const before = yield* host.filed;
          const other = yield* host.laptop;
          reading = true;
          // A script, since `reserve` alone is refused for everyone. It hands on every brief it gets, so a leak shows in its ending.
          yield* other.type("", "hold", "hold as mine");
          const { job } = yield* host.type("", "read_ticket", "read_ticket --ticket 1 as lookup");
          yield* at.reached;
          const line = `@lookup: found -> @mine.${input}`;
          expect(yield* other.line("", line)).toMatchObject({ _tag: "accepted" });
          yield* Effect.repeat(Effect.andThen(Effect.sleep("50 millis"), whole(other.shown(""))), {
            until: ({ rows }) => rows.some(({ text }) => text === "connected " + line),
          }).pipe(Effect.timeout("20 seconds"));
          yield* at.open;
          const brief = briefOf(ticket, 1, "a");
          expect(yield* host.ended("read_ticket", job)).toEqual(ending("found", { brief }));
          // Only after the script's own ending can a search say that nothing came through.
          const shown = yield* Effect.repeat(
            Effect.andThen(Effect.sleep("250 millis"), whole(other.shown(""))),
            {
              until: ({ requests }) =>
                requests.jobs.some(({ name, state }) => name === "mine" && state === "ended"),
            },
          ).pipe(Effect.timeout("45 seconds"));
          const mine = shown.requests.team.filter(({ source }) => source === "hold as mine");
          expect(found(shown)).toEqual([]);
          expect(mine.map(({ outcome }) => outcome)).toEqual(ending("refused", { why }));
          expect(yield* host.filed).toEqual(before);
          expect(yield* host.reserved).toEqual([]);
          // The same search finds every word for A, who read it.
          expect(found(yield* whole(host.shown("")))).toEqual(marks);
        }),
      ),
    180_000,
  );

// Fixed: each is one path, and the script's ending waits for a look that comes every ten seconds (4000).
for (const use of ["take", "if_empty"] as const)
  it.effect(
    `E4 scenario: a project that closes after ${use} was saved and before its step heard so saves it once and tells it once`,
    () =>
      lab((f) =>
        Effect.gen(function* () {
          const ticket = { title: "Help link", body: "", criteria: ["code"] };
          yield* Effect.scoped(Effect.flatMap(f.open("a"), (host) => host.files("/desk", ticket)));
          const saved = Effect.all({ tickets: f.saved, reservations: f.reserved });
          const { job, step } = yield* Effect.gen(function* () {
            const host = yield* f.open("a", { host: losing(() => true) });
            const asking = yield* asks(host, "/desk", ticket, 1, use);
            yield* Effect.repeat(Effect.sleep("10 millis"), {
              until: () => host.answers.length > 1,
            }).pipe(Effect.timeout("20 seconds"));
            return asking;
          }).pipe(Effect.scoped);
          const stopped = yield* saved;
          expect({
            tickets: stopped.tickets.map(({ type }) => type),
            reservations: stopped.reservations.map(({ type }) => type),
          }).toEqual(
            use === "take"
              ? { tickets: ["file"], reservations: ["take"] }
              : { tickets: ["file", "if_empty"], reservations: [] },
          );
          const { program, says } = uses(ticket, 1)[use];
          const told = (host: Host) =>
            Effect.all([host.ended(program, step), host.ended("hold", job)]);
          const all = [says, ending("held", says[0]!.data)];
          yield* Effect.scoped(
            Effect.gen(function* () {
              expect(yield* told(yield* f.open("a"))).toEqual(all);
            }),
          );
          // One more life of the project tells and saves nothing new.
          yield* Effect.scoped(
            Effect.gen(function* () {
              const host = yield* f.open("a");
              yield* Effect.sleep("500 millis");
              expect(yield* told(host)).toEqual(all);
            }),
          );
          expect(yield* saved).toEqual(stopped);
        }),
      ),
    180_000,
  );

/** Each trouble between a step and the project's own look at its request: where it is, what it is, and whether the step may ask again. */
const unmade = () => Effect.fail(new SendFailed({ reason: "unavailable" }));
const crash = () => Effect.die("crash");
const astray = {
  "the check cannot be made": { at: "bind", is: unmade, again: true },
  "the check crashes": { at: "bind", is: crash, again: true },
  "the script cannot be found": { at: "jobOf", is: unmade, again: true },
  "the search for the script crashes": { at: "jobOf", is: crash, again: true },
  "the sender may not": {
    at: "bind",
    is: () => Effect.fail(new SendFailed({ reason: "denied" })),
    again: false,
  },
} as const;
// Every program meets every trouble on each run: the drawn part is the ticket and how long the trouble stays.
it.effect.prop(
  "E5 property: each program is asked again while the project cannot check it, and hears its own refusal at once",
  { ticket: withCriterion, times: upTo(1, 3) },
  ({ ticket, times }) =>
    lab((f) =>
      Effect.gen(function* () {
        let trouble: (typeof astray)[keyof typeof astray] = astray["the check crashes"];
        let left = 0;
        const now = (at: "bind" | "jobOf") => trouble.at === at && left > 0 && left-- > 0;
        const host = yield* f.open("a", {
          host: (real) => ({
            ...real,
            bind: (...given) =>
              Effect.suspend(() => (now("bind") ? trouble.is() : real.bind(...given))),
            jobOf: (request) =>
              Effect.suspend(() => (now("jobOf") ? trouble.is() : real.jobOf(request))),
          }),
        });
        let number = 0;
        for (const [name, next] of Object.entries(astray)) {
          trouble = next;
          yield* host.files("/desk", ticket);
          number++;
          for (const use of every) {
            // Only work that is reserved or given for a script asks which script that is.
            if (next.at === "jobOf" && use !== "take" && use !== "if_empty") continue;
            const about = name + ", " + use;
            const { no, refuses, says } = uses(ticket, number)[use];
            host.answers.length = 0;
            left = next.again ? times : 1;
            const { events } = yield* asks(host, "/desk", ticket, number, use);
            expect(yield* events, about).toEqual(next.again ? says : refuses);
            const later =
              use === "record"
                ? { _tag: "failed", reason: "unavailable" }
                : { _tag: "unavailable" };
            expect(host.answers.slice(0, next.again ? -1 : 1), about).toEqual(
              next.again ? Array.from({ length: times }, () => later) : [no],
            );
          }
        }
      }),
    ),
  few,
);

it.effect.prop(
  "E6 property: a kalfa without a planner says that there is no plan, and never that a plan fits",
  { ticket: withCriterion, made: Arbitrary.schema(plan) },
  ({ ticket, made }) =>
    lab((f) =>
      Effect.gen(function* () {
        const says = Effect.fnUntraced(function* (host: Host, brief: unknown) {
          const { job } = yield* host.type("/desk", "check_plan", "check_plan");
          yield* host.send(job, "/desk", { _tag: "check", data: { brief } });
          return yield* host.ended("check_plan", job);
        });
        const filed = briefOf(ticket, 1, "a");
        yield* Effect.gen(function* () {
          const host = yield* f.open("a");
          yield* host.files("/desk", ticket);
          expect(yield* says(host, filed)).toEqual(
            ending("blocked", { why: "There is no recorded plan." }),
          );
        }).pipe(Effect.scoped);
        expect(yield* f.planned(1, "desk", made)).toMatchObject({ _tag: "recorded", revision: 2 });
        const host = yield* f.open("a");
        const [read] = (yield* host.reads("/desk", 1)).events;
        expect(read).toMatchObject({ data: { brief: { revision: 2, plan: made } } });
        const { brief } = Schema.decodeUnknownSync(
          Schema.Struct({ data: Schema.Struct({ brief: Schema.JsonObject }) }),
        )(read).data;
        // Asked with the ticket as it is now, and as it was before the plan.
        for (const asked of [brief, filed])
          expect(yield* says(host, asked)).toEqual(
            ending("blocked", {
              why: "This kalfa has no plan_work, so it cannot check the saved plan. Install a kalfa that has it.",
            }),
          );
      }),
    ),
  depth,
);
