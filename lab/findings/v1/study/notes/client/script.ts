/**
 * The client as data: one day of a person with a notebook, a brief connected late, and a file watcher.
 * Every expected reply follows from `../SPEC.md` alone. `why` is the sentence of the spec the move rests on.
 * `only: "tag"` compares the name of a failure and not its fields, since the spec gives a failure no fields.
 */
export type Move =
  | {
      do: "send";
      id: string;
      input: string;
      payload: unknown;
      expect: unknown;
      only?: "tag";
      why: string;
    }
  | { do: "read"; name: string; argument?: unknown; expect: unknown; why: string }
  | { do: "events"; expect: ReadonlyArray<{ tag: string; data: unknown }>; why: string }
  | { do: "reopen"; why: string }
  | { do: "resend"; id: string; why: string };

const login = "src/login.ts";
const session = "src/session.ts";
const readme = "README.md";
const none = "docs/none.md";

const n1 = { id: 1, text: "Fix the login bug in src/login.ts" };
const n2 = { id: 2, text: "Ask Dana about README.md wording" };
const n3 = { id: 3, text: "Refactor src/login.ts and src/session.ts" };
const n4 = { id: 4, text: "Call Milo back after lunch" };

const saved = (id: number) => ({ tag: "saved", data: { id } });
const matched = (path: string, notes: number[]) => ({ tag: "matched", data: { path, notes } });

const morning = [saved(1), saved(2)];
const noon = [
  ...morning,
  matched(login, [1]),
  saved(3),
  matched(login, [1, 3]),
  matched(session, [3]),
  matched(none, []),
];
const evening = [...noon, saved(4)];
const night = [...evening, matched(readme, [2])];

const same =
  "The same message id sent again gives the first reply and nothing new happens, also after `reopen`.";
const survives =
  "Everything survives `reopen`: notes, what Brief knows, the last answers, the announcements.";

export const script: ReadonlyArray<Move> = [
  /* 1 */ {
    do: "send",
    id: "m1",
    input: "save",
    payload: { text: n1.text },
    expect: { ok: n1 },
    why: "`save` gives `{ id: number, text }`, ids count up from 1.",
  },
  /* 2 */ {
    do: "send",
    id: "m2",
    input: "save",
    payload: { text: n2.text },
    expect: { ok: n2 },
    why: "ids count up from 1.",
  },
  /* 3 */ {
    do: "read",
    name: "search",
    argument: { word: "login" },
    expect: { ok: [1] },
    why: "`search` gives the ids of the notes whose text holds the word, rising.",
  },
  /* 4 */ {
    do: "events",
    expect: morning,
    why: "`saved` with `{ id }` once for each note. A search announces nothing.",
  },
  /* 5 */ {
    do: "send",
    id: "w1",
    input: "changed",
    payload: { path: login },
    expect: { failed: { tag: "NotConnected" } },
    only: "tag",
    why: "`changed` fails with `NotConnected` before `connect`.",
  },
  /* 6 */ {
    do: "read",
    name: "about",
    argument: { path: login },
    expect: { ok: null },
    why: "`about` gives the last `changed` answer for that path, or `null`.",
  },
  /* 7 */ { do: "resend", id: "m1", why: same },
  /* 8 */ { do: "reopen", why: survives },
  /* 9 */ {
    do: "read",
    name: "notes",
    expect: { ok: [n1, n2] },
    why: "`notes` gives `[{ id, text }]`, oldest first. The resend saved nothing new.",
  },
  /* 10 */ { do: "resend", id: "w1", why: same },
  /* 11 */ {
    do: "send",
    id: "c1",
    input: "connect",
    payload: {},
    expect: { ok: { heard: 2 } },
    why: "Brief may be connected late, after notes were saved. It must then know those notes too.",
  },
  /* 12 */ {
    do: "send",
    id: "w2",
    input: "changed",
    payload: { path: login },
    expect: { ok: { path: login, notes: [1] } },
    why: "`changed` gives `{ path, notes }`: the ids of the notes whose text holds that path, rising.",
  },
  /* 13 */ {
    do: "read",
    name: "about",
    argument: { path: login },
    expect: { ok: { path: login, notes: [1] } },
    why: "Brief keeps the last answer for each path.",
  },
  /* 14 */ {
    do: "send",
    id: "m3",
    input: "save",
    payload: { text: n3.text },
    expect: { ok: n3 },
    why: "ids count up from 1. A failed `changed` and a resend made no note.",
  },
  /* 15 */ {
    do: "read",
    name: "search",
    argument: { word: login },
    expect: { ok: [1, 3] },
    why: "`search` gives the ids, rising.",
  },
  /* 16 */ {
    do: "send",
    id: "w3",
    input: "changed",
    payload: { path: login },
    expect: { ok: { path: login, notes: [1, 3] } },
    why: "A note saved after `connect` is known to Brief before the next `changed` is answered.",
  },
  /* 17 */ {
    do: "send",
    id: "w4",
    input: "changed",
    payload: { path: session },
    expect: { ok: { path: session, notes: [3] } },
    why: "The ids of the notes whose text holds that path.",
  },
  /* 18 */ {
    do: "send",
    id: "w5",
    input: "changed",
    payload: { path: none },
    expect: { ok: { path: none, notes: [] } },
    why: "The ids of the notes whose text holds that path: here no note.",
  },
  /* 19 */ {
    do: "events",
    expect: noon,
    why: "`matched` once for each `changed` that worked. In order of happening. Searches and the failed `changed` left nothing.",
  },
  /* 20 */ { do: "reopen", why: survives },
  /* 21 */ { do: "resend", id: "c1", why: same },
  /* 22 */ { do: "resend", id: "w2", why: same },
  /* 23 */ {
    do: "read",
    name: "about",
    argument: { path: login },
    expect: { ok: { path: login, notes: [1, 3] } },
    why: "The last answers survive `reopen`, and the resend of the older `changed` did nothing new.",
  },
  /* 24 */ {
    do: "send",
    id: "m4",
    input: "save",
    payload: { text: n4.text },
    expect: { ok: n4 },
    why: "ids count up from 1, also after `reopen`.",
  },
  /* 25 */ {
    do: "read",
    name: "about",
    argument: { path: session },
    expect: { ok: { path: session, notes: [3] } },
    why: "Brief keeps the last answer for each path.",
  },
  /* 26 */ {
    do: "read",
    name: "search",
    argument: { word: "zebra" },
    expect: { ok: [] },
    why: "The ids of the notes whose text holds the word: here none.",
  },
  /* 27 */ {
    do: "send",
    id: "m5",
    input: "save",
    payload: { text: "   " },
    expect: { failed: { tag: "Empty" } },
    only: "tag",
    why: "`Empty` when the text is only spaces.",
  },
  /* 28 */ {
    do: "send",
    id: "m6",
    input: "save",
    payload: { text: "" },
    expect: { failed: { tag: "Empty" } },
    only: "tag",
    why: "`Empty` when the text is empty.",
  },
  /* 29 */ { do: "resend", id: "m5", why: same },
  /* 30 */ {
    do: "read",
    name: "notes",
    expect: { ok: [n1, n2, n3, n4] },
    why: "`notes`, oldest first. A failed `save` made no note.",
  },
  /* 31 */ { do: "reopen", why: survives },
  /* 32 */ {
    do: "events",
    expect: evening,
    why: "The announcements survive `reopen`. `saved` once for each note: none for a failed save or a resend.",
  },
  /* 33 */ { do: "resend", id: "m3", why: same },
  /* 34 */ {
    do: "send",
    id: "w6",
    input: "changed",
    payload: { path: readme },
    expect: { ok: { path: readme, notes: [2] } },
    why: "What Brief knows survives `reopen`: a note saved before `connect` is still matched.",
  },
  /* 35 */ {
    do: "read",
    name: "about",
    argument: { path: readme },
    expect: { ok: { path: readme, notes: [2] } },
    why: "The last `changed` answer for that path.",
  },
  /* 36 */ {
    do: "read",
    name: "about",
    argument: { path: none },
    expect: { ok: { path: none, notes: [] } },
    why: "The last `changed` answer for that path, as `{ path, notes }`: an empty answer is still an answer.",
  },
  /* 37 */ {
    do: "events",
    expect: night,
    why: "In order of happening. The four searches and the resends left no trace.",
  },
  /* 38 */ {
    do: "read",
    name: "notes",
    expect: { ok: [n1, n2, n3, n4] },
    why: "`notes`, oldest first.",
  },
];
