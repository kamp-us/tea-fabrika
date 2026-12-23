// The laws of ticket 4298 for saved jobs: a record that only one job needs holds that job, and the project opens.
import { expect, it } from "@effect/vitest";
import {
  BadRow,
  EntryId,
  type Entry,
  type Ledger,
  StorageFailed,
  Unreachable,
} from "@kalfa/ledger";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Record, Redacted, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { version } from "./Pack.test-support.ts";
import { lab, nameOf, statuses } from "./ProjectStart.test-support.ts";
import { read } from "./Send.test-support.ts";
import { draws } from "./Tree.test-support.ts";

/** Every run goes through every case of its law, so a few are enough. */
const each = { arbitrary: { runs: runsFor({ fast: 3, full: 12 }) } };
type Body = Readonly<Record<string, Schema.Json>>;

/** Whether this row is about the one step of this script. */
const isStep = ({ stream }: Entry, script: { readonly id: string }) =>
  stream.startsWith("processes/") && stream.includes(script.id);
/** One change to one row, which only the named job reads. */
const faults: Readonly<
  Record<string, { of: "native" | "script" | "step"; edit: (body: Body) => Body }>
> = {
  "a script without its launch": { of: "script", edit: Record.remove("args") },
  "a script whose launch does not read": {
    of: "script",
    edit: (body) => ({ ...body, args: { ...(body["args"] as Body), owned: [{ path: "x" }] } }),
  },
  "a script whose launch is another's": {
    of: "script",
    edit: (body) => ({ ...body, args: { ...(body["args"] as Body), name: "another" } }),
  },
  "a step that is not its script's": {
    of: "step",
    edit: (body) => ({ ...body, version: version(77) }),
  },
  "a program with args it does not take": { of: "native", edit: (body) => ({ ...body, args: 1 }) },
  "a script's step with args it does not take": {
    of: "step",
    edit: (body) => ({ ...body, args: 1 }),
  },
};

// Plants: run the job on the installed version; hold it and not its children; save no row that says why; stop the open.
// Each fault runs apart, with every draw, because one draw opens the project three times for it.
for (const [fault, { of, edit }] of Object.entries(faults))
  it.effect.prop(
    `SJ1 property: a job whose own record cannot be read is held with its children and nothing more is saved for them, while the project opens and every other job works, for ${fault}`,
    draws,
    Effect.fnUntraced(function* (draw) {
      const f = yield* lab(draw, { names: ["ci", "board"], script: "check" });
      const lines = ["summon ci as own", "summon board as good"];
      const jobs = yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open();
          yield* p.deploy(f.file("one", lines));
          const jobs = {
            native: yield* p.job("ci", "native"),
            script: yield* p.job("check", "script"),
            well: yield* p.job("board", "well"),
          };
          yield* Effect.repeat(Effect.andThen(Effect.yieldNow, f.history(f.ledger)), {
            until: (rows) => rows.some((row) => row.type === "started" && isStep(row, jobs.script)),
          });
          return jobs;
        }),
      );
      const all = yield* f.history(f.ledger);
      const starting = all.filter((row) => row.type === "starting").map((row) => row.body as Body);
      const step = all.find((row) => isStep(row, jobs.script))!.body as Body;
      const id = { native: jobs.native.id, script: jobs.script.id, step: step["id"] }[of];
      let ledger = yield* f.cut(f.ledger, undefined, undefined, (row: Entry) =>
        row.type === "starting" && (row.body as Body)["id"] === id
          ? edit(row.body as Body)
          : row.body,
      );
      /** Every row about these jobs. */
      const about = (source: Ledger["Service"]) =>
        Effect.map(f.history(source), (rows: Entry[]) =>
          rows.filter(
            ({ stream }) =>
              stream !== "os/code" &&
              [id, ...(of === "script" ? [step["id"]] : [])].some((held) => {
                const at = starting.find((body) => body["id"] === held)!;
                return [
                  ProcessLedger.streamOf(nameOf(at["process"] as string)),
                  InboxLedger.streamOf(nameOf(at["process"] as string)),
                  "journal/" + (at["journal"] as string),
                ].includes(stream);
              }),
          ),
        );
      const before = yield* about(ledger);
      expect(before.length).toBeGreaterThan(1);
      for (const n of [1, 2]) {
        ledger = yield* f.cut(ledger);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const p = yield* f.open([f.guest], ledger);
            const reports = statuses(yield* p.deploy(f.file("open" + n, lines)));
            expect(reports.get(nameOf("good"))).toMatchObject({ status: "running" });
            expect(reports.get(nameOf("own"))).toMatchObject({ status: "running" });
            expect(p.rooms.installed.unreadable()).toMatchObject([{ id, what: "job" }]);
            const count = f.seen.work.length;
            yield* p.work(jobs.well, n);
            yield* Effect.repeat(Effect.yieldNow, { until: () => f.seen.work.length > count });
            expect(f.seen.work.at(-1)).toMatchObject({ process: jobs.well.id, n });
            yield* p.job("board", "more" + n);
          }),
        );
        expect(yield* about(ledger)).toEqual(before);
        const refused = (yield* read(ledger, "os/code")).filter((r) => r.type === "code.refused");
        expect(refused).toHaveLength(n);
        expect(refused.at(-1)!.body).toMatchObject({ id, reason: "unreadable record" });
      }
    }, Effect.scoped),
    each,
  );

const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);
const mails = [
  "never here",
  "once here",
  "message",
  "a message its Ledger cannot read",
  "room",
] as const;
// Plants: wait for a version that was never here; answer a line whose version may come back; let mail that does not read stop the open; let the room's jobs run without it; name a message as the room's own record; hold the room for storage that failed; hold it for a Ledger that is away.
it.effect.prop(
  "SJ2 property: a line its room had not answered is refused when its version was never here, waits when it was, and a room that does not read is held alone with the jobs started in it, and goes on with a kalfa that reads it",
  draws,
  Effect.fnUntraced(function* (draw) {
    const f = yield* lab(draw, { names: ["board", "ci"] });
    const gone = yield* f.another(["board"], []);
    const lines = ["summon board as good"];
    const early = yield* Effect.scoped(
      Effect.gen(function* () {
        const p = yield* f.open();
        yield* p.deploy(f.file("one", lines));
        const early = yield* p.job("board", "early");
        yield* p.job("ci", "late");
        return early;
      }),
    );
    const all = yield* f.history(f.ledger);
    const late = all.filter((row) => row.stream.startsWith("inbox/rooms/")).at(-1)!;
    const accepted = all.find((row) => row.stream === "os/sends" && row.position > late.position)!;
    const room = (late.body as { readonly to: { readonly id: string } }).to.id;
    const text = (body: Schema.Json, from: string, to: string) =>
      JSON.parse(JSON.stringify(body).replaceAll(from, to)) as Schema.Json;
    // Every history is made before the clock moves.
    const histories = yield* Effect.forEach(mails, (mail) =>
      Effect.map(
        // In the first, a build without the program is the only one this history knows.
        f.cut(f.ledger, accepted.position, undefined, (row: Entry) =>
          mail === "never here" && row.stream === "os/code"
            ? text(row.body, "/packs/sample/ci", "/packs/sample/none")
            : row.body,
        ),
        (ledger) => ({ mail, ledger }),
      ),
    );
    const isLate = (row: Entry) => row.stream === late.stream && row.id === late.id;
    /** The same history, as a kalfa meets it that cannot read this one row. */
    const seenBy = (mail: (typeof mails)[number], row: Entry): Schema.Json =>
      mail === "message" && isLate(row)
        ? text(row.body, '"_tag":"start"', '"_tag":"none"')
        : mail === "room" && row.type === "starting" && (row.body as Body)["id"] === room
          ? { ...(row.body as Body), args: 1 }
          : row.body;
    const answers = (source: Ledger["Service"]) =>
      Effect.map(read(source, "os/steps"), (rows) =>
        rows.map((row) => ((row.body as Body)["result"] as Body)["_tag"]),
      );
    // Storage that failed, or a Ledger that is away, says nothing about the message. It may read at the next open, so this one is refused.
    const { ledger: sound } = histories[2]!;
    for (const fault of [
      new StorageFailed({ cause: Redacted.make("disk") }),
      new Unreachable({ cause: Redacted.make("away") }),
    ]) {
      const out: Ledger["Service"] = {
        ...sound,
        read: (...args) =>
          Stream.mapEffect(sound.read(...args), (row) =>
            isLate(row) ? Effect.fail(fault) : Effect.succeed(row),
          ),
      };
      expect(
        yield* Effect.flip(Effect.scoped(Effect.asVoid(f.open([f.guest], out)))),
        fault._tag,
      ).toMatchObject({ _tag: "StartupFailed" });
    }
    // Mail is looked at again on this clock.
    const turn = Effect.andThen(
      TestClock.adjust(recheck),
      Effect.repeat(Effect.yieldNow, { times: 100 }),
    );
    for (const { mail, ledger } of histories) {
      const held = mail !== "never here" && mail !== "once here";
      const met: Ledger["Service"] = {
        ...ledger,
        read: (...args) =>
          Stream.mapEffect(ledger.read(...args), (row) =>
            mail === "a message its Ledger cannot read" && isLate(row)
              ? Effect.fail(new BadRow({ cause: Redacted.make("not JSON") }))
              : Effect.succeed({ ...row, body: seenBy(mail, row) }),
          ),
      };
      for (const n of [1, 2]) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const p = yield* f.open([f.guest], met, false, held ? undefined : gone.installation);
            const reports = statuses(yield* p.deploy(f.file("open" + n, lines)));
            expect(reports.get(nameOf("good"))).toMatchObject({ status: "running" });
            expect(p.rooms.installed.unreadable()).toMatchObject(
              held
                ? [{ id: room, room: "public", what: mail === "room" ? "room" : "message" }]
                : [],
            );
            if (held) {
              const count = f.seen.work.length;
              expect((yield* p.line("board as more" + n, "more" + n))._tag).toBe("pending");
              expect((yield* p.work(early, n))._tag).toBe("pending");
              yield* Effect.repeat(turn, { times: 5 });
              expect(f.seen.work).toHaveLength(count);
            } else yield* Effect.repeat(turn, { times: 5 });
            if (mail === "never here") yield* p.job("board", "more" + n);
          }),
        );
        expect(yield* answers(ledger), mail).toEqual(
          mail === "never here"
            ? ["started", "refused", ...Array.from({ length: n }, () => "started")]
            : ["started"],
        );
      }
      if (mail === "never here") continue;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open([f.guest], ledger);
          expect(p.rooms.installed.unreadable()).toEqual([]);
          for (let left = 50; left > 0 && (yield* answers(ledger)).length < 2; left--) yield* turn;
          expect(yield* answers(ledger), mail).toEqual(["started", "started"]);
          if (!held) return;
          const count = f.seen.work.length;
          yield* p.work(early, 3);
          yield* Effect.repeat(Effect.yieldNow, { until: () => f.seen.work.length > count });
          expect(f.seen.work.at(-1)).toMatchObject({ process: early.id, n: 3 });
          yield* p.job("board", "after");
        }),
      );
    }
  }, Effect.scoped),
  each,
);

/** One change to a row that says which version of a program was here. None of them reads as such a row any more. */
const unread: Readonly<Record<string, (body: Body) => Schema.Json>> = {
  "nothing in it": () => null,
  "no program": Record.remove("registration"),
  "no version": Record.remove("version"),
  "a version that is no digest": (body) => ({ ...body, version: "7" }),
  "another kind of row": (body) => ({ ...body, _tag: "code.none" }),
};
// Plants: refuse the open; skip the row; read these rows when no line needs them; let one that the Ledger cannot read stop the open; take storage that failed for such a row.
for (const was of ["once here", "never here"])
  it.effect.prop(
    `SJ5 property: a line whose version is not here waits as it was saved while a row of what was here does not read, and the project opens and works. Once every row reads, or the version is back, it is settled as for a version that was ${was}`,
    draws,
    Effect.fnUntraced(function* (draw) {
      const f = yield* lab(draw, { names: ["board", "ci"] });
      const gone = (yield* f.another(["board"], [])).installation;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open();
          yield* p.deploy(f.file("one", ["summon board as good"]));
          yield* p.job("ci", "late");
        }),
      );
      const all = yield* f.history(f.ledger);
      const mail = all.filter((row) => row.stream.startsWith("inbox/rooms/")).at(-1)!;
      const accepted = all.find(
        (row) => row.stream === "os/sends" && row.position > mail.position,
      )!;
      // Every history is made before the clock moves.
      const copyOf = f.cut(f.ledger, accepted.position, undefined, (row: Entry) => {
        const text = JSON.stringify(row.body);
        return was === "never here" && row.stream === "os/code"
          ? (JSON.parse(text.replaceAll("/packs/sample/ci", "/packs/sample/none")) as Schema.Json)
          : row.body;
      });
      const [ledger, spare] = [yield* copyOf, yield* copyOf];
      const loads = (yield* read(ledger, "os/code")).filter((row) => row.type === "code.loaded");
      const own = loads.find(({ body }) =>
        ["/packs/sample/ci", "/packs/sample/none"].includes(
          (body as Body)["registration"] as string,
        ),
      )!;
      /** The same history while this row does not read, for this kalfa or for its Ledger. */
      const met = (
        source: Ledger["Service"],
        id: Entry["id"],
        edit?: (body: Body) => Schema.Json,
        fault: BadRow | StorageFailed = new BadRow({ cause: Redacted.make("not JSON") }),
      ): Ledger["Service"] => ({
        ...source,
        read: (...args) =>
          Stream.mapEffect(source.read(...args), (row) =>
            row.stream !== "os/code" || row.id !== id
              ? Effect.succeed(row)
              : edit
                ? Effect.succeed({ ...row, body: edit(row.body as Body) })
                : Effect.fail(fault),
          ),
      });
      const down = new StorageFailed({ cause: Redacted.make("disk") });
      const out = f.open([f.guest], met(ledger, own.id, undefined, down), false, gone);
      expect(yield* Effect.flip(Effect.scoped(out))).toMatchObject({ _tag: "StartupFailed" });
      const turn = Effect.andThen(
        TestClock.adjust(recheck),
        Effect.repeat(Effect.yieldNow, { times: 100 }),
      );
      const answersOf = (source: Ledger["Service"]) =>
        Effect.map(read(source, "os/steps"), (rows) =>
          rows.map((row) => ((row.body as Body)["result"] as Body)["_tag"]),
        );
      const until = Effect.fnUntraced(function* (source: Ledger["Service"], answers: number) {
        for (let left = 50; left > 0 && (yield* answersOf(source)).length < answers; left--)
          yield* turn;
      });
      /** All that is saved about the line. */
      const line = Effect.forEach([mail.stream, "os/sends", "os/steps"], (stream) =>
        read(ledger, stream),
      );
      const before = yield* line;
      let opens = 0;
      const damage = [...Object.entries(unread), ["a row its Ledger cannot read"] as const];
      // The row of the version itself, then one of another program.
      for (const { id } of [own, loads.find((row) => row !== own)!])
        for (const [kind, edit] of damage)
          for (const _ of [1, 2]) {
            yield* Effect.scoped(
              Effect.gen(function* () {
                const p = yield* f.open([f.guest], met(ledger, id, edit), false, gone);
                const lines = ["summon board as good", "summon board as more"];
                const reports = statuses(yield* p.deploy(f.file("open" + opens++, lines)));
                for (const name of ["good", "more"])
                  expect(["started", "running"], kind).toContain(reports.get(nameOf(name))?.status);
                expect(p.rooms.installed.unreadable()).toEqual([]);
                // Told unless a row that reads still says that the version was here.
                const known = was === "once here" && id !== own.id && edit;
                expect(p.rooms.installed.unproven(), kind).toMatchObject(
                  known ? [] : [{ room: "public", what: "history" }],
                );
                yield* Effect.repeat(turn, { times: 5 });
              }),
            );
            expect(yield* line, kind).toEqual(before);
          }
      // Every row reads again, and the version is still not here.
      const settled = was === "never here" ? ["refused"] : [];
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open([f.guest], ledger, false, gone);
          expect(p.rooms.installed.unproven()).toEqual([]);
          yield* Effect.repeat(turn, { times: 5 });
          yield* until(ledger, settled.length);
        }),
      );
      expect(yield* answersOf(ledger)).toEqual(settled);
      // The version is back while a row still does not read. Nothing needs these rows now, so they are not read.
      const looked: string[] = [];
      const last = was === "never here" ? spare : ledger;
      const damaged = met(last, own.id);
      const back: Ledger["Service"] = {
        ...damaged,
        read: (stream, ...rest) =>
          Stream.suspend(() => {
            looked.push(stream);
            return damaged.read(stream, ...rest);
          }),
      };
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open([f.guest], back);
          expect(p.rooms.installed.unproven()).toEqual([]);
          yield* until(last, 1);
        }),
      );
      expect(yield* answersOf(last)).toEqual(["started"]);
      expect(looked).not.toContain("os/code");
    }, Effect.scoped),
    each,
  );

// What `serve` says of such a room, sentence by sentence. Plants: hold the room and not the jobs under it; hold every room; tell it for each message; tell it of a room with a message that does not read.
it.effect.prop(
  "SJ6 property: a room that waits so takes no new message and its jobs wait, a job in another room and the start file's work, and with the kalfa of that message all of it goes on, though the row still does not read",
  draws,
  Effect.fnUntraced(function* (draw) {
    // The project's owner may use the room of the start file's job too.
    const f = yield* lab(draw, { names: ["board", "ci"], limited: true });
    yield* f.add("public", "other", "other");
    const base = yield* f.cut(f.members);
    const lines = ["summon board as good"];
    const other = "/public/other";
    const jobs = yield* Effect.scoped(
      Effect.gen(function* () {
        const p = yield* f.open([f.host], base);
        yield* p.deploy(f.file("one", lines));
        const here = yield* p.job("board", "here");
        const there = yield* p.job("board", "there", other);
        yield* p.job("ci", "late");
        return { here, there };
      }),
    );
    const all = yield* f.history(base);
    const mail = all.filter((row) => row.stream.startsWith("inbox/rooms/")).at(-1)!;
    const accepted = all.find((row) => row.stream === "os/sends" && row.position > mail.position)!;
    // The version was never here for a kalfa that reads these rows, so the room waits for this reason alone.
    const cut = f.cut(base, accepted.position, undefined, (row: Entry) =>
      row.stream === "os/code" && (row.body as Body)["registration"] === "/packs/sample/ci"
        ? null
        : row.body,
    );
    const [ledger, twice] = [yield* cut, yield* cut];
    const answers = Effect.map(read(ledger, "os/steps"), (rows) => rows.length);
    const turn = Effect.andThen(
      TestClock.adjust(recheck),
      Effect.repeat(Effect.yieldNow, { times: 100 }),
    );
    const works = (n: number, id: string) => () =>
      f.seen.work.some((done) => done.n === n && done.process === id);
    const until = Effect.fnUntraced(function* (done: () => boolean) {
      for (let left = 50; left > 0 && !done(); left--) yield* turn;
      expect(done()).toBe(true);
    });
    const count = yield* answers;
    const kept = yield* read(ledger, mail.stream);
    // Without the program, and with another version of it.
    const builds = [
      (yield* f.another(["board"], [])).installation,
      (yield* f.another(["board", "ci"], ["ci"])).installation,
    ];
    // Two such messages are one reason. With a message that does not read, the old version would not free the room, so only that is told.
    const { body, metadata, type } = mail;
    const { send, ...rest } = body as { readonly send: Body };
    const again = { ...rest, send: { ...send, local: "again" } };
    yield* twice.append(mail.stream, EntryId.make("again"), { type, body: again, metadata });
    const broken: Ledger["Service"] = {
      ...twice,
      read: (...args) =>
        Stream.map(twice.read(...args), (row) => ({
          ...row,
          body: row.id === "again" ? { ...again, message: { _tag: "none" } } : row.body,
        })),
    };
    for (const [log, what] of [
      [twice, "history"],
      [broken, "message"],
    ] as const)
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { installed } = (yield* f.open([f.host], log, false, builds[0])).rooms;
          expect([...installed.unreadable(), ...installed.unproven()]).toMatchObject([
            { room: "public", what },
          ]);
        }),
      );
    for (const [n, build] of [...builds, undefined].entries())
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open([f.host], ledger, false, build);
          const good = statuses(yield* p.deploy(f.file("open" + n, lines))).get(nameOf("good"));
          expect(good).toMatchObject({ status: "running" });
          expect(p.rooms.installed.unproven()).toMatchObject(
            build ? [{ room: "public", what: "history" }] : [],
          );
          expect((yield* p.work(good!.actual!, 10 + n))._tag).toBe("accepted");
          expect((yield* p.work(jobs.there, 20 + n))._tag).toBe("accepted");
          yield* until(works(10 + n, good!.actual!.id));
          yield* until(works(20 + n, jobs.there.id));
          yield* p.job("board", "there" + n, other);
          const [message, line] = [
            yield* p.work(jobs.here, 30 + n),
            yield* p.line("board as new" + n, "new" + n),
          ];
          expect([message._tag, line._tag]).toEqual(
            build ? ["pending", "pending"] : ["accepted", "accepted"],
          );
          if (build) {
            yield* Effect.repeat(turn, { times: 5 });
            expect(works(30 + n, jobs.here.id)()).toBe(false);
            expect(yield* read(ledger, mail.stream)).toEqual(kept);
            expect(yield* answers).toBe(count + n + 1);
            return;
          }
          yield* until(works(30 + n, jobs.here.id));
          // The message that waited, the new one, and one in the other room at each open.
          for (let left = 50; left > 0 && (yield* answers) < count + n + 3; left--) yield* turn;
          const results = (yield* read(ledger, "os/steps")).map(
            (row) => (row.body as Body)["result"],
          );
          expect(results).toHaveLength(count + n + 3);
          for (const result of results) expect(result).toMatchObject({ _tag: "started" });
        }),
      );
  }, Effect.scoped),
  each,
);

// Plant: answer a line as soon as one version it names is here.
it.effect.prop(
  "SJ4 property: a script's line that its room had not answered waits while a program it runs has another version, and starts in the build it was accepted for",
  draws,
  Effect.fnUntraced(function* (draw) {
    const f = yield* lab(draw, { names: ["ci", "board"], script: "check" });
    const by = yield* f.another(["ci", "board"], ["ci"]);
    yield* Effect.scoped(Effect.flatMap(f.open(), (p) => p.job("check", "late")));
    const all = yield* f.history(f.ledger);
    const mail = all.filter((row) => row.stream.startsWith("inbox/rooms/")).at(-1)!;
    const accepted = all.find((row) => row.stream === "os/sends" && row.position > mail.position)!;
    const ledger = yield* f.cut(f.ledger, accepted.position);
    const answers = Effect.map(read(ledger, "os/steps"), (rows) =>
      rows.map((row) => ((row.body as Body)["result"] as Body)["_tag"]),
    );
    const turn = Effect.andThen(
      TestClock.adjust(recheck),
      Effect.repeat(Effect.yieldNow, { times: 100 }),
    );
    for (const _ of [1, 2]) {
      yield* Effect.scoped(
        Effect.andThen(
          f.open([f.guest], ledger, false, by.installation),
          Effect.repeat(turn, { times: 5 }),
        ),
      );
      expect(yield* answers).toEqual([]);
    }
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* f.open([f.guest], ledger);
        for (let left = 50; left > 0 && !(yield* answers).length; left--) yield* turn;
      }),
    );
    expect(yield* answers).toEqual(["started"]);
  }, Effect.scoped),
  each,
);

// Plant: wait when one of the versions that are gone was here once.
it.effect.prop(
  "SJ7 property: a script's line with two versions that are not here is refused when one of them never was, whichever it is, and the room goes on",
  draws,
  Effect.fnUntraced(function* (draw) {
    const f = yield* lab(draw, { names: ["ci", "board"], script: "check" });
    const by = yield* f.another(["ci", "board"], ["ci"], "\nci as more");
    yield* Effect.scoped(Effect.flatMap(f.open(), (p) => p.job("check", "late")));
    const all = yield* f.history(f.ledger);
    const mail = all.filter((row) => row.stream.startsWith("inbox/rooms/")).at(-1)!;
    const accepted = all.find((row) => row.stream === "os/sends" && row.position > mail.position)!;
    // Every history is made before the clock moves.
    const histories = yield* Effect.forEach(["ci", "check"], (never) =>
      f.cut(f.ledger, accepted.position, undefined, (row: Entry) =>
        row.stream === "os/code" && (row.body as Body)["registration"] === "/packs/sample/" + never
          ? { ...(row.body as Body), registration: "/packs/sample/none" }
          : row.body,
      ),
    );
    const turn = Effect.andThen(
      TestClock.adjust(recheck),
      Effect.repeat(Effect.yieldNow, { times: 100 }),
    );
    for (const ledger of histories) {
      const answers = Effect.map(read(ledger, "os/steps"), (rows) =>
        rows.map((row) => ((row.body as Body)["result"] as Body)["_tag"]),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open([f.guest], ledger, false, by.installation);
          for (let left = 50; left > 0 && !(yield* answers).length; left--) yield* turn;
          expect(yield* answers).toEqual(["refused"]);
          yield* p.job("board", "after");
        }),
      );
      expect(yield* answers).toEqual(["refused", "started"]);
    }
  }, Effect.scoped),
  each,
);
