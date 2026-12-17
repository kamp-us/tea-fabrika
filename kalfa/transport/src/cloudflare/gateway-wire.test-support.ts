// The words the laws of `serve` (slice 2 of ticket 2067) and the fixture app they run against say to each other, on the stand-in and on
// real workerd alike: what a client tells the fixture (a command, or any other text, which the fixture only reports), and what the fixture
// reports. It is a file of its own, as `platform-gate-wire.test-support.ts` is for slice 1, so the Worker bundles the schemas and no test tool.
import { Schema } from "effect";

/** A tag the note schema refuses unless it is `ok`, and says which tag it refused: the one place a schema's own message quotes a value. */
const Tag = Schema.String.check(
  Schema.makeFilter((tag: string) => tag === "ok" || `the tag ${tag} is refused`),
);

/** The note the fixture app keeps with a connection: text, a whole number, a `BigInt`, a list and, only when a law asks, a value of any shape or a refused tag. */
export const Note = Schema.Struct({
  text: Schema.String,
  n: Schema.Int,
  big: Schema.BigInt,
  items: Schema.Array(Schema.String),
  wild: Schema.optionalKey(Schema.Unknown),
  tag: Schema.optionalKey(Tag),
});

/** The note as the fixture writes it into JSON, and as it travels in a command and a report. */
export const NoteJson = Schema.toCodecJson(Note);

/**
 * What a client tells the fixture, as the text of a frame. Text that is no command is any other frame: the fixture reports it and says nothing
 * more. `save` keeps a note; `saveBig` keeps a note of text of `size` characters; `saveFunction` keeps a note whose `wild` is a function that
 * returns `secret`; `saveLargest` keeps the largest note the attachment takes at the frame count it has now (a search by halves in one call), and says its size; `saveTagged` keeps a note with the tag given, which the schema refuses unless it is `ok`; `hold` waits until a `release` of another connection; `holdClose` waits the same way and then closes with no arguments; `close` closes with the code and reason given, and sends once more
 * after it; `closeTwice` closes with `code`, then with 1000; `closeThenFail` and `closeThenDie` close with `code` and then end the handler with an error and a defect that hold `secret`; `fail` and `die` end the handler with an error and a defect that hold `secret`; `say` sends `text` back.
 */
export const Command = Schema.TaggedUnion({
  save: { note: Schema.Json },
  saveBig: { size: Schema.Int },
  saveFunction: { secret: Schema.String },
  saveTagged: { tag: Schema.String },
  saveLargest: {},
  hold: {},
  holdClose: {},
  release: {},
  close: { code: Schema.optionalKey(Schema.Int), reason: Schema.optionalKey(Schema.String) },
  closeTwice: { code: Schema.Int },
  closeThenFail: { code: Schema.Int, secret: Schema.String },
  closeThenDie: { code: Schema.Int, secret: Schema.String },
  fail: { secret: Schema.String },
  die: { secret: Schema.String },
  say: { text: Schema.String },
});

export const CommandText = Schema.fromJsonString(Command);

/** What `connection.note` gave: no note, the note in its JSON form, or the failure's reason and whether its cause is hidden. */
export const NoteSeen = Schema.TaggedUnion({
  none: {},
  some: { note: Schema.Json },
  failed: { reason: Schema.Literals(["encode", "decode", "write"]), hidden: Schema.Boolean },
});

/** The current span of a handler: its name, ids, the span it is a child of, and its attributes as text. */
const SpanSeen = Schema.Struct({
  name: Schema.String,
  traceId: Schema.String,
  spanId: Schema.String,
  parentId: Schema.NullOr(Schema.String),
  attributes: Schema.Record(Schema.String, Schema.String),
});

/**
 * What a handler saw of its call: `wake`, a token made when the gateway's Layer was built, so a new token is a new wake; `seq`, the number of
 * calls in that wake; `active`, how many frame calls of this connection were running, this one included; the note it read; whether the tracer
 * was on; its current span; the frame's text, for a frame; the close, for `closed`; and the outcome of a command.
 */
export const Called = Schema.TaggedStruct("Called", {
  event: Schema.Literals(["open", "frame", "closed"]),
  wake: Schema.String,
  id: Schema.String,
  seq: Schema.Int,
  active: Schema.Int,
  note: NoteSeen,
  tracer: Schema.Boolean,
  span: Schema.NullOr(SpanSeen),
  text: Schema.String,
  close: Schema.NullOr(Schema.Struct({ code: Schema.Int, reason: Schema.String })),
  outcome: Schema.NullOr(Schema.Json),
});

/** A handler of the fixture that returned: whether it ended well. A handler that fails or dies after the connection closed is told by nothing else. */
export const Returned = Schema.TaggedStruct("Returned", {
  event: Schema.Literals(["open", "frame", "closed"]),
  id: Schema.String,
  ok: Schema.Boolean,
});

/** A slot of the gateway that ended with a failure or a defect: no slot may. */
export const SlotFailed = Schema.TaggedStruct("SlotFailed", { slot: Schema.String });

/** What the fixture reports to its sink: a call of a handler, the return of one, or a slot that failed. */
export const Report = Schema.Union([Called, SlotFailed, Returned]);

export const ReportText = Schema.fromJsonString(Report);

/** What `open` does when it runs: the frames it sends, the note it saves (in JSON form), and how it ends. */
export const OpenScript = Schema.Struct({
  frames: Schema.Int,
  save: Schema.optionalKey(Schema.Json),
  ending: Schema.Union([
    Schema.Literals(["ok", "fail", "die"]),
    Schema.Struct({
      close: Schema.Struct({
        code: Schema.optionalKey(Schema.Int),
        reason: Schema.optionalKey(Schema.String),
      }),
      afterClose: Schema.optionalKey(Schema.Literals(["fail", "die"])),
    }),
  ]),
});

/** What the fixture does in `closed`: nothing, a failure, a defect, or a `close` of its own with 4001. */
export const ClosedMode = Schema.Literals(["ok", "fail", "die", "close"]);

/**
 * What a whole fixture does: its `open` (none when the app gives no `open`), and its `closed`. A handler of the script that fails or dies does so with the
 * `secret` it is given, when it is given one, so a law can follow that text through what the gateway shows.
 */
export const Script = Schema.Struct({
  open: Schema.optionalKey(OpenScript),
  closed: ClosedMode,
  secret: Schema.optionalKey(Schema.String),
});
