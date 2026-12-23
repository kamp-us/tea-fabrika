// DRAFT from the plan step of ticket 3848, not product code. It shows that the plan holds. The build step rewrites it.
import { fileURLToPath } from "node:url";

import { source } from "@kalfa/fabrika";
import * as ci from "@kalfa/fabrika/ci";
import * as deliver from "@kalfa/fabrika/deliver";
import * as review from "@kalfa/fabrika/review";
import * as assign_ticket from "@kalfa/fabrika/tickets/assign_ticket";
import * as read_ticket from "@kalfa/fabrika/tickets/read_ticket";
import * as check_plan from "@kalfa/fabrika/work/check_plan";
import * as plan_work from "@kalfa/fabrika/work/plan_work";
import * as read_change_request from "@kalfa/fabrika/work/read_change_request";
import * as reserve from "@kalfa/fabrika/work/reserve";
import { assemble } from "@kalfa/os/build";
import { prepareStartup } from "@kalfa/os/startup";
import { ProgramVersion } from "@kalfa/os/version";
import { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import * as config from "@kampus/etc/config";
import { Context, Effect, FileSystem, Schema } from "effect";

import type { Target } from "./CI.test-support.ts";
import { type Life, stage } from "./ScriptStage.test-support.ts";

// The interface that ticket 3833 fixed.
const build_change = Program.make("build_change", {
  args: {
    ticket: Program.PositiveInt,
    by: Program.ActorName,
    reviewMaxAge: review.declaration.args.reviewMaxAge,
  },
  inputs: {
    write: Schema.Struct({
      brief: plan_work.declaration.events.ready.fields.brief,
      plan: plan_work.declaration.events.ready.fields.plan,
    }).annotate({ actions: [] }),
    fix: Schema.Struct({ notes: Schema.String }).annotate({ actions: [] }),
  },
  events: {
    pushed: Schema.Struct({ commit: Program.CommitId }),
    stuck: Schema.Struct({ why: Schema.String }),
  },
  outputs: {},
  startup: { actions: [] },
  needs: [],
});
const real: Record<string, readonly [string, Program.Declaration, readonly number[]]> = {
  lookup: ["tickets/read_ticket", read_ticket.declaration, [0, 0, 0]],
  slot: ["work/reserve", reserve.declaration, [0, 0, 1]],
  owner: ["tickets/assign_ticket", assign_ticket.declaration, [0, 1]],
  change: ["work/read_change_request", read_change_request.declaration, [0, 2]],
  planner: ["work/plan_work", plan_work.declaration, [0, 3, 0]],
  check: ["work/check_plan", check_plan.declaration, []],
  builder: ["work/build_change", build_change, [1]],
  ci: ["ci", ci.declaration, [2, 0]],
  review: ["review", review.declaration, [2, 1]],
  deliver: ["deliver", deliver.declaration, [2, 2]],
};
const standIn = (
  path: string,
  from: Program.Declaration,
  calls: Map<string, readonly [string, unknown]>,
) => {
  const { args, inputs, events } = from;
  if (!args || !inputs || !events) console.error("MISSING", path, Object.keys(from));
  const asks = Object.entries(inputs).filter(([name]) => !name.startsWith("@"));
  const says = Object.entries(events).map(([name, data]) => ({
    name,
    input: "say_" + name,
    data: (data as any).annotate({ actions: [] }),
  }));
  const name = path.slice(path.lastIndexOf("/") + 1);
  const declaration: Program.Declaration = Program.make(name, {
    args,
    inputs: {
      ...Object.fromEntries(asks),
      ...Object.fromEntries(says.map(({ input, data }) => [input, data])),
    },
    events,
    outputs: {},
    startup: { actions: [] },
    needs: [],
  } as any);
  const implementation = Program.implement(declaration, {
    inputs: {
      ...Object.fromEntries(
        asks.map(([input]) => [
          input,
          (body: unknown) =>
            Effect.map(Program.Step, ({ id }) => void calls.set(id, [`${name}.${input}`, body])),
        ]),
      ),
      ...Object.fromEntries(
        says.map(({ name, input }) => [
          input,
          (data: unknown) => Program.emit(declaration, name, data),
        ]),
      ),
    },
    outputs: () => Effect.succeed({}),
  } as any);
  return { declaration, implementation };
};
const scripts = [
  "land.fab",
  "work/prepare_change.fab",
  "work/pickup.fab",
  "work/plan.fab",
  "work/finish_change.fab",
];
const age = ProgramVersion.make("c".repeat(64));
export const desk = Effect.fnUntraced(function* (
  file: string,
  withConfig = true,
  text?: string,
  top = "land",
  extra: Record<string, string> = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const calls = new Map<string, readonly [string, unknown]>();
  const pack0 = [
    ...Object.values(real).map(([path, declaration], n) => {
      const version = ProgramVersion.make((n + 1).toString(16).repeat(64));
      return {
        path: path + ".fab.ts",
        version,
        load: Effect.succeed({ ...standIn(path, declaration, calls), version }),
      };
    }),
    ...(yield* Effect.forEach(scripts, (path) =>
      Effect.map(
        path === "land.fab" && text
          ? Effect.succeed(new TextEncoder().encode(text))
          : fs.readFile(fileURLToPath(new URL(path, source))),
        (bytes) => ({ path, bytes }),
      ),
    )),
  ];
  for (const [path, words] of Object.entries(extra))
    (pack0 as any[]).push({ path, bytes: new TextEncoder().encode(words) });
  const pack = yield* assemble("fabrika", pack0 as any);
  const own = [
    { _tag: "added", parent: "etc", entry: { kind: "program", name: "config", id: age } },
  ] as const;
  const installation = yield* prepareStartup({
    packs: [],
    changes: own as any,
    restart: ProcessLedger.restartAfter([0]),
    direct: [
      {
        room: "etc",
        path: "/etc/config",
        version: age,
        load: Effect.succeed({ ...config, version: age }),
      },
    ],
  });
  const { open } = yield* stage(
    file,
    pack,
    ["/packs/fabrika/" + top],
    () => Effect.succeed({ programs: new Map(), services: () => Effect.succeed(Context.empty()) }),
    { room: "/packs/fabrika", line: "ci" },
    withConfig
      ? {
          installation,
          actors: new Map([
            [
              "config",
              {
                declaration: config.declaration,
                version: age,
                room: "etc",
                registration: "/etc/config",
              },
            ],
          ]) as any,
          source: "from . use config\nsummon config as config",
          answers: [
            {
              program: "/etc/config",
              operation: "reviewMaxAge",
              version: age,
              answer: { _tag: "Millis", value: 300000 },
              source: "project file",
            },
          ] as any,
        }
      : undefined,
  );
  let sent = 0;
  const prefix = top === "check_after_land" ? [0] : [];
  const paths: Record<string, number[]> =
    top === "try_once"
      ? { lookup: [0, 0, 0], slot: [0, 0, 1], check: [0, 1], builder: [0, 2], ci: [1] }
      : { after: [1] };
  return {
    open,
    calls: () =>
      [...calls.values()].map(
        ([name, body]: readonly [string, any]) =>
          name +
          (body.commit
            ? " " + (body.commit[0] === "a" ? "m1" : "c" + body.commit[0])
            : body.notes !== undefined
              ? " " + body.notes
              : ""),
      ),
    start: (life: Life, id = "start", as = "t7") =>
      life.start(
        "/packs/fabrika/" + top,
        `${top} --ticket 7 ${top === "try_once" ? "" : "--planner @scribe "}--builder @scribe${top === "try_once" ? "" : " --reviewer @scribe"} as ${as}`,
        id,
      ),
    ask: (life: Life, job: typeof Target.Type, input: string, data: Schema.Json) =>
      life.send(job, "sent-" + ++sent, { _tag: input, data }),
    say: Effect.fnUntraced(function* (
      life: Life,
      job: typeof Target.Type,
      step: string,
      event: string,
      data: Schema.Json,
    ) {
      let at = job;
      for (const slot of paths[step] ?? [...prefix, ...real[step]![2]])
        at = yield* life.stepOf(at, slot);
      yield* life.send(at, "sent-" + ++sent, { _tag: "say_" + event, data });
    }),
  };
});
