/**
 * A view of a program: what a page draws from one process's outputs, and the inputs it may send back, defined once per program.
 *
 * **Details**
 *
 * `define` takes the program and the author's parts: `render`, the key rows and the words for a refusal. The program's own outputs schema
 * becomes the view's `data`, so the author never writes it again and a page decodes `shown` entries with the same codec the code that writes
 * them encodes with. A page may press only the program's own inputs, never its timers' or monitors' messages, and a key names only an input
 * that carries no data. The view holds no state of its own: one person's selection or scroll is the page's.
 */
import { Option, Schema } from "effect";
import { type Parts, runnableOf } from "./internal/parts.ts";
import type { Down } from "./internal/schemas.ts";
import type { Timeout } from "./internal/timers.ts";
import { inputCodec, showCodec } from "./internal/view.ts";
import type { Any, Program, Supervised } from "./Program.ts";
import type { Page } from "./ViewPage.ts";

/**
 * The messages a program reads.
 *
 * @category models
 */
export type InputOf<P> =
  P extends Program<infer _Name, infer _Args, infer In, infer _Out, infer _E, infer _R, infer _I>
    ? In
    : P extends Supervised<infer _Name, infer _Args, infer In, infer _Out, infer _E, infer _R, infer _I>
      ? In
      : never;

/**
 * What a program shows.
 *
 * @category models
 */
export type OutputOf<P> =
  P extends Program<infer _Name, infer _Args, infer _In, infer Out, infer _E, infer _R, infer _I>
    ? Out
    : P extends Supervised<infer _Name, infer _Args, infer _In, infer Out, infer _E, infer _R, infer _I>
      ? Out
      : never;

/**
 * What a page may press: the program's inputs but its own timers' and monitors' messages, taken out by type, so an input of the program's own
 * that shares a tag with them stays.
 *
 * @category models
 */
export type Pressable<P> = Exclude<InputOf<P>, Timeout | Down>;

/** The keys of an input that carry data: every key but `_tag` and a class's brand, whose type is a symbol, which JSON never holds. */
type DataKeys<M> = {
  [K in keyof M]-?: K extends "_tag" | symbol ? never : M[K] extends symbol ? never : K;
}[keyof M];

/**
 * The tags of the pressable inputs that carry no data: the only ones a key may name.
 *
 * @category models
 */
export type Keyed<P> =
  Pressable<P> extends infer M
    ? M extends { readonly _tag: infer T extends string }
      ? [DataKeys<M>] extends [never]
        ? T
        : never
      : never
    : never;

/**
 * A press of this page that the program refused, and the words the view gives it.
 *
 * @category models
 */
export interface Refusal<In> {
  readonly press: In;
  /** The tag of the program's typed error. It crossed a socket, so nothing at the page checks it against the program's errors. */
  readonly error: string;
  readonly words: string;
}

/**
 * What `render` is handed.
 *
 * @category models
 */
export interface Props<P> {
  /** The newest output the page heard. A page draws nothing until it hears its first, so this is never missing. */
  readonly data: OutputOf<P>;
  readonly press: (input: Pressable<P>) => void;
  /** The first key bound to an input, for a footer hint, or null. */
  readonly hint: (tag: Keyed<P>) => string | null;
  /** This page's presses that no `shown` or `refused` entry has answered yet, in the order sent. */
  readonly waiting: ReadonlyArray<Pressable<P>>;
  /** The latest refusal of one of this page's presses, until it sends again or a `shown` answers one of its presses. */
  readonly refusal: Option.Option<Refusal<Pressable<P>>>;
}

/**
 * What an author writes.
 *
 * @category models
 */
export interface ViewOptions<P, Node> {
  readonly render: (props: Props<P>) => Node;
  /** The keys of each input that carries no data. A key bound to two inputs makes `define` die, naming the key. */
  readonly keys?: { readonly [T in Keyed<P>]?: ReadonlyArray<string> };
  /** The words for a refusal of one of this page's presses. Left out: `Refused: <error>`. */
  readonly refused?: (press: Pressable<P>, error: string) => string;
}

/**
 * A defined view: the author's parts, the program, and the program's outputs codec as `data`.
 *
 * @category models
 */
export interface View<P, Node> extends ViewOptions<P, Node> {
  readonly program: P;
  readonly data: Schema.Codec<OutputOf<P>, Schema.Json>;
}

/** The parts of each view's program, kept under the view, so the page's calls read its inputs codec. */
const partsOfView = new WeakMap<object, Parts>();

/** The rows of a key set, each key once with the tag it presses. A key under two tags dies, naming the key and both tags. */
const rowsOf = (keys: Readonly<Record<string, ReadonlyArray<string> | undefined>>): ReadonlyMap<string, string> => {
  const pressed = new Map<string, string>();

  for (const [tag, row] of Object.entries(keys)) {
    for (const key of row ?? []) {
      const taken = pressed.get(key);

      if (taken !== undefined && taken !== tag) {
        throw new Error(`the key ${JSON.stringify(key)} is bound to both ${taken} and ${tag}`);
      }

      pressed.set(key, tag);
    }
  }

  return pressed;
};

/**
 * A view of `program`. A program that shows nothing does not compile; a key bound to two inputs dies, naming the key.
 *
 * @category constructors
 */
export const define = <P extends Any, Node>(
  program: [OutputOf<P>] extends [never] ? never : P,
  options: ViewOptions<NoInfer<P>, Node>,
): View<P, Node> => {
  const { parts } = runnableOf(program);
  const data = showCodec<OutputOf<P>>(parts);

  if (data === undefined) {
    throw new Error(`program ${parts.name} shows nothing, so it has no view`);
  }

  rowsOf(options.keys ?? {});

  const view: View<P, Node> = { ...options, program, data };

  partsOfView.set(view, parts);

  return view;
};

/** The codec of the inputs a page of `view` presses, or none for a program with no inputs. A view `define` did not make is a defect. */
export const pressCodec = <P, Node>(view: View<P, Node>): Schema.Codec<Pressable<P>, Schema.Json> | undefined => {
  const parts = partsOfView.get(view);

  if (parts === undefined) {
    throw new Error("not a view made by define");
  }

  return inputCodec<Pressable<P>>(parts);
};

/**
 * The input one keystroke presses, or none: a key no row holds, which the frame keeps for itself. The input is built as `{ _tag }` and decoded
 * with the inputs codec, so an input made by a class is that class's value.
 *
 * @category reads
 */
export const keyed = <P, Node>(view: View<P, Node>, key: string): Option.Option<Pressable<P>> => {
  const codec = pressCodec(view);
  const tag = rowsOf(view.keys ?? {}).get(key);

  return codec === undefined || tag === undefined
    ? Option.none()
    : Option.getSuccess(Schema.decodeUnknownResult(codec)({ _tag: tag }));
};

/** The first key bound to the input `tag`, or null. */
const hintOf =
  <P, Node>(view: View<P, Node>) =>
  (tag: Keyed<P>): string | null => {
    const rows: Readonly<Record<string, ReadonlyArray<string> | undefined>> = view.keys ?? {};

    return rows[tag]?.[0] ?? null;
  };

/**
 * The props for one page, or none until the page has heard its first `shown`.
 *
 * @category reads
 */
export const props = <P, Node>(
  view: View<P, Node>,
  page: Page<Pressable<P>, OutputOf<P>>,
  press: (input: Pressable<P>) => void,
): Option.Option<Props<P>> =>
  Option.map(page.data, (data) => ({
    data,
    press,
    hint: hintOf(view),
    waiting: page.waiting.map((waiting) => waiting.input),
    refusal: Option.map(page.refusal, (refusal) => ({
      press: refusal.press.input,
      error: refusal.error,
      words: view.refused?.(refusal.press.input, refusal.error) ?? `Refused: ${refusal.error}`,
    })),
  }));
