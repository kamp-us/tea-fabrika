/**
 * The client of the build inbox, as data. One day for three people (Ada, Ben, Cem) and the runner.
 * Each move names the sentence of `../SPEC.md` its expected reply rests on, in `rests`.
 * A place the spec leaves open is marked in `open` and is not compared.
 */
import type { Reply } from "../../port.ts";

/** What a reply is held to. `exact`: the whole reply. `failedTag`: only the failure's name, its fields are open. */
export type Expect = { readonly exact: Reply } | { readonly failedTag: string };

export type Move =
  | {
      readonly kind: "send";
      readonly id: string;
      readonly input: string;
      readonly payload: unknown;
      readonly expect: Expect;
      readonly rests: string;
      readonly open?: string;
    }
  | {
      readonly kind: "read";
      readonly name: string;
      readonly argument?: unknown;
      readonly expect: Expect;
      readonly rests: string;
      readonly open?: string;
    }
  | {
      readonly kind: "events";
      readonly expect: ReadonlyArray<{ readonly tag: string; readonly data: unknown }>;
      readonly rests: string;
      readonly open?: string;
    }
  | { readonly kind: "reopen"; readonly rests: string }
  /** Sends the earlier `send` with this id again, same input and payload, and expects that move's reply. */
  | { readonly kind: "resend"; readonly id: string; readonly rests: string };

const ok = (value: unknown): Expect => ({ exact: { ok: value } });
const failed = (tag: string, data?: unknown): Expect =>
  data === undefined ? { exact: { failed: { tag } } } : { exact: { failed: { tag, data } } };

const send = (
  id: string,
  input: string,
  payload: unknown,
  expect: Expect,
  rests: string,
  open?: string,
): Move =>
  open === undefined
    ? { kind: "send", id, input, payload, expect, rests }
    : { kind: "send", id, input, payload, expect, rests, open };
const read = (
  name: string,
  argument: unknown,
  expect: Expect,
  rests: string,
  open?: string,
): Move => ({
  kind: "read",
  name,
  ...(argument === undefined ? {} : { argument }),
  expect,
  rests,
  ...(open === undefined ? {} : { open }),
});
const reopen = (rests: string): Move => ({ kind: "reopen", rests });
const resend = (id: string, rests: string): Move => ({ kind: "resend", id, rests });

const sameId =
  "The same message id sent again gives the first reply and nothing new happens, also after `reopen`.";
const survives =
  "Everything survives `reopen`: builds, results, takes, snoozes, and the list of announcements.";

export const script: ReadonlyArray<Move> = [
  // Morning: two builds are asked for. Nothing has come back yet.
  /* 1 */ send(
    "a1",
    "ask",
    { build: "web-41", who: "Ada" },
    ok({ build: "web-41" }),
    "`ask`: `ok` is `{ build }`.",
  ),
  /* 2 */ send(
    "a2",
    "ask",
    { build: "Web-9", who: "Ben" },
    ok({ build: "Web-9" }),
    "`ask`: `ok` is `{ build }`.",
  ),
  /* 3 */ send(
    "a3",
    "ask",
    { build: "web-41", who: "Cem" },
    failed("Known", { state: "waiting" }),
    "`ask`: `Known` with `{ state }` when that name was asked before, in any state.",
  ),
  /* 4 */ read(
    "waiting",
    undefined,
    ok(["Web-9", "web-41"]),
    "`waiting`: the names of the `waiting` builds, by name. Names sort by code unit, as `Array.sort()`.",
  ),
  /* 5 */ send(
    "t1",
    "take",
    { build: "web-41", who: "Ben" },
    failed("Waiting"),
    "`take`: `Waiting` when it has no result. A failure with no fields listed has no `data`.",
  ),
  /* 6 */ send(
    "s1",
    "snooze",
    { build: "web-41", who: "Ben", until: 5 },
    failed("Waiting"),
    "`snooze`: `Waiting` (as for `take`: when it has no result).",
  ),
  /* 7 */ send(
    "r1",
    "result",
    { build: "ghost-1", outcome: "passed" },
    failed("Unknown", { build: "ghost-1" }),
    "`result`: `Unknown` with `{ build }` when it was never asked.",
  ),
  /* 8 */ reopen(survives),
  /* 9 */ resend("a1", sameId),

  // The runner answers after the restart, and answers twice.
  /* 10 */ send(
    "r2",
    "result",
    { build: "web-41", outcome: "failed" },
    ok({ build: "web-41", outcome: "failed" }),
    "A result may come at any time after the ask, also after one or more `reopen`. `result`: `ok` is `{ build, outcome }`.",
  ),
  /* 11 */ send(
    "r3",
    "result",
    { build: "web-41", outcome: "failed" },
    ok({ build: "web-41", outcome: "failed" }),
    "The same `result` again under a new message id, with the same outcome, is `ok` again and changes nothing.",
  ),
  /* 12 */ send(
    "r4",
    "result",
    { build: "web-41", outcome: "passed" },
    { failedTag: "Settled" },
    "`result`: `Settled` with `{ outcome }` when it has the other outcome already.",
    "The spec does not say if `outcome` in `Settled` is the one the build has or the one that was sent. Only the name is compared.",
  ),

  // Triage: anyone may snooze a ready build.
  /* 13 */ send(
    "s2",
    "snooze",
    { build: "web-41", who: "Cem", until: 10 },
    ok({ build: "web-41", until: 10 }),
    "Anyone may snooze or close a `ready` build. `snooze`: `ok` is `{ build, until }`.",
  ),
  /* 14 */ send(
    "s3",
    "snooze",
    { build: "web-41", who: "Ben", until: 10 },
    ok({ build: "web-41", until: 10 }),
    "Taking a build you already took is `ok` again and changes nothing. So is [...] a snooze with the `until` the build already has.",
  ),
  /* 15 */ send(
    "s4",
    "snooze",
    { build: "web-41", who: "Ben", until: -1 },
    failed("BadTime", { until: -1 }),
    "`snooze`: `BadTime` with `{ until }` when `until` is not a whole number of 0 or more.",
  ),
  /* 16 */ read(
    "inbox",
    { now: 9 },
    ok([]),
    "`inbox`: the `ready` builds that are not snoozed at `now`. A build is snoozed at `now` when it has an `until` greater than `now`.",
  ),

  // The race: Ada and Ben both want web-41.
  /* 17 */ send(
    "t2",
    "take",
    { build: "web-41", who: "Ada" },
    ok({ build: "web-41", who: "Ada" }),
    "Two people take the same `ready` build: one gets `ok`, the other `Taken`. `take`: `ok` is `{ build, who }`.",
  ),
  /* 18 */ send(
    "t3",
    "take",
    { build: "web-41", who: "Ben" },
    failed("Taken", { by: "Ada" }),
    "`take`: `Taken` with `{ by: string }` when someone else took it.",
  ),
  /* 19 */ reopen(survives),
  /* 20 */ resend("t3", sameId),
  /* 21 */ resend("t2", sameId),
  /* 22 */ send(
    "t4",
    "take",
    { build: "web-41", who: "Ada" },
    ok({ build: "web-41", who: "Ada" }),
    "Taking a build you already took is `ok` again and changes nothing.",
  ),
  /* 23 */ send(
    "s5",
    "snooze",
    { build: "web-41", who: "Ben", until: 20 },
    failed("NotYours", { by: "Ada" }),
    "`snooze`: `NotYours` with `{ by: string }` when someone else took it.",
  ),
  /* 24 */ send(
    "s6",
    "snooze",
    { build: "web-41", who: "Ada", until: 30 },
    ok({ build: "web-41", until: 30 }),
    "A snooze with a new `until` replaces the old one.",
  ),
  /* 25 */ read(
    "mine",
    { who: "Ada", now: 30 },
    ok([{ build: "web-41", outcome: "failed" }]),
    "`mine`: the `taken` builds that person took that are not snoozed at `now`, as `[{ build, outcome }]`. Snoozed means `until` greater than `now`.",
  ),

  // Closing time.
  /* 26 */ send(
    "c1",
    "close",
    { build: "web-41", who: "Ben" },
    failed("NotYours", { by: "Ada" }),
    "`close`: `NotYours` with `{ by: string }` when someone else took it.",
  ),
  /* 27 */ send(
    "c2",
    "close",
    { build: "web-41", who: "Ada" },
    ok({ build: "web-41" }),
    "`close`: `ok` is `{ build }`.",
  ),
  /* 28 */ read(
    "build",
    { build: "web-41" },
    ok({ build: "web-41", who: "Ada", state: "closed", outcome: "failed", by: "Ada", until: null }),
    "`build`: `{ build, who, state, outcome, by, until }`. A closed build keeps `who`, `outcome` and `by` as they were. A close clears it [the snooze].",
    "`A close clears it` is read as: `until` is `null` after a close. The order of the fields is not compared.",
  ),
  /* 29 */ send(
    "c3",
    "close",
    { build: "Web-9", who: "Cem" },
    ok({ build: "Web-9" }),
    "A `waiting` build can be closed by anyone: this is how a build that the runner never answers leaves the list.",
  ),
  /* 30 */ send(
    "c4",
    "close",
    { build: "Web-9", who: "Ada" },
    ok({ build: "Web-9" }),
    "So is closing a closed build, whoever sends it [`ok` again and changes nothing].",
  ),
  /* 31 */ send(
    "r5",
    "result",
    { build: "Web-9", outcome: "passed" },
    failed("Closed"),
    "A result that comes after the close is `Closed`. With the close first the result is `Closed` and there is no `finished`.",
  ),
  /* 32 */ send(
    "t5",
    "take",
    { build: "web-41", who: "Ada" },
    failed("Closed"),
    "`take`: `Closed` [when it is closed], listed before `Taken`.",
  ),
  /* 33 */ send(
    "s7",
    "snooze",
    { build: "Web-9", who: "Ben", until: 40 },
    failed("Closed"),
    "`snooze`: `Closed`, listed before `Waiting`: the first that applies.",
  ),
  /* 34 */ send(
    "t6",
    "take",
    { build: "ghost-1", who: "Cem" },
    failed("Unknown", { build: "ghost-1" }),
    "`take`: `Unknown` with `{ build }`.",
  ),
  /* 35 */ send(
    "s8",
    "snooze",
    { build: "ghost-1", who: "Cem", until: 40 },
    failed("Unknown", { build: "ghost-1" }),
    "`snooze`: `Unknown` with `{ build }`.",
  ),
  /* 36 */ send(
    "c5",
    "close",
    { build: "ghost-1", who: "Cem" },
    failed("Unknown", { build: "ghost-1" }),
    "`close`: `Unknown` with `{ build }`.",
  ),
  /* 37 */ reopen(survives),
  /* 38 */ resend("r5", sameId),
  /* 39 */ resend("a2", sameId),
  /* 40 */ {
    kind: "events",
    expect: [
      { tag: "asked", data: { build: "web-41", who: "Ada" } },
      { tag: "asked", data: { build: "Web-9", who: "Ben" } },
      { tag: "finished", data: { build: "web-41", outcome: "failed" } },
      { tag: "snoozed", data: { build: "web-41", until: 10 } },
      { tag: "taken", data: { build: "web-41", who: "Ada" } },
      { tag: "snoozed", data: { build: "web-41", until: 30 } },
      { tag: "closed", data: { build: "web-41", by: "Ada" } },
      { tag: "closed", data: { build: "Web-9", by: "Cem" } },
    ],
    rests:
      "Announcements: `asked` once for each new build, `finished` once for each build that got a result, `taken` once for each take that changed the holder, `snoozed` once for each snooze that changed `until`, `closed` once for each build that was closed, where `by` is the person who closed it. Port: every announcement so far, oldest first. A failed input changes nothing and announces nothing.",
  },
];
