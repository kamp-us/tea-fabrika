// The laws of ticket 4298 for saved jobs: a record that only one job needs holds that job, and the project opens.
import { expect, it } from "@effect/vitest";
import type { Entry, Ledger } from "@kalfa/ledger";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Record, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { version } from "./Pack.test-support.ts";
import { lab, nameOf, statuses } from "./ProjectStart.test-support.ts";
import { read } from "./Send.test-support.ts";
import { draws } from "./Tree.test-support.ts";
import { installation } from "./Versions.ts";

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
const mails = ["never here", "once here", "message", "room"] as const;
// Plants: wait for a version that was never here; answer a line whose version may come back; let mail that does not read stop the open; let the room's jobs run without it; name a message as the room's own record.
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
    /** The same history, as a kalfa meets it that cannot read this one row. */
    const seenBy = (mail: (typeof mails)[number], row: Entry): Schema.Json =>
      mail === "message" && row.stream === late.stream && row.id === late.id
        ? text(row.body, '"_tag":"start"', '"_tag":"none"')
        : mail === "room" && row.type === "starting" && (row.body as Body)["id"] === room
          ? { ...(row.body as Body), args: 1 }
          : row.body;
    const answers = (source: Ledger["Service"]) =>
      Effect.map(read(source, "os/steps"), (rows) =>
        rows.map((row) => ((row.body as Body)["result"] as Body)["_tag"]),
      );
    // Mail is looked at again on this clock.
    const turn = Effect.andThen(
      TestClock.adjust(recheck),
      Effect.repeat(Effect.yieldNow, { times: 100 }),
    );
    for (const { mail, ledger } of histories) {
      const held = mail === "message" || mail === "room";
      const met: Ledger["Service"] = {
        ...ledger,
        read: (...args) =>
          Stream.map(ledger.read(...args), (row) => ({ ...row, body: seenBy(mail, row) })),
      };
      for (const n of [1, 2]) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const p = yield* f.open([f.guest], met, false, held ? undefined : gone.installation);
            const reports = statuses(yield* p.deploy(f.file("open" + n, lines)));
            expect(reports.get(nameOf("good"))).toMatchObject({ status: "running" });
            expect(p.rooms.installed.unreadable()).toMatchObject(
              held ? [{ id: room, room: "public", what: mail }] : [],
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
// Plants: skip the row; hold the room alone; read these rows when no line needs them.
it.effect.prop(
  "SJ5 property: while a line waits for a version that is not here, a bad row in the history of what was here refuses the open and answers nothing, and with no such line the project opens",
  draws,
  Effect.fnUntraced(function* (draw) {
    const f = yield* lab(draw, { names: ["board", "ci"] });
    const gone = (yield* f.another(["board"], [])).installation;
    const lines = ["summon board as good"];
    yield* Effect.scoped(
      Effect.gen(function* () {
        const p = yield* f.open();
        yield* p.deploy(f.file("one", lines));
        yield* p.job("ci", "late");
      }),
    );
    const all = yield* f.history(f.ledger);
    const mail = all.filter((row) => row.stream.startsWith("inbox/rooms/")).at(-1)!;
    const accepted = all.find((row) => row.stream === "os/sends" && row.position > mail.position)!;
    const ledger = yield* f.cut(f.ledger, accepted.position);
    const loads = (yield* read(ledger, "os/code")).filter((row) => row.type === "code.loaded");
    const own = loads.find((row) => (row.body as Body)["registration"] === "/packs/sample/ci")!;
    /** The row of the version that is missing, and one of another program. */
    const damage = [own, loads.find((row) => row !== own)!].flatMap(({ id }) =>
      Object.entries(unread).map(([kind, edit]) => {
        const met: Ledger["Service"] = {
          ...ledger,
          read: (...args) =>
            Stream.map(ledger.read(...args), (row) =>
              row.stream === "os/code" && row.id === id
                ? { ...row, body: edit(row.body as Body) }
                : row,
            ),
        };
        return { kind, met };
      }),
    );
    /** Every row but the list of what is installed, which each open writes before it reads the jobs. */
    const saved = Effect.map(f.history(ledger), (rows: Entry[]) =>
      rows.filter((row) => row.type !== "code.loaded"),
    );
    const answers = Effect.map(read(ledger, "os/steps"), (rows) =>
      rows.map((row) => ((row.body as Body)["result"] as Body)["_tag"]),
    );
    const before = yield* saved;
    for (const { kind, met } of damage) {
      const open = Effect.andThen(
        f.open([f.guest], met, false, gone),
        Effect.repeat(Effect.yieldNow, { times: 100 }),
      );
      const opened = yield* Effect.exit(Effect.scoped(open));
      expect(yield* answers, kind).toEqual([]);
      expect(yield* saved, kind).toEqual(before);
      expect(yield* Effect.flip(opened), kind).toMatchObject({
        _tag: "StartupFailed",
        reason: "history",
      });
    }
    const { inspect } = installation(gone.programs, gone.versions);
    expect(yield* Effect.flip(inspect(damage[0]!.met))).toMatchObject({ reason: "history" });
    // The version is back, so the line starts. After that its job names the version itself, here or not.
    for (const build of [undefined, gone])
      for (const [n, { kind, met }] of damage.entries()) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const p = yield* f.open([f.guest], met, false, build);
            const reports = statuses(yield* p.deploy(f.file((build ? "gone" : "back") + n, lines)));
            expect(reports.get(nameOf("good")), kind).toMatchObject({ status: "running" });
            expect(p.rooms.installed.unreadable()).toEqual([]);
            yield* Effect.repeat(Effect.andThen(Effect.yieldNow, answers), {
              until: (found) => found.length > 0,
            });
            expect(yield* answers, kind).toEqual(["started"]);
          }),
        );
      }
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
