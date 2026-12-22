import { Journal, Program, State } from "@kalfa/program";
import { Effect, Fiber, Option, Queue, Schema, Stream, type Terminal } from "effect";
import { SecureRandom } from "effect/crypto";

import { Range } from "../Syntax.ts";

const Focus = Schema.TaggedUnion({ line: {}, history: { offset: Schema.Natural } });
const size = { columns: Schema.Natural, rows: Schema.Natural };
const Edit = Schema.Struct({
  text: Schema.String,
  cursor: Schema.Natural,
  revision: Schema.Natural,
  focus: Focus,
  ...size,
});
export type Edit = typeof Edit.Type;
export const Change = Schema.TaggedUnion({
  insert: { text: Schema.String, pasted: Schema.optionalKey(Schema.Literal(true)) },
  left: { shift: Schema.optionalKey(Schema.Boolean) },
  right: { shift: Schema.optionalKey(Schema.Boolean) },
  replace: { revision: Schema.Natural, cursor: Schema.Natural, range: Range, text: Schema.String },
  backspace: {},
  clear: {},
  escape: {},
  tab: { back: Schema.Boolean },
  history: { rows: Schema.optionalKey(Schema.Natural) },
  up: {},
  down: {},
  eof: {},
  close: {},
  enter: {},
  resize: size,
  reuse: { revision: Schema.Natural, text: Schema.String },
  restore: {
    revision: Schema.Natural,
    text: Schema.String,
    cursor: Schema.optionalKey(Schema.Natural),
  },
});
export type Change = typeof Change.Type;
export const Action = Schema.TaggedUnion({
  paint: {},
  entered: { id: Program.DeliveryId, source: Schema.String },
  closed: {},
});
const Frame = Schema.Struct({ edit: Edit, action: Action });
type Frame = typeof Frame.Type;
const line = Focus.cases.line.make({});
const history = (offset: number) => Focus.cases.history.make({ offset });
const empty = { text: "", cursor: 0 };
export const initial: Edit = { ...empty, focus: line, columns: 0, rows: 0, revision: 0 };
const segmenter = new Intl.Segmenter();
export const graphemes = (text: string) => Array.from(segmenter.segment(text), (s) => s.segment);

function step(edit: Edit, change: Change, id: Program.DeliveryId): Frame {
  const { cursor, text, focus, revision } = edit;
  const paint = (patch: Partial<Edit> = {}): Frame => ({
    edit: { ...edit, ...patch },
    action: { _tag: "paint" },
  });
  const close = (): Frame => ({
    edit: { ...initial, columns: edit.columns, rows: edit.rows },
    action: { _tag: "closed" },
  });
  const pieces = graphemes(text);
  const alter = (n: number, insert: string) => {
    const prefix = pieces.slice(0, cursor - n).join("") + insert;
    return paint({
      text: prefix + pieces.slice(cursor).join(""),
      cursor: graphemes(prefix).length,
      revision: revision + 1,
    });
  };
  const looking = Focus.guards.history(focus);
  const offset = looking ? focus.offset : 0;
  return Change.match(change, {
    insert: ({ text }) => (looking ? paint() : alter(0, text)),
    left: () => paint({ cursor: looking ? cursor : Math.max(0, cursor - 1) }),
    replace: (newer) => {
      if (looking || newer.revision !== revision || newer.cursor !== cursor) return paint();
      const prefix = text.slice(0, newer.range.start) + newer.text;
      return paint({
        text: prefix + text.slice(newer.range.end),
        cursor: graphemes(prefix).length,
        revision: revision + 1,
      });
    },
    right: () => paint({ cursor: looking ? cursor : Math.min(pieces.length, cursor + 1) }),
    backspace: () => (!looking && cursor > 0 ? alter(1, "") : paint()),
    enter: () =>
      looking || !text
        ? paint()
        : ({
            edit: { ...edit, ...empty, revision: revision + 1 },
            action: { _tag: "entered", id, source: text },
          } satisfies Frame),
    history: ({ rows = edit.rows }) =>
      paint({ focus: history(looking ? offset + Math.max(1, rows - 1) : 0) }),
    up: () => (looking ? paint({ focus: history(offset + 1) }) : paint()),
    down: () => (looking ? paint({ focus: history(Math.max(0, offset - 1)) }) : paint()),
    tab: () => paint(),
    escape: () => paint({ focus: line }),
    clear: () => paint({ ...empty, revision: revision + 1 }),
    eof: () => (text ? paint() : close()),
    close,
    resize: ({ columns, rows }) => paint({ columns, rows }),
    reuse: (old) =>
      looking && old.revision === revision
        ? paint({
            focus: line,
            text: old.text,
            cursor: graphemes(old.text).length,
            revision: revision + 1,
          })
        : paint(),
    restore: (old) =>
      old.revision === revision
        ? paint({
            text: old.text,
            cursor: old.cursor ?? graphemes(old.text).length,
            revision: revision + 1,
          })
        : paint(),
  });
}

const frame = State.make("frame", {
  schema: Frame,
  defaultValue: (): Frame => ({ edit: initial, action: { _tag: "paint" } }),
});
const editor = Program.make("prompt").pipe(
  Program.inputs(Change, function* (input) {
    yield* frame.set(step((yield* frame).edit, input, (yield* Program.Step).id));
  }),
  Program.outputs(Frame, function* () {
    return yield* frame;
  }),
);

// One caller, the terminal writer. Only this fresh journal can ever see a key.
export const openEditor = Effect.gen(function* () {
  const input = yield* Queue.unbounded<Program.Delivery<Change>>();
  const output = yield* Queue.unbounded<Frame>();
  const worker = yield* Stream.fromQueue(input).pipe(
    editor(),
    Stream.runForEach((value) => Queue.offer(output, value)),
    Effect.provide(Journal.layerMemory),
    Effect.forkScoped,
  );
  return Effect.fnUntraced(function* (change: Change) {
    yield* Queue.offer(
      input,
      Program.deliver(change, { id: Program.DeliveryId.make(SecureRandom.uuidV4Unsafe()) }),
    );
    return yield* Effect.raceFirst(
      Queue.take(output),
      Fiber.join(worker).pipe(Effect.andThen(Effect.interrupt)),
    );
  });
});

// Node supplies paste boundaries as keys, even across reads.
export function keyboard() {
  let paste = false;
  return ({ key, input }: Terminal.UserInput): Change | undefined => {
    const { name, ctrl, meta } = key;
    if (name === "paste-start" || name === "paste-end") {
      paste = name === "paste-start";
      return;
    }
    const text = Option.getOrElse(input, () => "");
    if (paste)
      return text
        ? { _tag: "insert", pasted: true, text: text.replaceAll(/[\r\n]/gu, " ") }
        : undefined;
    // Node readline sets meta even for a standalone Escape.
    if (meta && (name !== "escape" || key.shift)) return;
    if (ctrl) return name === "c" ? { _tag: "clear" } : name === "d" ? { _tag: "eof" } : undefined;
    switch (name) {
      case "tab":
        return { _tag: "tab", back: key.shift };
      case "return":
      case "enter":
        return { _tag: "enter" };
      case "pageup":
        return { _tag: "history" };
      case "up":
      case "down":
      case "left":
      case "right":
        return { _tag: name, shift: key.shift };
      case "backspace":
      case "escape":
        return { _tag: name };
      default:
        return text ? { _tag: "insert", text: text.replaceAll(/[\r\n]/gu, " ") } : undefined;
    }
  };
}
