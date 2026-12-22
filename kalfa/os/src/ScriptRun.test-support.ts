import { expect } from "@effect/vitest";
import { Ledger, RemoteLedger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Context, Effect, Layer, Option, Result, Schema } from "effect";
import { TestClock } from "effect/testing";

import { Script, Tree } from "./index.ts";
import { delivery, started } from "./node.test-support.ts";
import { build, native, root, script, version } from "./Pack.test-support.ts";
import { saves, stream } from "./ScriptOrder.test-support.ts";
import {
  declarationOf,
  type Draft,
  isDraft,
  type play,
  stepsOf,
  textOf,
} from "./ScriptRounds.test-support.ts";
import { lab, read } from "./Send.test-support.ts";
import { commands, ScriptHost } from "./Send.ts";

type Path = readonly number[];
const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);
const say = Schema.Struct({ event: Schema.String }).annotate({ actions: [] });

const decodeCounts = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ line: Schema.Int, remaining: Schema.Int })),
);
const decodeBranches = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ line: Schema.Int, reason: Schema.String })),
);
const named = Schema.Struct({ event: Schema.Struct({ _tag: Schema.String, name: Schema.String }) });
const decodeTrigger = Schema.decodeUnknownSync(named);
const decodeSaid = (saved: unknown) => {
  const { event } = decodeTrigger(saved);
  return [event.name, event._tag === "ending"] as const;
};
const scriptAt = (draft: Draft, path: Path): Draft =>
  path.length ? scriptAt(draft.slots[path[0]!] as Draft, path.slice(1)) : draft;

/** Every program a drawn script starts. A native says the event it is told to and keeps what it is sent. */
const packOf = Effect.fnUntraced(function* (draft: Draft, calls: string[]) {
  const steps = stepsOf(draft);
  return yield* build(
    steps.map((step, i) => {
      if (isDraft(step)) return script(step.name, textOf(step));
      const { events, inputs } = declarationOf(step);
      const declaration = Program.make(step.name, {
        args: {},
        inputs: { ...inputs, say },
        events,
        outputs: {},
        startup: { actions: [] },
        needs: [],
      });
      const implementation = Program.implement(declaration, {
        inputs: {
          go: () =>
            Effect.sync(() => {
              calls.push(step.name);
            }),
          say: ({ event }: typeof say.Type) => Program.emit(declaration, event, { commit: "c" }),
        },
      });
      return native(step.name, { declaration, implementation }, version(i + 1));
    }),
  );
});

/** Run a drawn job on the memory runner, one native word at a time. Answers with what each script saved on each word. */
export const runOf = Effect.fnUntraced(function* (
  draw: Parameters<typeof lab>[0],
  draft: Draft,
  said: ReturnType<typeof play>["said"],
) {
  const calls: string[] = [];
  const pack = yield* packOf(draft, calls);
  const view = yield* lab(draw);
  for (const change of pack.changes) yield* view.change(change);
  const plan = yield* Script.prepare(pack, root, draft.name).pipe(
    Effect.provideService(Tree, yield* view.browser()),
  );
  const f = yield* lab(draw, plan.programs);
  for (const change of pack.changes) yield* f.change(change);
  const { runner, ledger, computer, project, guest } = f;
  const p = commands(
    runner,
    { place: computer, project },
    [guest],
    plan.programs,
    f.root,
    Context.make(Ledger, ledger),
  );
  const registry = yield* ProcessLedger.recover({
    programs: plan.programs,
    place: computer,
    versions: plan.versions,
    sendFrom: p.sendFrom,
  }).pipe(
    Effect.provideService(ScriptHost, p.scripts),
    Effect.provideService(Tree, yield* f.browser()),
    Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
    Effect.provideService(RemoteLedger, runner),
  );
  const until = Effect.fnUntraced(function* <A, E, R>(look: Effect.Effect<Option.Option<A>, E, R>) {
    for (let turn = 0; turn < 100; turn++) {
      const found = yield* look;
      if (Option.isSome(found)) return found.value;
      yield* TestClock.adjust(recheck);
      yield* Effect.repeat(Effect.yieldNow, { times: 200 });
    }
    return yield* Effect.die("the run never settled");
  });
  const room = "public";
  const name = Process.Name.make("job");
  const spec = Result.getOrThrow(plan.spec(name, room, {}, []));
  const { id } = started(yield* registry.start(spec, { id: "job" }));
  const send = (
    to: { readonly name: typeof Process.Name.Type; readonly id: typeof Process.Id.Type },
    key: string,
    input: Schema.Json,
  ) => f.run(p.submit({ ...to, room, computer }, delivery(key), input));
  yield* send({ name, id }, "wake", { _tag: "@wake" });
  // The children start with their script. Find each one by its slot, then its own children.
  const homes = new Map([["", { name, id }]]);
  const find = (draft: Draft, path: Path): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      const parent = homes.get(path.join("/"))!;
      for (const [slot, step] of draft.slots.entries()) {
        const name = Script.childName(parent.id, slot);
        const id = yield* until(
          registry.whereis(name).pipe(Effect.map(Option.flatMapNullishOr((found) => found.id))),
        );
        homes.set([...path, slot].join("/"), { name, id });
        if (isDraft(step)) yield* find(step, [...path, slot]);
      }
    });
  yield* find(draft, []);
  // One saved choice for each event a script heard. Its public inputs save one too, without counts to spend.
  const choices = (path: Path) =>
    read(ledger, stream(homes.get(path.join("/"))!)).pipe(
      Effect.map((rows) =>
        saves(rows).filter(({ state }) => state.choice?.trigger._tag === "event"),
      ),
    );
  const heard = new Map<string, number>();
  const turns = [];
  let rounds = 0;
  for (const [i, word] of said.entries()) {
    const to = homes.get(word.path.join("/"))!;
    const input = { _tag: "say", data: { event: word.event } };
    expect(yield* send(to, "say" + i, input)).toMatchObject({ _tag: "accepted" });
    for (const { path } of word.turns) {
      const key = path.join("/");
      const at = heard.get(key) ?? 0;
      heard.set(key, at + 1);
      const { state, value } = yield* until(
        choices(path).pipe(Effect.map((all) => Option.fromNullishOr(all[at]))),
      );
      const { trigger, branches, sends } = state.choice!;
      const slot = scriptAt(draft, path).slots.findIndex(
        (_, slot) => homes.get([...path, slot].join("/"))!.id === trigger.source,
      );
      const counts = scriptAt(draft, path).lines.map(() => -1);
      for (const { line, remaining } of decodeCounts(state.counts)) counts[line] = remaining;
      const paid = decodeBranches(branches).filter(
        ({ line, reason }) =>
          reason === "remaining" && "send" in scriptAt(draft, path).lines[line]!.to,
      );
      rounds += paid.length;
      const { event } = decodeTrigger(trigger);
      turns.push({
        path,
        turn: {
          item: [slot, event.name],
          counts,
          rounds: paid.length,
          published: (value.events ?? []).map(decodeSaid),
          sends: sends.length,
        },
      });
    }
  }
  return { plan, calls, turns, rounds };
});
