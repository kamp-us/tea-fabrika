/**
 * The client as data: one day for Ada, Ben and the front desk ("Desk").
 * Each move names the sentence of SPEC.md it rests on.
 * `tagOnly` marks a place the spec leaves open: only the failure's name is compared.
 * Replies are compared by value, so the order of an object's keys is never pinned.
 */
export type Reply =
  | { readonly ok: unknown }
  | { readonly failed: { readonly tag: string; readonly data?: unknown } };
export type Event = { readonly tag: string; readonly data: unknown };
export type Move =
  | {
      readonly do: "send";
      readonly id: string;
      readonly input: string;
      readonly payload: unknown;
      readonly expect: Reply;
      readonly tagOnly?: boolean;
      readonly why: string;
    }
  | {
      readonly do: "read";
      readonly name: string;
      readonly argument: unknown;
      readonly expect: Reply;
      readonly why: string;
    }
  | { readonly do: "events"; readonly expect: ReadonlyArray<Event>; readonly why: string }
  | { readonly do: "reopen"; readonly why: string }
  | { readonly do: "resend"; readonly id: string; readonly why: string };

const slot = (room: string, hour: number) => ({ room, hour });
const claim = (
  id: string,
  room: string,
  hour: number,
  who: string,
  expect: Reply,
  why: string,
): Move => ({
  do: "send",
  id,
  input: "claim",
  payload: { room, hour, who },
  expect,
  why,
});
const cancel = (
  id: string,
  room: string,
  hour: number,
  who: string,
  expect: Reply,
  why: string,
  tagOnly?: boolean,
): Move => ({
  do: "send",
  id,
  input: "cancel",
  payload: { room, hour, who },
  expect,
  why,
  ...(tagOnly ? { tagOnly } : {}),
});
const held = (room: string, hour: number, who: string): Reply => ({ ok: { room, hour, who } });
const failed = (tag: string, data?: unknown): Reply => ({
  failed: data === undefined ? { tag } : { tag, data },
});
const claimed = (room: string, hour: number, who: string): Event => ({
  tag: "claimed",
  data: { room, hour, who },
});
const freed = (room: string, hour: number): Event => ({ tag: "freed", data: { room, hour } });

const ALL = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
const RESEND =
  "The same message id sent again gives the first reply and nothing new happens, also after reopen.";
const SURVIVES = "Everything survives reopen: holds, and the list of announcements.";
const DESK_HOURS = [8, 10, 11, 12, 13, 14, 15, 16];

const morning: ReadonlyArray<Event> = [claimed("oak", 9, "Ada")];
const noon: ReadonlyArray<Event> = [
  ...morning,
  claimed("elm", 8, "Ben"),
  freed("oak", 9),
  claimed("oak", 9, "Ben"),
];
const evening: ReadonlyArray<Event> = [
  ...noon,
  ...DESK_HOURS.map((h) => claimed("oak", h, "Desk")),
  claimed("oak", 17, "Ada"),
];

export const script: ReadonlyArray<Move> = [
  /* 0 */ {
    do: "read",
    name: "free",
    argument: { room: "oak" },
    expect: { ok: ALL },
    why: "free: the free hours of that room from 8 to 17, rising.",
  },
  /* 1 */ claim("m1", "oak", 9, "Ada", held("oak", 9, "Ada"), "claim ok: { room, hour, who }."),
  /* 2 */ claim(
    "m2",
    "oak",
    9,
    "Ben",
    failed("Taken", { by: "Ada" }),
    "Taken with { by } when someone else holds it.",
  ),
  /* 3 */ claim(
    "m3",
    "oak",
    9,
    "Ada",
    held("oak", 9, "Ada"),
    "Claiming a slot you already hold is ok again and changes nothing.",
  ),
  /* 4 */ claim(
    "m4",
    "oak",
    18,
    "Ben",
    failed("Closed", { hour: 18 }),
    "Closed with { hour } when the hour is not a whole number from 8 to 17.",
  ),
  /* 5 */ claim(
    "m5",
    "oak",
    9.5,
    "Ben",
    failed("Closed", { hour: 9.5 }),
    "Closed with { hour } when the hour is not a whole number from 8 to 17.",
  ),
  /* 6 */ {
    do: "read",
    name: "holder",
    argument: slot("oak", 9),
    expect: { ok: "Ada" },
    why: "holder: the name, or null.",
  },
  /* 7 */ {
    do: "read",
    name: "holder",
    argument: slot("oak", 10),
    expect: { ok: null },
    why: "holder: the name, or null.",
  },
  /* 8 */ {
    do: "events",
    expect: morning,
    why: "claimed once for each new hold. A failed input announces nothing. A claim again changes nothing.",
  },
  /* 9 */ { do: "reopen", why: SURVIVES },
  /* 10 */ { do: "resend", id: "m1", why: RESEND },
  /* 11 */ { do: "resend", id: "m2", why: RESEND },
  /* 12 */ { do: "events", expect: morning, why: SURVIVES },
  /* 13 */ claim("m6", "elm", 8, "Ben", held("elm", 8, "Ben"), "claim ok: { room, hour, who }."),
  /* 14 */ cancel(
    "m7",
    "oak",
    9,
    "Ben",
    failed("NotYours", { by: "Ada" }),
    "NotYours with { by } when someone else holds it.",
  ),
  /* 15 */ cancel(
    "m8",
    "oak",
    10,
    "Ben",
    failed("NotHeld"),
    "NotHeld when nobody holds it. OPEN: the spec names no fields, so only the name is compared.",
    true,
  ),
  /* 16 */ cancel("m9", "oak", 9, "Ada", { ok: slot("oak", 9) }, "cancel ok: { room, hour }."),
  /* 17 */ { do: "resend", id: "m9", why: RESEND },
  /* 18 */ {
    do: "read",
    name: "free",
    argument: { room: "oak" },
    expect: { ok: ALL },
    why: "free: the free hours. A cancel that worked frees the slot.",
  },
  /* 19 */ claim("m10", "oak", 9, "Ben", held("oak", 9, "Ben"), "claim ok: { room, hour, who }."),
  /* 20 */ {
    do: "resend",
    id: "m2",
    why: RESEND + " The first reply was Taken by Ada, though Ben holds it now.",
  },
  /* 21 */ { do: "reopen", why: SURVIVES },
  /* 22 */ {
    do: "read",
    name: "mine",
    argument: { who: "Ben" },
    expect: { ok: [slot("elm", 8), slot("oak", 9)] },
    why: "mine: that person's slots as [{ room, hour }], by room then hour.",
  },
  ...DESK_HOURS.map((h, i) =>
    claim(`d${i}`, "oak", h, "Desk", held("oak", h, "Desk"), "claim ok: { room, hour, who }."),
  ), // 23..30
  /* 31 */ {
    do: "read",
    name: "free",
    argument: { room: "oak" },
    expect: { ok: [17] },
    why: "free: the free hours of that room from 8 to 17, rising.",
  },
  /* 32 */ claim(
    "m11",
    "oak",
    17,
    "Ada",
    held("oak", 17, "Ada"),
    "Two people who claim the last free hour of a room: one gets ok.",
  ),
  /* 33 */ claim(
    "m12",
    "oak",
    17,
    "Ben",
    failed("Taken", { by: "Ada" }),
    "Two people who claim the last free hour of a room: the other Taken.",
  ),
  /* 34 */ {
    do: "read",
    name: "free",
    argument: { room: "oak" },
    expect: { ok: [] },
    why: "free: the free hours of that room from 8 to 17, rising.",
  },
  /* 35 */ { do: "reopen", why: SURVIVES },
  /* 36 */ { do: "resend", id: "m12", why: RESEND },
  /* 37 */ { do: "resend", id: "m11", why: RESEND },
  /* 38 */ {
    do: "read",
    name: "mine",
    argument: { who: "Ada" },
    expect: { ok: [slot("oak", 17)] },
    why: "mine: that person's slots. " + SURVIVES,
  },
  /* 39 */ {
    do: "events",
    expect: evening,
    why: "claimed once for each new hold, freed once for each cancel that worked. " + SURVIVES,
  },
];
