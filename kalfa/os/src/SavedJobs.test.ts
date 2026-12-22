// The laws of ticket 4298 for saved jobs: a record that only one job needs holds that job, and the project opens.
import { expect, it } from "@effect/vitest";
import type { Entry, Ledger } from "@kalfa/ledger";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Schema } from "effect";
import { TestClock } from "effect/testing";

import { version } from "./Pack.test-support.ts";
import { lab, nameOf, statuses } from "./ProjectStart.test-support.ts";
import { read } from "./Send.test-support.ts";
import { draws } from "./Tree.test-support.ts";

/** Every run goes through every fault, so a few are enough. */
const each = { arbitrary: { runs: runsFor({ fast: 3, full: 12 }) } };
type Body = Readonly<Record<string, Schema.Json>>;

/** Whether this row is about the one step of this script. */
const isStep = ({ stream }: Entry, script: { readonly id: string }) =>
  stream.startsWith("processes/") && stream.includes(script.id);
/** One change to one row, which only the named job reads. */
const faults: Readonly<
  Record<string, { of: "native" | "script" | "step"; edit: (body: Body) => Body }>
> = {
  "a script without its launch": { of: "script", edit: ({ args: _, ...body }) => body },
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
it.effect.prop(
  "SJ1 property: a job whose own record cannot be read is held with its children and nothing more is saved for them, while the project opens and every other job works",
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
    for (const [fault, { of, edit }] of Object.entries(faults)) {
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
            expect(p.rooms.installed.unreadable()).toMatchObject([{ id }]);
            const count = f.seen.work.length;
            yield* p.work(jobs.well, n);
            yield* Effect.repeat(Effect.yieldNow, { until: () => f.seen.work.length > count });
            expect(f.seen.work.at(-1)).toMatchObject({ process: jobs.well.id, n });
            yield* p.job("board", "more" + n);
          }),
        );
        expect(yield* about(ledger), fault).toEqual(before);
        const refused = (yield* read(ledger, "os/code")).filter((r) => r.type === "code.refused");
        expect(refused).toHaveLength(n);
        expect(refused.at(-1)!.body).toMatchObject({ id, reason: "unreadable record" });
      }
    }
  }, Effect.scoped),
  each,
);

const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);
const mails = ["never here", "once here", "does not read"] as const;
// Plants: wait for a version that was never here; answer a line whose version may come back; let mail that does not read stop the open.
it.effect.prop(
  "SJ2 property: a line its room had not answered is refused when its version was never here, waits when it was, and one that does not read holds its room alone",
  draws,
  Effect.fnUntraced(function* (draw) {
    const f = yield* lab(draw, { names: ["board", "ci"] });
    const gone = yield* f.another(["board"], []);
    const lines = ["summon board as good"];
    yield* Effect.scoped(
      Effect.gen(function* () {
        const p = yield* f.open();
        yield* p.deploy(f.file("one", lines));
        yield* p.job("board", "early");
        yield* p.job("ci", "late");
      }),
    );
    const all = yield* f.history(f.ledger);
    const late = all.filter((row) => row.stream.startsWith("inbox/rooms/")).at(-1)!;
    const accepted = all.find((row) => row.stream === "os/sends" && row.position > late.position)!;
    // The build that lacks the program is the only one this history knows, or its mail is no line at all.
    const changes = {
      "never here": { stream: "os/code", from: "/packs/sample/ci", to: "/packs/sample/none" },
      "once here": undefined,
      "does not read": { stream: late.stream, from: '"_tag":"start"', to: '"_tag":"none"' },
    };
    // Every history is made before the clock moves.
    const histories = yield* Effect.forEach(mails, (mail) => {
      const change = changes[mail];
      const bodyOf = (row: Entry): Schema.Json =>
        row.stream === change?.stream &&
        (row.stream === "os/code" || row.position === late.position)
          ? (JSON.parse(JSON.stringify(row.body).replaceAll(change.from, change.to)) as Schema.Json)
          : row.body;
      return Effect.map(
        f.cut(f.ledger, accepted.position, undefined, bodyOf, mail === "does not read"),
        (ledger) => ({ mail, ledger }),
      );
    });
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
      for (const n of [1, 2]) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const p = yield* f.open([f.guest], ledger, false, gone.installation);
            const reports = statuses(yield* p.deploy(f.file("open" + n, lines)));
            expect(reports.get(nameOf("good"))).toMatchObject({ status: "running" });
            yield* Effect.repeat(turn, { times: 5 });
            const room = (late.body as { readonly to: { readonly id: string } }).to.id;
            expect(p.rooms.installed.unreadable()).toMatchObject(
              mail === "does not read" ? [{ id: room }] : [],
            );
            if (mail !== "never here") return;
            yield* p.job("board", "more" + n);
          }),
        );
        expect(yield* answers(ledger), mail).toEqual(
          mail === "never here"
            ? ["started", "refused", ...Array.from({ length: n }, () => "started")]
            : ["started"],
        );
      }
      if (mail !== "once here") continue;
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* f.open([f.guest], ledger);
          for (let left = 50; left > 0 && (yield* answers(ledger)).length < 2; left--) yield* turn;
        }),
      );
      expect(yield* answers(ledger)).toEqual(["started", "started"]);
    }
  }, Effect.scoped),
  each,
);
