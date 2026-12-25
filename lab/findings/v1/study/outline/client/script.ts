/**
 * The client of the outline, as data: one day of Mina, Tarik and Selin planning a trip in one outline.
 * Every expected reply follows from `../SPEC.md` alone. `why` is the sentence of the spec the move rests on.
 * `open` marks a detail the spec leaves open and says how the move avoids pinning it.
 */
export type Failed = { readonly failed: { readonly tag: string; readonly data?: unknown } };
export type Expected = { readonly ok: unknown } | Failed;

type Note = { readonly by: string; readonly why: string; readonly open?: string };

export type Move = Note &
  (
    | {
        readonly do: "send";
        readonly id: string;
        readonly input: string;
        readonly payload: unknown;
        /** A `failed` with no `data` compares the tag only. */
        readonly expect: Expected;
      }
    | {
        readonly do: "read";
        readonly name: string;
        readonly argument?: unknown;
        readonly oneOf: ReadonlyArray<Expected>;
      }
    | {
        readonly do: "events";
        readonly oneOf: ReadonlyArray<
          ReadonlyArray<{ readonly tag: string; readonly data: unknown }>
        >;
      }
    | { readonly do: "reopen" }
    /** Sends an earlier message again, with the same input and payload. It must give the reply that came first. */
    | { readonly do: "resend"; readonly id: string }
    /** Two sends at once. Any one of the listed pairs of replies is right. */
    | {
        readonly do: "race";
        readonly sends: readonly [
          { readonly id: string; readonly input: string; readonly payload: unknown },
          { readonly id: string; readonly input: string; readonly payload: unknown },
        ];
        readonly oneOf: ReadonlyArray<readonly [Expected, Expected]>;
      }
  );

const ok = (value: unknown): Expected => ({ ok: value });
const failed = (tag: string, data?: unknown): Expected =>
  data === undefined ? { failed: { tag } } : { failed: { tag, data } };

const TRIP = "Trip to the lake";
const BREAD = "  Bread, two loaves ";

const morning = [
  { tag: "added", data: { id: 1, under: null, at: 0 } },
  { tag: "added", data: { id: 2, under: 1, at: 0 } },
  { tag: "added", data: { id: 3, under: 1, at: 1 } },
  { tag: "added", data: { id: 4, under: 2, at: 0 } },
  { tag: "added", data: { id: 5, under: null, at: 1 } },
  { tag: "moved", data: { id: 5, under: 1, at: 2 } },
  { tag: "moved", data: { id: 5, under: 2, at: 0 } },
  { tag: "moved", data: { id: 3, under: 1, at: 0 } },
];
const afternoon = [
  { tag: "removed", data: { ids: [2, 4, 5] } },
  { tag: "added", data: { id: 6, under: null, at: 1 } },
  { tag: "added", data: { id: 7, under: null, at: 2 } },
  { tag: "moved", data: { id: 1, under: null, at: 2 } },
];

export const script: ReadonlyArray<Move> = [
  // 0
  {
    do: "send",
    by: "Mina",
    id: "mina-1",
    input: "add",
    payload: { text: TRIP, under: null },
    expect: ok({ id: 1, text: TRIP, under: null, at: 0 }),
    why: "The program hands out ids: they count up from 1. `add` puts the new item last among the children of `under`.",
  },
  // 1
  {
    do: "send",
    by: "Mina",
    id: "mina-2",
    input: "add",
    payload: { text: "Food", under: 1 },
    expect: ok({ id: 2, text: "Food", under: 1, at: 0 }),
    why: "`add` gives `{ id, text, under, at }`. Positions are counted from 0.",
  },
  // 2
  {
    do: "send",
    by: "Tarik",
    id: "tarik-1",
    input: "add",
    payload: { text: "Tent", under: 1 },
    expect: ok({ id: 3, text: "Tent", under: 1, at: 1 }),
    why: "`add` puts the new item last among the children of `under`.",
  },
  // 3
  {
    do: "send",
    by: "Tarik",
    id: "tarik-2",
    input: "add",
    payload: { text: "   ", under: 99 },
    expect: failed("Empty"),
    why: "`Empty` when the text is empty or only spaces. The failures of one input are checked in the order the table gives them, so `Empty` comes before `NoItem`.",
    open: "The spec names no fields for `Empty`. Only the tag is compared.",
  },
  // 4
  {
    do: "send",
    by: "Selin",
    id: "selin-1",
    input: "add",
    payload: { text: "Bread", under: 99 },
    expect: failed("NoItem", { id: 99 }),
    why: "`NoItem` with `{ id }` when `under` names no item.",
  },
  // 5
  {
    do: "send",
    by: "Selin",
    id: "selin-2",
    input: "add",
    payload: { text: BREAD, under: 2 },
    expect: ok({ id: 4, text: BREAD, under: 2, at: 0 }),
    why: "The text is kept as given. A failed input changes nothing, so the two failed adds used no id.",
    open: "That a failed add uses no id rests on 'a failed input changes nothing' and 'count up from 1'. The spec does not say it in one sentence.",
  },
  // 6
  {
    do: "send",
    by: "Selin",
    id: "selin-3",
    input: "add",
    payload: { text: "Cheese", under: null },
    expect: ok({ id: 5, text: "Cheese", under: null, at: 1 }),
    why: "`under: null` is the top level. `add` puts the new item last.",
  },
  // 7
  {
    do: "read",
    by: "Tarik",
    name: "item",
    argument: { id: 4 },
    oneOf: [ok({ id: 4, text: BREAD, under: 2, at: 0 })],
    why: "`item` gives `{ id, text, under, at }`.",
  },
  // 8
  { do: "reopen", by: "nobody", why: "Everything survives `reopen`." },
  // 9
  {
    do: "resend",
    by: "Mina",
    id: "mina-2",
    why: "The same message id sent again gives the first reply and nothing new happens, also after `reopen`.",
  },
  // 10
  {
    do: "read",
    by: "Mina",
    name: "children",
    argument: { under: 1 },
    oneOf: [
      ok([
        { id: 2, text: "Food" },
        { id: 3, text: "Tent" },
      ]),
    ],
    why: "`children` gives that parent's children as `[{ id, text }]`, in order. The resend added nothing.",
  },
  // 11
  {
    do: "send",
    by: "Tarik",
    id: "tarik-3",
    input: "indent",
    payload: { id: 5 },
    expect: ok({ id: 5, under: 1, at: 2 }),
    why: "`indent` makes the item the last child of the sibling just above it.",
  },
  // 12
  {
    do: "send",
    by: "Tarik",
    id: "tarik-4",
    input: "indent",
    payload: { id: 2 },
    expect: failed("NoSiblingAbove", { id: 2 }),
    why: "`NoSiblingAbove` with `{ id }` when the item is the first child of its parent.",
  },
  // 13
  {
    do: "send",
    by: "Tarik",
    id: "tarik-5",
    input: "indent",
    payload: { id: 42 },
    expect: failed("NoItem", { id: 42 }),
    why: "`indent` fails with `NoItem` with `{ id }`.",
  },
  // 14
  {
    do: "send",
    by: "Mina",
    id: "mina-3",
    input: "move",
    payload: { id: 5, under: 2, at: 0 },
    expect: ok({ id: 5, under: 2, at: 0 }),
    why: "`move` puts the item among the children of `under` so that it ends at position `at`.",
  },
  // 15
  {
    do: "send",
    by: "Mina",
    id: "mina-4",
    input: "move",
    payload: { id: 5, under: 2, at: 0 },
    expect: ok({ id: 5, under: 2, at: 0 }),
    why: "A `move` to the place the item already has is `ok` again, changes nothing and announces nothing.",
  },
  // 16
  {
    do: "send",
    by: "Selin",
    id: "selin-4",
    input: "move",
    payload: { id: 77, under: 88, at: 0 },
    expect: failed("NoItem", { id: 77 }),
    why: "`NoItem` with `{ id }` when `id` names no item, or else when `under` names none (the id that is missing).",
  },
  // 17
  {
    do: "send",
    by: "Selin",
    id: "selin-5",
    input: "move",
    payload: { id: 3, under: 88, at: 0 },
    expect: failed("NoItem", { id: 88 }),
    why: "`NoItem` ... or else when `under` names none (the id that is missing).",
  },
  // 18
  {
    do: "send",
    by: "Selin",
    id: "selin-6",
    input: "move",
    payload: { id: 1, under: 4, at: 9 },
    expect: failed("Cycle", { id: 1, under: 4 }),
    why: "`Cycle` with `{ id, under }` when `under` is the item itself or an item below it. `Cycle` is checked before `NoPlace`.",
  },
  // 19
  {
    do: "send",
    by: "Mina",
    id: "mina-5",
    input: "move",
    payload: { id: 3, under: 1, at: 2 },
    expect: failed("NoPlace", { at: 2, most: 1 }),
    why: "`NoPlace` with `{ at, most }`. `most` is the number of children of `under`, not counting the moved item itself.",
  },
  // 20
  {
    do: "send",
    by: "Tarik",
    id: "tarik-6",
    input: "move",
    payload: { id: 3, under: 1, at: 0 },
    expect: ok({ id: 3, under: 1, at: 0 }),
    why: "`move` takes the item out of its place and puts it so that it ends at position `at`.",
  },
  // 21
  {
    do: "read",
    by: "Selin",
    name: "path",
    argument: { id: 4 },
    oneOf: [ok([1, 2, 4])],
    why: "`path` gives the ids from the top level down to the item, the item last.",
  },
  // 22
  {
    do: "read",
    by: "Selin",
    name: "outline",
    oneOf: [
      ok([
        { id: 1, text: TRIP, depth: 0 },
        { id: 3, text: "Tent", depth: 1 },
        { id: 2, text: "Food", depth: 1 },
        { id: 5, text: "Cheese", depth: 2 },
        { id: 4, text: BREAD, depth: 2 },
      ]),
    ],
    why: "`outline` gives every item as `[{ id, text, depth }]` in reading order. Top is 0. Failed inputs changed nothing.",
  },
  // 23
  {
    do: "events",
    by: "Selin",
    oneOf: [morning],
    why: "`added` once for each add. `moved` once for each `move` or `indent` that changed a place. In order of happening. A failed input announces nothing, and neither does a move to the same place.",
  },
  // 24
  { do: "reopen", by: "nobody", why: "Everything survives `reopen`." },
  // 25
  {
    do: "resend",
    by: "Mina",
    id: "mina-4",
    why: "The same message id sent again gives the first reply, also after `reopen`.",
  },
  // 26
  {
    do: "resend",
    by: "Selin",
    id: "selin-1",
    why: "The same message id sent again gives the first reply. The first reply was a failure, so the failure comes again.",
  },
  // 27
  {
    do: "send",
    by: "Tarik",
    id: "tarik-7",
    input: "remove",
    payload: { id: 2 },
    expect: ok({ removed: [2, 4, 5] }),
    why: "`remove` removes the item and everything below it. `removed` holds all their ids, rising.",
  },
  // 28
  {
    do: "send",
    by: "Tarik",
    id: "tarik-8",
    input: "remove",
    payload: { id: 2 },
    expect: failed("NoItem", { id: 2 }),
    why: "`remove` fails with `NoItem` with `{ id }`.",
  },
  // 29
  {
    do: "resend",
    by: "Selin",
    id: "selin-2",
    why: "An `add` sent again after its item was removed still answers with the first id and adds nothing.",
  },
  // 30
  {
    do: "read",
    by: "Selin",
    name: "item",
    argument: { id: 4 },
    oneOf: [ok(null)],
    why: "`item` gives `null` when no such item. The resend added nothing.",
  },
  // 31
  {
    do: "send",
    by: "Mina",
    id: "mina-7",
    input: "add",
    payload: { text: "Map", under: null },
    expect: ok({ id: 6, text: "Map", under: null, at: 1 }),
    why: "Ids are never used twice, also after a remove and after `reopen`.",
  },
  // 32
  {
    do: "send",
    by: "Selin",
    id: "selin-8",
    input: "add",
    payload: { text: "Boat", under: null },
    expect: ok({ id: 7, text: "Boat", under: null, at: 2 }),
    why: "`add` puts the new item last among the children of `under`.",
  },
  // 33
  {
    do: "send",
    by: "Mina",
    id: "mina-8",
    input: "move",
    payload: { id: 1, under: null, at: 2 },
    expect: ok({ id: 1, under: null, at: 2 }),
    why: "With top-level items `1, 2, 3` in that order, `move { id: 1, under: null, at: 2 }` gives `2, 3, 1`.",
  },
  // 34
  {
    do: "race",
    by: "Mina and Selin",
    sends: [
      { id: "mina-9", input: "move", payload: { id: 6, under: 7, at: 0 } },
      { id: "selin-9", input: "move", payload: { id: 7, under: 6, at: 0 } },
    ],
    oneOf: [
      [ok({ id: 6, under: 7, at: 0 }), failed("Cycle", { id: 7, under: 6 })],
      [failed("Cycle", { id: 6, under: 7 }), ok({ id: 7, under: 6, at: 0 })],
    ],
    why: "The tree never holds a loop: the first to arrive gets `ok` and the other `Cycle`, whatever the order.",
    open: "Which of the two arrives first is open. Either pair is taken, and the later moves take both worlds.",
  },
  // 35
  { do: "reopen", by: "nobody", why: "Everything survives `reopen`." },
  // 36
  {
    do: "resend",
    by: "Mina",
    id: "mina-9",
    why: "The same message id sent again gives the first reply, also after `reopen`. Whoever lost the race still gets its own first reply.",
  },
  // 37
  {
    do: "resend",
    by: "Tarik",
    id: "tarik-7",
    why: "The same message id sent again gives the first reply and nothing new happens, also after `reopen`.",
  },
  // 38
  {
    do: "read",
    by: "Tarik",
    name: "outline",
    oneOf: [
      ok([
        { id: 7, text: "Boat", depth: 0 },
        { id: 6, text: "Map", depth: 1 },
        { id: 1, text: TRIP, depth: 0 },
        { id: 3, text: "Tent", depth: 1 },
      ]),
      ok([
        { id: 6, text: "Map", depth: 0 },
        { id: 7, text: "Boat", depth: 1 },
        { id: 1, text: TRIP, depth: 0 },
        { id: 3, text: "Tent", depth: 1 },
      ]),
    ],
    why: "Everything survives `reopen`: items, their places and order. A moved item keeps its children in the same order.",
    open: "Two outlines are right, one for each winner of the race.",
  },
  // 39
  {
    do: "events",
    by: "Tarik",
    oneOf: [
      [...morning, ...afternoon, { tag: "moved", data: { id: 6, under: 7, at: 0 } }],
      [...morning, ...afternoon, { tag: "moved", data: { id: 7, under: 6, at: 0 } }],
    ],
    why: "The list of announcements survives `reopen`. `removed` with `{ ids }` (rising) once for each remove that worked. `moved` for the named item only.",
    open: "Two lists are right, one for each winner of the race.",
  },
];
