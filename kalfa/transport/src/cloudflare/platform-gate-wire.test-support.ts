// The words the laws of the platform's rules (M1 to M5) and the gateway they run against say to each other, on the stand-in and on
// real workerd alike: what a client tells the raw probe gateway (`PlatformLaws.test-support.ts`), and what the gateway answers and reports.
// The raw probe of R0 (`platform-wire.test-support.ts`) is another thing: it is a Durable Object with no gateway.
import { Schema } from "effect";

import { Attachment } from "./platform-wire.test-support.ts";

/**
 * What a client tells the gateway, as the text of a message: store a value as the socket's attachment; store one and change it after
 * the write; store a function; store `undefined`; store a number through a schema that takes only whole numbers, and read the
 * attachment back through that schema; read the attachment back, and read it, change what was read, and read it again; hold the slot
 * call until released; release it; answer at once; send `n` frames; close the socket; close it and then close it again; ask the gateway
 * to answer the client's close with a `close()` of its own, as the platform's WebSocket page tells a handler to; and list the sockets the
 * platform holds with a raw tag (`find`), answered with how many there are and what each one's attachment holds (`null` for none).
 */
export const GateCommand = Schema.TaggedUnion({
  put: { value: Schema.Json },
  putMutated: { value: Schema.Json },
  putFunction: {},
  putUndefined: {},
  putWhole: { value: Schema.Finite },
  answerClose: {},
  get: {},
  getWhole: {},
  getChanged: {},
  getBuiltBeforePut: { value: Schema.Json },
  hold: {},
  release: {},
  ping: {},
  burst: { n: Schema.Int },
  close: { code: Schema.Int, reason: Schema.String },
  closeTwice: { code: Schema.Int, reason: Schema.String },
  find: { tag: Schema.String },
});

/**
 * What the gateway says. `Reply` is the answer to a command, on the socket it came on: the wake token (made when the gateway's Layer was
 * built), the slot call's number in its wake, whether the socket object was new to the gateway, how many slot calls were running when it
 * answered, and the body. The other four are reports, on the sink: `upgrade` was called with these options (`null` for none); the
 * gateway closed the socket and then sent on it, and what the attachment held; the platform's close event, with how many `close()` calls of
 * the gateway were still running when it came (`closing`: the event is an event of its own, so none is); the platform's error event.
 */
export const GateReport = Schema.TaggedUnion({
  Reply: { wake: Schema.String, seq: Schema.Int, active: Schema.Int, body: Schema.Json },
  Upgraded: { wake: Schema.String, options: Schema.NullOr(Schema.Json) },
  ClosedByServer: {
    wake: Schema.String,
    sent: Schema.NullOr(Schema.String),
    attachment: Attachment,
  },
  CloseEvent: {
    wake: Schema.String,
    code: Schema.Int,
    reason: Schema.String,
    wasClean: Schema.Boolean,
    attachment: Attachment,
    closing: Schema.Int,
  },
  ErrorEvent: { wake: Schema.String, attachment: Attachment },
});

export const GateReportText = Schema.fromJsonString(GateReport);

export const GateCommandText = Schema.fromJsonString(GateCommand);

/**
 * A tag as the platform takes it: any text, under the gateway's own brand and none of its checks, so the raw gateway hands the platform what a
 * client gave and the platform's own rules are what refuse it.
 */
const RawTag = Schema.String.pipe(Schema.brand("@kalfa/transport/Tag"));

/** The options the raw gateway's `upgrade` is given: `traceFrames`, and raw platform tags. */
export const RawOptions = Schema.Struct({
  traceFrames: Schema.optionalKey(Schema.Boolean),
  tags: Schema.optionalKey(Schema.Array(RawTag)),
});
