// V1 to V5, the types of a view: what `press`, `keys`, `hint` and `refused` take, what `define` takes and gives, and how `admissions` fits a
// Ledger. They are checked by the compiler (`tsc`, and the root `typecheck`), and the file also runs under vitest by path: each line that must
// not compile sits in a thunk no one calls, with its `@ts-expect-error` above it, so a refusal that stops being a compile error fails `tsc` as an
// unused directive. Every refusal is one line, so the directive sits on the line the compiler blames. The programs are made up.
import { expectTypeOf, it } from "@effect/vitest";
import { defaults, type Ledger, type RemoteLedger } from "@kalfa/ledger";
import type { Admissions } from "@kalfa/ledger/cloudflare";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { DateTime, Effect, Layer, type Option, Result, Schema } from "effect";

import { Process, Program } from "./index.ts";
import * as ProgramView from "./view.ts";
import {
  Board,
  board,
  Open,
  quiet,
  Refresh,
  Snooze,
  supervisedBoard,
  shown,
  Toggle,
  watch,
} from "./ViewPrograms.test-support.ts";

type Timeout = typeof Process.Timeout.Type;

type Down = typeof Process.Down.Type;

/** An input of the program's own, tagged like a monitor's down, with other fields. */
const OwnDown = Schema.TaggedStruct("down", { floor: Schema.Int });

const own = Program.make("own").pipe(
  Program.inputs(Schema.Union([Refresh, OwnDown]), () => Effect.void),
  Program.outputs(Board, shown),
);

/** A program that reads but shows nothing. */
const mute = Program.make("mute").pipe(Program.inputs(Refresh, () => Effect.void));

const render = () => null;

/** What a view of `watch` hands `render`. */
declare const watchProps: ProgramView.Props<typeof watch>;

// V1. Plant: type `Props.press` as `(input: InputOf<P> | { _tag: string }) => void`, and the other-program line compiles: an unused directive.
const pressTypes = () =>
  ProgramView.define(board, {
    render: ({ press }) => {
      press({ _tag: "refresh" });
      press({ _tag: "open", issue: 1 });
      press({ _tag: "snooze", until: DateTime.makeUnsafe(0) });
      press({ _tag: "filter" });
      press(new Toggle({}));
      // @ts-expect-error a tag no input of the program has
      press({ _tag: "deleteAll" });
      // @ts-expect-error a plain object
      press({ issue: 1 });
      // @ts-expect-error a fitting tag with a field missing
      press({ _tag: "open" });

      return null;
    },
  });

// V2. Plant: type `keys` as `Partial<Record<InputOf<P>["_tag"], ReadonlyArray<string>>>`, and the `open` and `filter` lines compile.
const keyTypes = () => {
  const view = ProgramView.define(board, {
    render,
    keys: { refresh: ["r"], clear: ["c", "x"], toggle: ["t"] },
  });
  // @ts-expect-error `open` carries a field
  const open = () => ProgramView.define(board, { render, keys: { open: ["o"] } });
  // @ts-expect-error `filter` carries an optional field
  const filter = () => ProgramView.define(board, { render, keys: { filter: ["f"] } });
  // @ts-expect-error no input of the program
  const none = () => ProgramView.define(board, { render, keys: { deleteAll: ["d"] } });

  expectTypeOf<ProgramView.Keyed<typeof board>>().toEqualTypeOf<"refresh" | "clear" | "toggle">();
  expectTypeOf<Parameters<ProgramView.Props<typeof board>["hint"]>[0]>().toEqualTypeOf<
    "refresh" | "clear" | "toggle"
  >();

  return [view, open, filter, none];
};

// V3. Plant: drop the `Exclude` in `Pressable`, and the watch lines are red; exclude by `_tag` instead of by type, and the own-`down` line is red.
const timerTypes = () => {
  type Watched = typeof Refresh.Type | typeof Open.Type | typeof Snooze.Type;

  expectTypeOf<ProgramView.Pressable<typeof watch>>().toEqualTypeOf<Watched>();
  expectTypeOf<Parameters<ProgramView.Props<typeof watch>["press"]>[0]>().toEqualTypeOf<Watched>();
  expectTypeOf<ProgramView.Props<typeof watch>["waiting"]>().toEqualTypeOf<
    ReadonlyArray<Watched>
  >();
  expectTypeOf<
    Parameters<NonNullable<ProgramView.ViewOptions<typeof watch, null>["refused"]>>[0]
  >().toEqualTypeOf<Watched>();
  expectTypeOf<ProgramView.Keyed<typeof watch>>().toEqualTypeOf<"refresh">();
  expectTypeOf<ProgramView.InputOf<typeof watch>>().toEqualTypeOf<Watched | Timeout | Down>();
  expectTypeOf<ProgramView.Pressable<typeof own>>().toEqualTypeOf<
    typeof Refresh.Type | typeof OwnDown.Type
  >();

  const view = ProgramView.define(watch, { render });
  const at = DateTime.makeUnsafe(0);
  const ref = Process.Ref.make("r-1");
  const process = Process.Name.make("a");
  const reason = { _tag: "noproc" } as const;
  // @ts-expect-error a page never presses a timeout
  const timeout = () => watchProps.press({ _tag: "timeout", ref, at });
  // @ts-expect-error a page never presses a down
  const down = () => watchProps.press({ _tag: "down", ref, process, reason });
  // @ts-expect-error no key names a timeout
  const keyed = () => ProgramView.define(watch, { render, keys: { timeout: ["t"] } });

  return [view, timeout, down, keyed];
};

// V4. Plant: let `define` take `P` unchecked, and the mute line compiles; type `data` as `unknown`, and the data lines are red.
const defineTypes = () => {
  const view = ProgramView.define(board, { render: ({ data }) => data.columns.length });
  const supervised = ProgramView.define(supervisedBoard, { render });
  const shown = ProgramView.define(quiet, { render });
  // @ts-expect-error a program that shows nothing has no view
  const silent = () => ProgramView.define(mute, { render });

  expectTypeOf<ProgramView.Props<typeof board>["data"]>().toEqualTypeOf<Board>();
  expectTypeOf(view.data).toEqualTypeOf<Schema.Codec<Board, Schema.Json>>();
  expectTypeOf(view).toEqualTypeOf<ProgramView.View<typeof board, number>>();
  expectTypeOf(supervised).toEqualTypeOf<ProgramView.View<typeof supervisedBoard, null>>();
  expectTypeOf<ProgramView.Props<typeof supervisedBoard>["data"]>().toEqualTypeOf<Board>();
  expectTypeOf<ProgramView.Pressable<typeof quiet>>().toEqualTypeOf<never>();
  expectTypeOf<ProgramView.ViewOptions<typeof board, null>["refused"]>().toEqualTypeOf<
    ((press: ProgramView.Pressable<typeof board>, error: string) => string) | undefined
  >();
  expectTypeOf<ProgramView.Refusal<typeof Refresh.Type>["error"]>().toEqualTypeOf<string>();
  expectTypeOf(ProgramView.props(view, ProgramView.page(), () => undefined)).toEqualTypeOf<
    Option.Option<ProgramView.Props<typeof board>>
  >();

  return [shown, silent];
};

// V5. Plant: type `layer` as `Layer.Layer<never>`, and the memory line is red: the ledger still needs the admission.
const admissionTypes = () => {
  const admitted = ProgramView.admissions([board, watch, supervisedBoard]);
  const ledger = MemoryLedger.layer(defaults, admitted.list).pipe(Layer.provide(admitted.layer));
  const onObject: Admissions<readonly [typeof ProgramView.InboxAdmission]> = admitted;
  const strict = ProgramView.admissions([watch], { writer: () => Result.void });
  expectTypeOf(strict.list).toEqualTypeOf<
    readonly [
      typeof ProgramView.WriterAdmission,
      typeof ProgramView.LiveNameAdmission,
      typeof ProgramView.InboxAdmission,
    ]
  >();
  expectTypeOf(strict.layer).toEqualTypeOf<
    Layer.Layer<
      ProgramView.WriterAdmission | ProgramView.LiveNameAdmission | ProgramView.InboxAdmission
    >
  >();
  // @ts-expect-error an admission cannot wait for a Promise
  ProgramView.admissions([watch], { writer: async () => Result.void });

  expectTypeOf(ledger).toEqualTypeOf<Layer.Layer<Ledger | RemoteLedger>>();
  expectTypeOf(admitted.layer).toEqualTypeOf<Layer.Layer<ProgramView.InboxAdmission>>();

  return onObject;
};

it("V1 to V5 type: `press` takes only the program's own pressable inputs; `keys` and `hint` name only inputs with no fields; no `press`, key, waiting press or refusal is a timeout or a down, while an own input tagged `down` stays; `define` refuses a program that shows nothing, takes a supervised one, and gives `data` the outputs type; `admissions` fits the memory ledger and the Ledger object's `admissions`", () => {
  expectTypeOf(pressTypes).toBeFunction();
  expectTypeOf(keyTypes).toBeFunction();
  expectTypeOf(timerTypes).toBeFunction();
  expectTypeOf(defineTypes).toBeFunction();
  expectTypeOf(admissionTypes).toBeFunction();
});
