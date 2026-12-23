// K1 to K9 of tickets 4206 and 4493: people file and read tickets on a real project file, through the ticket host that the app installs.
import dns from "node:dns";
import { createRequire } from "node:module";

import { NodeServices } from "@effect/platform-node";
import { beforeAll, expect, it } from "@effect/vitest";
import { EntryId, Ledger, Unreachable } from "@kalfa/ledger";
import { SendFailed } from "@kalfa/os";
import type { ProjectHost } from "@kalfa/os/node";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  Deferred,
  Effect,
  FileSystem,
  Layer,
  Option,
  Redacted,
  Schema,
  type Scope,
} from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";
import { vi } from "vitest";

import type * as Support from "./Tickets.test-support.ts";
import { TicketAdmission } from "./Tracker.ts";

const load = createRequire(import.meta.url);
const { briefOf, drawn, ending, filing, refused, stage, TRACKER }: typeof Support = load(
  "./Tickets.test-support.ts",
);
const { buildPacks }: typeof import("./Packs.ts") = load("./Packs.ts");

let pack: Effect.Success<ReturnType<typeof buildPacks>>;
beforeAll(async () => {
  pack = await Effect.runPromise(
    buildPacks("es2022").pipe(
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
    ),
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
const away = () => new Unreachable({ cause: Redacted.make("away") });
/** The project's Ledger, whose answer about the tickets is lost while `lost` says so. What it saved stays saved. */
const losing =
  (lost: () => boolean) =>
  (host: ProjectHost): ProjectHost => ({
    ...host,
    ledger: Ledger.of({
      ...host.ledger,
      transaction: (step) =>
        Effect.suspend(() => {
          let asked = false;
          return host.ledger
            .transaction((tx) =>
              step({
                ...tx,
                head: (name) => {
                  asked ||= name === TRACKER;
                  return tx.head(name);
                },
              }),
            )
            .pipe(
              Effect.flatMap((answer) =>
                asked && lost() ? Effect.fail(away()) : Effect.succeed(answer),
              ),
            );
        }),
    }),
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
              yield* host.send(job, "team", {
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
const troubled = (trouble: Trouble, left: () => boolean, real: ProjectHost): ProjectHost => {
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
  const bound = (bind: ProjectHost["bind"]): ProjectHost => ({
    ...real,
    bind: (...given) => (left() ? bind(...given) : real.bind(...given)),
  });
  const stored = (transaction: Ledger["Service"]["transaction"]): ProjectHost => ({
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
