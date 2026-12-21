// CL1 to CL5, `kalfa identity link <site>`: the three lines a link prints, the report of a site the command does not know, one report per failure with its
// own code, no token anywhere and the code printed once, and a Ctrl-C that is no failure. Each law runs the `identity` command with `Command.runWith` on a
// memory site named for the run, a membership log in memory and a stand-in device (cli.link.test-support.ts), and reads the lines it wrote from
// `TestConsole` and what it reported from `TestDiagnostics`. They run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import type * as Diagnostic from "@kalfa/diagnostics/Diagnostic";
import { Cause, Effect, Exit, Option, Redacted } from "effect";

import { secretForms, showsAny } from "./Accounts.test-support.ts";
import type { Authorizing } from "./Accounts.ts";
import type { Scripted } from "./AccountsTest.ts";
import {
  type CliCase,
  notASite,
  runCli,
  runInterrupted,
  unknownSite,
} from "./cli.link.test-support.ts";
import { codes } from "./cli.ts";
import type { Reason } from "./Errors.ts";
import { Site } from "./Ids.ts";
import { SEED } from "./Keys.test-support.ts";
import {
  deviceFailures,
  linkRunTexture,
  linkWorld,
  type LinkWorld,
  revokeOfDevice,
  startClear,
  startsBefore,
  startTaken,
} from "./Link.test-support.ts";
import { SITES } from "./Links.test-support.ts";

/** The groups of link refusals the plan gives one hint each, by the reason the project refuses with. */
const GROUPS: Partial<Record<Reason, string>> = {
  SiteLinked: "site linked",
  AccountKnown: "account known",
  NotCreated: "not in the project",
  UnknownKey: "not in the project",
  KeyOut: "not in the project",
  NotHuman: "not human",
};

/** The reasons a site refuses our app with. */
const APP_REFUSALS = ["switchedOff", "unknownApp", "unexpected"] as const;

/** What ends each refusal of our app, as its hint must name it: a setting on the site, a setting of this kalfa, or a newer kalfa. */
const FIXES: Record<(typeof APP_REFUSALS)[number], string> = {
  switchedOff: "device flow",
  unknownApp: "client id",
  unexpected: "update",
};

/** The fixes a text names, whatever its case. */
const fixesIn = (text: string): ReadonlyArray<string> =>
  Object.values(FIXES).filter((fix) => text.toLowerCase().includes(fix));

const runs = (count: number) => ({ arbitrary: { runs: count, seed: SEED }, timeout: 120_000 });

/** A report without its words: its code, severity and place. */
const shape = ({ code, severity, place }: Diagnostic.Reported) => ({ code, severity, place });

const REPO = { _tag: "repo", path: "." };

/** (e3): the sites a run is built on: github, slack-a, and the draw's 32-character site. */
const sitesOf = (world: LinkWorld): ReadonlyArray<Site> => [
  Site.make(SITES.github),
  Site.make(SITES.slack),
  Site.make(world.long),
];

const authorize = (world: LinkWorld, token: string): Scripted => ({
  _tag: "authorize",
  id: world.fresh,
  token,
});

/** The code and address of the first show a run's site gave. */
const showOf = (shown: ReadonlyArray<Authorizing>) => {
  const first = shown.find((value) => value._tag === "show");

  return first?._tag === "show"
    ? { code: Redacted.value(first.code), address: first.address }
    : { code: "", address: "" };
};

/** How many times a text is in some lines. */
const times = (lines: ReadonlyArray<string>, text: string): number =>
  text === "" ? 0 : lines.join("\n").split(text).length - 1;

// CL1. Plant: print the code with `String(code)`, which prints `<redacted>`.
it.effect.prop(
  "CL1 linked: `identity link <site>` on github, slack-a and a 32-character site, for a device whose human has no link there, prints exactly the three lines, naming the site, the address, the code and the account's id, reports nothing and ends",
  { drawn: linkRunTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = linkWorld(drawn.scene, drawn.draw);

      for (const site of sitesOf(world)) {
        const ran = yield* runCli(
          { start: startClear(world), site, answers: [authorize(world, drawn.token)] },
          ["link", site],
        );
        const { code, address } = showOf(ran.shown);

        expect(Exit.isSuccess(ran.exit), `${site}: it ends`).toBe(true);
        expect(ran.printed, `${site}: the three lines`).toEqual([
          `To link your ${site} account, open ${address} and enter the code ${code}.`,
          `Waiting for you to say yes on ${site}.`,
          `Linked ${site} account ${world.fresh} to you.`,
        ]);
        expect(code.length, `${site}: a code was shown`).toBeGreaterThan(0);
        expect(ran.reported, `${site}: nothing reported`).toEqual([]);
        expect(ran.added.length, `${site}: one link kept`).toBe(1);
      }
    }),
  runs(3),
);

// CL2. Plant: when the command knows no such site, use the first one it has.
it.effect.prop(
  "CL2 an unknown site: text that is no site name (an upper-case letter, a leading digit, 33 characters, nothing) and a site name the command does not know each make exactly one identity/unknown-site error at the whole repo, whose message names the text and whose hint names every site the command knows; nothing is printed, no site is asked and nothing is kept",
  { drawn: linkRunTexture, bad: notASite, missing: unknownSite },
  ({ drawn, bad, missing }) =>
    Effect.gen(function* () {
      const world = linkWorld(drawn.scene, drawn.draw);
      const known = sitesOf(world);
      const texts = [
        ...bad.map(({ kind, text }) => ({ kind, text })),
        ...(known.includes(missing) ? [] : [{ kind: "a site it does not know", text: missing }]),
      ];

      for (const { kind, text } of texts) {
        const one: CliCase = {
          start: startClear(world),
          site: Site.make(SITES.github),
          others: known.filter((site) => site !== SITES.github),
          answers: [authorize(world, drawn.token)],
        };
        const ran = yield* runCli(one, ["link", text]);

        expect(Exit.isSuccess(ran.exit), `${kind}: the run ends`).toBe(true);
        expect(ran.reported.map(shape), `${kind}: one unknown-site error`).toEqual([
          { code: "identity/unknown-site", severity: "error", place: REPO },
        ]);
        expect(ran.reported[0]?.message.includes(`\`${text}\``), `${kind}: names the text`).toBe(
          true,
        );

        for (const site of known) {
          expect(ran.reported[0]?.hint.includes(site), `${kind}: the hint names ${site}`).toBe(
            true,
          );
        }

        expect(ran.printed, `${kind}: nothing printed`).toEqual([]);
        expect(ran.asks, `${kind}: no site asked`).toBe(0);
        expect(ran.added, `${kind}: nothing kept`).toEqual([]);
      }
    }),
  runs(3),
);

// CL3. Plants: report `expired` as `identity/site-unavailable`; report all three app refusals with the `unexpected` hint (the groups collide); report
// `switchedOff` as `identity/site-unavailable`; leave `identity/app-refused` out of `codes`; exchange the messages and hints of `switchedOff` and
// `unknownApp`, or the messages alone.
it.effect.prop(
  "CL3 each failure is exactly one error report at the whole repo with its own code, each code one of `codes`: the site's denied and expired are not-authorized, each with its own hint; unreachable and rateLimited are site-unavailable; a refuse of our app is app-refused, each reason, switchedOff, unknownApp and unexpected, with a hint of its own that names its own fix (device flow, the client id, an update), and neither its hint nor its message names another's; (c1) to (c5), (d1) and (d2) are link-refused; (d3) is device-unavailable; (d4) and (d5) are unavailable; the run itself ends, and nothing is kept",
  { drawn: linkRunTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = linkWorld(drawn.scene, drawn.draw);
      const site = Site.make(SITES.github);
      const held = authorize(world, drawn.token);
      const clear = startClear(world);
      const cases: ReadonlyArray<{
        readonly label: string;
        readonly one: CliCase;
        readonly code: string;
        readonly group?: string | undefined;
        readonly fix?: string;
      }> = [
        {
          label: "deny",
          one: { start: clear, site, answers: [{ _tag: "deny" }] },
          code: "not-authorized",
        },
        {
          label: "expire",
          one: { start: clear, site, answers: [{ _tag: "expire" }] },
          code: "not-authorized",
        },
        {
          label: "unreachable",
          one: { start: clear, site, answers: [{ _tag: "unreachable" }] },
          code: "site-unavailable",
        },
        {
          label: "rateLimited",
          one: { start: clear, site, answers: [{ _tag: "rateLimited" }] },
          code: "site-unavailable",
        },
        ...APP_REFUSALS.map((reason) => ({
          label: `refuse ${reason}`,
          one: { start: clear, site, answers: [{ _tag: "refuse", reason } as const] },
          code: "app-refused",
          group: `app refused ${reason}`,
          fix: FIXES[reason],
        })),
        ...startsBefore(world, site).flatMap((begin) =>
          Option.match(begin.refused, {
            onNone: () => [],
            onSome: (reason) => [
              {
                label: `${begin.cls} ${begin.note}`,
                one: { start: begin, site, answers: [] },
                code: "link-refused",
                group: GROUPS[reason],
              },
            ],
          }),
        ),
        {
          label: "(d1)",
          one: { start: startTaken(world, site), site, answers: [held] },
          code: "link-refused",
          group: GROUPS.AccountKnown,
        },
        ...deviceFailures.map((failure) => ({
          label: `(d3) ${failure.reason}`,
          one: { start: clear, site, answers: [held], device: failure },
          code: "device-unavailable",
          group: `device ${failure.reason}`,
        })),
        {
          label: "(d4)",
          one: { start: clear, site, answers: [held], membership: "submit" },
          code: "unavailable",
        },
        {
          label: "(d5)",
          one: { start: clear, site, answers: [], membership: "view" },
          code: "unavailable",
        },
      ];
      const declared = codes.map((each) => each.code);
      const hints = new Map<string, string>();

      // Each group of refusals, and each way the device cannot sign, says what to do in a hint of its own: no hint is shared across groups. Checked as
      // each report comes, so a shared hint fails at once.
      const groupOf = new Map<string, string>();

      for (const { label, one, code, group, fix } of cases) {
        const ran = yield* runCli(one, ["link", site]);

        expect(Exit.isSuccess(ran.exit), `${label}: the run ends`).toBe(true);
        expect(ran.reported.map(shape), `${label}: one error with its code`).toEqual([
          { code: `identity/${code}`, severity: "error", place: REPO },
        ]);
        expect(declared, `${label}: its code is declared`).toContain(`identity/${code}`);
        expect(ran.added, `${label}: nothing kept`).toEqual([]);

        const hint = ran.reported[0]?.hint ?? "";

        hints.set(label, hint);

        if (group !== undefined) {
          expect(groupOf.get(hint) ?? group, `${label}: its hint is no other group's`).toBe(group);
          groupOf.set(hint, group);
        }

        if (fix !== undefined) {
          expect(fixesIn(hint), `${label}: its hint names its own fix and no other`).toEqual([fix]);
          expect(
            fixesIn(ran.reported[0]?.message ?? "").filter((named) => named !== fix),
            `${label}: its message names no other fix`,
          ).toEqual([]);
        }
      }

      expect([...new Set(groupOf.values())].toSorted(), "every group is reached").toEqual([
        "account known",
        "app refused switchedOff",
        "app refused unexpected",
        "app refused unknownApp",
        "device failed",
        "device missing",
        "not human",
        "not in the project",
        "site linked",
      ]);
      expect(hints.get("deny"), "denied and expired each have their own hint").not.toBe(
        hints.get("expire"),
      );
    }),
  runs(3),
);

// CL3, (d2). Plant: as CL3.
it.effect.prop(
  "CL3 (d2): a device key revoked while the person is on the site is one link-refused error, after the first two lines",
  { drawn: linkRunTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = linkWorld(drawn.scene, drawn.draw);
      const site = Site.make(SITES.github);
      const revoke = revokeOfDevice(world);
      const ran = yield* runCli(
        {
          start: startClear(world),
          site,
          answers: [authorize(world, drawn.token)],
          revokeOnShow: revoke,
        },
        ["link", site],
      );

      expect(Exit.isSuccess(ran.exit), "the run ends").toBe(true);
      expect(ran.reported.map(shape), "one link-refused error").toEqual([
        { code: "identity/link-refused", severity: "error", place: REPO },
      ]);
      expect(ran.printed.length, "the first two lines only").toBe(2);
      expect(
        ran.added.filter(({ body }) => body.includes('"_tag":"linked"')),
        "no link kept",
      ).toEqual([]);
    }),
  runs(3),
);

// CL4. Plants: an expired hint that says the code ran out, naming the code; print the show's line from a refused run's report.
it.effect.prop(
  "CL4 no token in the command's output, and the code once: for every kind of site answer on (c7), each refuse of our app among them, and for (d1), the drawn token, whole, encoded or any 12 characters of it, is in no line on standard output or standard error, no report, no span and no log line; the code is on standard output exactly once when shown, and in no report, span or log line",
  { drawn: linkRunTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = linkWorld(drawn.scene, drawn.draw);
      const site = Site.make(SITES.github);
      const held = authorize(world, drawn.token);
      const clear = startClear(world);
      const cases: ReadonlyArray<{ readonly label: string; readonly one: CliCase }> = [
        { label: "authorize", one: { start: clear, site, answers: [held] } },
        ...(["deny", "expire", "unreachable", "rateLimited"] as const).map((kind) => ({
          label: kind,
          one: { start: clear, site, answers: [{ _tag: kind }, held] },
        })),
        ...APP_REFUSALS.map((reason) => ({
          label: `refuse ${reason}`,
          one: { start: clear, site, answers: [{ _tag: "refuse", reason } as const, held] },
        })),
        { label: "(d1)", one: { start: startTaken(world, site), site, answers: [held] } },
      ];
      const tokens = secretForms(drawn.token);

      for (const { label, one } of cases) {
        const ran = yield* runCli(one, ["link", site]);
        const reports = ran.reported.flatMap((each) => [
          each.message,
          each.hint,
          JSON.stringify(each),
        ]);
        const failure = Exit.isFailure(ran.exit) ? [Cause.pretty(ran.exit.cause)] : [];

        expect(
          showsAny(
            [...ran.printed, ...ran.written, ...reports, ...ran.spans, ...ran.logs, ...failure],
            tokens,
          ),
          `${label}: no token`,
        ).toEqual([]);

        const { code } = showOf(ran.shown);

        // Every case but an unreachable site and a refuse of our app shows its code: the memory site refuses both before the show, and a run that never
        // got there prints no code.
        const before = label === "unreachable" || label.startsWith("refuse ");

        expect(code !== "", `${label}: the site showed its code`).toBe(!before);

        if (before) {
          expect(ran.printed, `${label}: refused before the show, nothing printed`).toEqual([]);
        }

        if (code !== "") {
          expect(times(ran.printed, code), `${label}: the code printed once`).toBe(1);
          expect(
            showsAny([...ran.written, ...reports, ...ran.spans, ...ran.logs], [code]),
            `${label}: the code nowhere else`,
          ).toEqual([]);
        }
      }
    }),
  runs(3),
);

// CL5. Plant: handle failures with `Effect.catchCause`, reporting every cause as `identity/unavailable`.
it.effect.prop(
  "CL5 Ctrl-C is no failure: a run whose site shows and never answers, interrupted once its first two lines are printed, ends interrupted with no report; standard output holds exactly the first two lines, nothing is signed and nothing is kept",
  { drawn: linkRunTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = linkWorld(drawn.scene, drawn.draw);
      const site = Site.make(SITES.github);
      const ran = yield* runInterrupted({
        start: startClear(world),
        site,
        answers: [authorize(world, drawn.token)],
      });
      const { code, address } = showOf(ran.shown);

      expect(
        Exit.isFailure(ran.exit) && Cause.hasInterruptsOnly(ran.exit.cause),
        "it ends interrupted",
      ).toBe(true);
      expect(ran.printed, "the first two lines").toEqual([
        `To link your ${site} account, open ${address} and enter the code ${code}.`,
        `Waiting for you to say yes on ${site}.`,
      ]);
      expect(ran.reported, "no report").toEqual([]);
      expect(ran.signs, "nothing signed").toBe(0);
      expect(ran.added, "nothing kept").toEqual([]);
    }),
  runs(3),
);
