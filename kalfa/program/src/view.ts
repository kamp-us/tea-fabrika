/**
 * The view entry point of `@kalfa/program`: how a page draws one process's outputs and sends its inputs back, and the Ledger admission that
 * checks every inbox append.
 *
 * **Details**
 *
 * `define` makes a view of a program, with its outputs codec as `data`; `keyed`, `press`, `sent`, `heard` and `props` are a page's loop, and
 * `decodeEntry` reads each `shown` or `refused` entry it hears on the stream `outputStream(name)` names. `admissions(programs)` is the inbox
 * admission an app hands its Ledger. Nothing here imports the Ledger at run time, and nothing names how a page draws.
 */
/**
 * A view: `define`, the keystroke a key row presses, and the props a page renders.
 *
 * @category views
 */
export { define, keyed, props } from "./ViewDefine.ts";

export type {
  /**
   * The types a view is made of.
   *
   * @category views
   */
  InputOf,
  Keyed,
  OutputOf,
  Pressable,
  Props,
  Refusal,
  View,
  ViewOptions,
} from "./ViewDefine.ts";

/**
 * A page: a new one, a new press, and the fold of what it sends and hears.
 *
 * @category pages
 */
export { heard, page, press, sent } from "./ViewPage.ts";

export type {
  /**
   * What a page knows, and one press it sent.
   *
   * @category pages
   */
  Page,
  Press,
} from "./ViewPage.ts";

/**
 * The entries of a pane's output stream, and how a page reads one.
 *
 * @category entries
 */
export { decodeEntry, OutputEntry, Refused, Shown } from "./ViewEntry.ts";

export type {
  /**
   * An output entry as a page reads it.
   *
   * @category entries
   */
  Heard,
} from "./ViewEntry.ts";

/**
 * The name of a pane's output stream, `outputs/<process name>`, which a page reads.
 *
 * @category streams
 */
export { outputStream } from "./internal/streams.ts";

/**
 * The inbox admission, and the list and layer an app hands its Ledger.
 *
 * @category admission
 */
export { LiveNameAdmission } from "./internal/admission.ts";
export { admissions, InboxAdmission, WriterAdmission } from "./ViewAdmission.ts";
