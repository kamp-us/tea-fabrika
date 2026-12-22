// `trust` and `trust stop` (ticket 4199) against a stand-in for macOS's `security`, with a keychain of the law's own.
import { X509Certificate } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { ProjectId } from "@kalfa/identity";
import { Ledger, Revision } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Exit, Schema, Stream } from "effect";

import { trust as words } from "./ApprovalWords.ts";
import { earlier, hosts, remade, wrongs } from "./Authority.test-support.ts";
import { makeAuthority } from "./Authority.ts";
import {
  changes,
  type Keychain,
  kinds,
  type Reach,
  security,
  sha1,
  yes,
} from "./Keychain.test-support.ts";
import { pageTrust, type Security } from "./PageTrust.ts";
import { ProjectFile } from "./ProjectFile.ts";

const many = { arbitrary: { runs: runsFor({ fast: 40, full: 200 }) } };
const few = { arbitrary: { runs: runsFor({ fast: 8, full: 30 }) } };
const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
const oneOf = <const A extends readonly string[]>(...all: A) =>
  Arbitrary.schema(Schema.Literals(all));

const project = ProjectId.make("7c0c8a5e-6a5e-4a37-9a51-a2d35e3f0b11");
const day = 86_400_000;
const path = "/Users/<name>/Library/Keychains/login.keychain-db";
const made = async (hostname: string, days = 728, id: string = project) =>
  (await makeAuthority({ project: id, hostname, expires: Date.now() + days * day })).cert;

/** What becomes of one command that would change something, whatever it says about it. */
interface Fault {
  readonly reach: Reach;
  readonly says: "the truth" | "done" | "refused" | "nothing";
  readonly stops: "no" | "before" | "after";
}
/** An answer to a question that kalfa can't read. */
type Blind = "did not run" | "another error" | "cut short" | "nothing at all";

/** One person's Mac, whose keychain and Ledger stay while kalfa starts again and again. */
const mac = Effect.fnUntraced(function* (options: {
  readonly ca: string;
  readonly host?: string;
  readonly name?: string;
  readonly keychain?: Keychain;
  readonly place?: Parameters<typeof pageTrust>[0]["place"];
  /** What this Mac says when a person has no trust settings. */
  readonly none?: string;
}) {
  const ledger = yield* Ledger.pipe(Effect.provide(Memory.layer()));
  const keychain: Keychain = options.keychain ?? { certificates: [], settings: {} };
  const file = {
    now: ProjectFile.make({
      version: 1,
      name: options.name ?? "tea-fabrika",
      project,
      address: `wss://${options.host ?? "mini.local"}:8443/`,
      ca: options.ca,
    }),
  };
  const world: {
    fault: (n: number) => Fault | undefined;
    blind: (args: readonly string[]) => Blind | undefined;
  } = { fault: () => undefined, blind: () => undefined };
  /** Each command, and the rows that were saved when it ran. */
  const calls: { readonly args: readonly string[]; readonly rows: readonly unknown[] }[] = [];
  const rows = Stream.runCollect(ledger.read("os/page-trust", Revision.make(0))).pipe(Effect.orDie);
  const run: Security = (args, given) =>
    Effect.gen(function* () {
      const same = calls.filter((call) => changes(call.args) === changes(args)).length;
      calls.push({ args, rows: (yield* rows).map(({ body }) => body) });
      const text = typeof given === "object" ? given.text : undefined;
      if (!changes(args)) {
        const blind = world.blind(args);
        const seen = security(keychain, path, args, undefined, "all", options.none);
        if (blind === undefined) return seen;
        if (blind === "did not run") return { code: undefined, out: "", error: "" };
        if (blind === "another error")
          return { code: 50, out: "", error: "The specified keychain could not be found.\n" };
        const cut = (from: string | undefined) =>
          blind === "cut short" ? (from ?? "").slice(0, -20) || "?" : "?";
        return args[0] === "find-certificate"
          ? { ...seen, code: 0, out: cut(seen.out) }
          : { ...seen, code: 0, file: blind === "cut short" ? cut(seen.file) : "" };
      }
      const fault = world.fault(same);
      if (fault?.stops === "before") return yield* Effect.die(new Error("stopped"));
      const truth = security(keychain, path, args, text, fault?.reach);
      if (fault?.stops === "after") return yield* Effect.die(new Error("stopped"));
      if (!fault || fault.says === "the truth") return truth;
      return {
        code: fault.says === "done" ? 0 : fault.says === "refused" ? 1 : undefined,
        out: "",
        error: "",
      };
    });
  /** Kalfa, started again. */
  const start = () => {
    const said: string[] = [];
    const page = pageTrust({
      ledger,
      security: run,
      keychain: path,
      place: options.place ?? "at the Mac",
      file: Effect.sync(() => file.now),
      say: (line) => Effect.sync(() => void said.push(line)),
    });
    return { ...page, said };
  };
  /** What there is of a certificate, by the keychain itself. */
  const real = (pem: string) => {
    const [certificate, setting] = [
      keychain.certificates.includes(pem),
      keychain.settings[sha1(pem)],
    ];
    const trusts = Object.values(kinds).some(({ xml, trusts }) => trusts && xml === setting);
    return { certificate, setting: setting !== undefined, trusted: certificate && trusts };
  };
  return { ledger, keychain, file, world, calls, rows, start, real };
});
const none = { certificate: false, setting: false, trusted: false };
const acted = <A extends { readonly args: readonly string[] }>(calls: readonly A[]) =>
  calls.filter(({ args }) => changes(args));

const months =
  "January February March April May June July August September October November December".split(
    " ",
  );
/** The day a certificate itself ends, in this machine's time zone. */
const ends = (pem: string) => {
  const date = new X509Certificate(pem).validToDate;
  return `${date.getDate()} ${months[date.getMonth()]} ${date.getFullYear()}`;
};

// Plants: ask macOS before the question; take any answer for a yes; show the setting and not the certificate's own date.
it.effect.prop(
  "A6 the person sees the name, for whom and the certificate's own last day before anything changes, and only their yes changes it",
  {
    host: hosts,
    name: Arbitrary.schema(ProjectFile.fields.name),
    days: int(1, 5000),
    typed: Arbitrary.schema(
      Schema.Union([
        Schema.Literals(["yes", " yes ", "y", "YES", "yes please", "no", "", "trust", "passkey"]),
        Schema.String,
      ]),
    ),
    ended: oneOf("no", "no", "the input ended"),
  },
  ({ host, name, days, typed, ended }) =>
    Effect.gen(function* () {
      const ca = yield* Effect.promise(() => made(host, days));
      const m = yield* mac({ ca, host, name });
      const k = m.start();
      yield* k.trust;
      const shown = host.toLowerCase();
      expect(k.said).toEqual([
        `Trust ${name}'s page on this Mac?`,
        `Your browser will open https://${shown} without a warning. It covers that name only, for you only.`,
        `It lasts until ${ends(ca)}.`,
        "Your Mac asks for your password. Undo it any time with kalfa trust stop.",
        "Type yes to go on. Anything else changes nothing.",
      ]);
      expect(k.asking()).toBe(true);
      expect(acted(m.calls)).toEqual([]);
      expect(yield* m.rows).toEqual([]);
      if (ended !== "no") return;
      const agreed = typed.trim() === "yes";
      expect(yield* k.answer(typed)).toBe(agreed);
      expect(k.asking()).toBe(false);
      expect(k.said.slice(5)).toEqual([
        agreed ? `this Mac trusts ${name}'s page` : "nothing changed",
      ]);
      expect(acted(m.calls)).toHaveLength(agreed ? 1 : 0);
      expect(m.real(ca)).toEqual(
        agreed ? { certificate: true, setting: true, trusted: true } : none,
      );
      expect(yield* k.trusted).toBe(agreed);
      // A yes that comes with no question open is no yes.
      const before = m.calls.length;
      if (!agreed) {
        expect(yield* k.answer("yes")).toBe(false);
        expect(m.calls).toHaveLength(before);
      }
    }),
  many,
);

const others = Arbitrary.array(
  Arbitrary.all({
    /** Another authority of the very same project has the same common name. */
    of: oneOf("this project", "another project"),
    certificate: Arbitrary.schema(Schema.Boolean),
    setting: oneOf("none", ...Object.keys(kinds)),
  }),
  { minLength: 0, maxLength: 4 },
);

// Plants: delete by the common name; remove all trust settings.
it.effect.prop(
  "A7 trust and stop add and take out exactly this certificate, whatever else the person keeps, also under the same name",
  { others },
  ({ others }) =>
    Effect.gen(function* () {
      const keychain: Keychain = { certificates: [], settings: {} };
      for (const { of, certificate, setting } of others) {
        const pem = yield* Effect.promise(() =>
          made("mini.local", 700, of === "this project" ? project : "another"),
        );
        if (certificate) keychain.certificates.push(pem);
        if (setting !== "none") keychain.settings[sha1(pem)] = kinds[setting]!.xml;
      }
      const before = structuredClone(keychain);
      const ca = yield* Effect.promise(() => made("mini.local"));
      const m = yield* mac({ ca, keychain });
      const k = m.start();
      expect(yield* k.trusted).toBe(false);
      yield* k.stop;
      expect(k.said).toEqual(["nothing changed"]);
      expect(acted(m.calls)).toEqual([]);
      yield* k.trust;
      yield* k.answer("yes");
      expect(keychain).toEqual({
        certificates: [...before.certificates, ca],
        settings: { ...before.settings, [sha1(ca)]: yes },
      });
      expect(yield* k.trusted).toBe(true);
      yield* k.trust;
      expect(k.said.at(-1)).toBe("this Mac already trusts tea-fabrika's page");
      expect(k.asking()).toBe(false);
      yield* k.stop;
      expect(k.said.at(-1)).toBe(
        "this Mac no longer trusts tea-fabrika's page · approvals here won't open",
      );
      expect(keychain).toEqual(before);
      expect(yield* k.trusted).toBe(false);
    }),
  many,
);

const step = Arbitrary.all({
  does: oneOf("trust", "trust", "stop", "stop", "the project replaces its authority"),
  /** Which of its commands goes wrong. */
  at: Arbitrary.schema(Schema.Literals([0, 0, 0, 1, 1, 2])),
  reach: oneOf("all", "certificate only", "setting only", "none"),
  says: oneOf("the truth", "done", "refused", "nothing"),
  stops: oneOf("no", "no", "before", "after"),
  fine: Arbitrary.schema(Schema.Boolean),
});

// Plants: save the row after asking; believe the exit code; look for the project's own certificate alone when stopping;
// leave the half of a refused password; say nothing about a stop that was cut.
it.effect.prop(
  "A8 however a run is cut, fails or lies, the next one says what is true, and stop finds everything that kalfa added",
  { steps: Arbitrary.array(step, { minLength: 1, maxLength: 5 }) },
  ({ steps }) =>
    Effect.gen(function* () {
      const offered = [yield* Effect.promise(() => made("mini.local"))];
      const m = yield* mac({ ca: offered[0]! });
      /** Each thing kalfa may say at the end, against the keychain itself. */
      const honest = (line: string | undefined, before: ReturnType<typeof m.real>) => {
        const ca = m.file.now.ca;
        const all = offered.map(m.real);
        const now = m.real(ca);
        if (line === words.trusts("tea-fabrika") || line === words.already("tea-fabrika"))
          return expect(now.trusted, line).toBe(true);
        if (line === words.stopped("tea-fabrika")) return expect(all).toEqual(all.map(() => none));
        if (line === words.nothing) return expect(now, line).toEqual(before);
        if (line === words.still)
          return expect(
            all.some(({ trusted, setting }) => trusted || setting),
            line,
          ).toBe(true);
        if (line === words.leftover) {
          expect(
            all.some(({ certificate }) => certificate),
            line,
          ).toBe(true);
          return expect(
            all.some(({ trusted }) => trusted),
            line,
          ).toBe(false);
        }
        return expect.fail("no true line: " + String(line));
      };
      let open = false;
      for (const { does, at, fine, ...fault } of steps) {
        if (does === "the project replaces its authority") {
          offered.push(yield* Effect.promise(() => made("mini.local")));
          m.file.now = { ...m.file.now, ca: offered.at(-1)! };
          continue;
        }
        const first = acted(m.calls).length;
        m.world.fault = (n) => (!fine && n - first === at ? fault : undefined);
        const k = m.start();
        const before = m.real(m.file.now.ca);
        const ran = yield* Effect.exit(
          does === "stop"
            ? k.stop
            : Effect.andThen(
                k.trust,
                Effect.suspend(() => (k.asking() ? k.answer("yes") : Effect.void)),
              ),
        );
        m.world.fault = () => undefined;
        for (const { args, rows } of acted(m.calls).slice(first))
          expect(rows, "saved before macOS is asked").toContainEqual(
            args[0] === "add-trusted-cert"
              ? { _tag: "asked", certificate: m.file.now.ca }
              : does === "stop"
                ? { _tag: "stopping" }
                : { _tag: "asked", certificate: m.file.now.ca },
          );
        if (Exit.isSuccess(ran)) honest(k.said.at(-1), before);
        expect(yield* k.trusted).toBe(m.real(m.file.now.ca).trusted);
        // What the person wants now: a stop counts from its first command until it said that it is done, and a later
        // yes takes it back.
        if (does === "trust") open = false;
        else if (k.said.at(-1) === words.stopped("tea-fabrika")) open = false;
        else if (acted(m.calls).length > first) open = true;
        // The next start speaks of a stop that was cut or refused, and of nothing else.
        const next = m.start();
        yield* next.report;
        const left = offered.map(m.real).some((one) => one.certificate || one.setting);
        expect(next.said).toHaveLength(open && left ? 1 : 0);
        if (next.said.length) honest(next.said[0], before);
      }
      const last = m.start();
      yield* last.stop;
      expect(m.keychain).toEqual({ certificates: [], settings: {} });
      yield* last.trust;
      expect(yield* last.answer("yes")).toBe(true);
      expect(m.real(m.file.now.ca).trusted).toBe(true);
      yield* last.stop;
      expect(last.said.at(-1)).toBe(words.stopped("tea-fabrika"));
      expect(m.keychain).toEqual({ certificates: [], settings: {} });
      yield* last.stop;
      expect(last.said.at(-1)).toBe("nothing changed");
      const next = m.start();
      yield* next.report;
      expect(next.said).toEqual([]);
    }),
  { arbitrary: { runs: runsFor({ fast: 120, full: 1000 }) } },
);

// Plant: leave the certificate of a refused password in the keychain.
it.effect.prop(
  "A8 a refused password takes out what the run added, and says so when it can't",
  {
    reach: oneOf("certificate only", "setting only", "none"),
    cleans: Arbitrary.schema(Schema.Boolean),
  },
  ({ reach, cleans }) =>
    Effect.gen(function* () {
      const ca = yield* Effect.promise(() => made("mini.local"));
      const m = yield* mac({ ca });
      m.world.fault = (n) =>
        n === 0
          ? { reach, says: "the truth", stops: "no" }
          : cleans
            ? undefined
            : { reach: "none", says: "done", stops: "no" };
      const k = m.start();
      yield* k.trust;
      expect(yield* k.answer("yes")).toBe(false);
      const clean = cleans || reach === "none";
      expect(k.said.at(-1)).toBe(
        clean
          ? "nothing changed"
          : reach === "certificate only"
            ? "not trusted, but its certificate is still in your keychain · run kalfa trust stop"
            : "still trusted · run kalfa trust stop again",
      );
      if (clean) expect(m.keychain).toEqual({ certificates: [], settings: {} });
    }),
  few,
);

// Plants, one each: take every setting for a yes; look at the certificate alone; at the setting alone.
it.effect("A8 vector: only a certificate and a yes for the web together are trust", () =>
  Effect.gen(function* () {
    const ca = yield* Effect.promise(() => made("mini.local"));
    for (const [kind, { xml, trusts }] of Object.entries(kinds))
      for (const certificate of [true, false]) {
        const m = yield* mac({
          ca,
          keychain: { certificates: certificate ? [ca] : [], settings: { [sha1(ca)]: xml } },
        });
        const k = m.start();
        expect(yield* k.trusted, kind).toBe(trusts && certificate);
        yield* k.stop;
        expect(m.real(ca), kind).toEqual(none);
      }
    const m = yield* mac({ ca, keychain: { certificates: [ca], settings: {} } });
    expect(yield* m.start().trusted).toBe(false);
  }),
);

// Plants: say that a stop worked without another look; remove no setting that is left without its certificate.
it.effect.prop(
  "A8 a stop that macOS refuses each time says what is left, and so does the next start",
  { reach: oneOf("certificate only", "setting only", "none"), says: oneOf("done", "refused") },
  ({ reach, says }) =>
    Effect.gen(function* () {
      const ca = yield* Effect.promise(() => made("mini.local"));
      const m = yield* mac({ ca });
      const k = m.start();
      yield* k.trust;
      yield* k.answer("yes");
      m.world.fault = () => ({ reach, says, stops: "no" });
      yield* k.stop;
      const next = m.start();
      yield* next.report;
      const line =
        reach === "setting only"
          ? "not trusted, but its certificate is still in your keychain · run kalfa trust stop"
          : "still trusted · run kalfa trust stop again";
      expect([k.said.at(-1), ...next.said]).toEqual([line, line]);
      m.world.fault = () => undefined;
      yield* next.stop;
      expect(next.said.at(-1)).toBe(words.stopped("tea-fabrika"));
      expect(m.real(ca)).toEqual(none);
    }),
  few,
);

// Plants: take an answer kalfa can't read for a missing item; take it for a trust; stop before the question because the
// trust settings alone can't be read; leave the certificate of such a run.
it.effect.prop(
  "A8 an answer that kalfa can't read is no trust: with no list of certificates nothing changes, and with no trust settings a run leaves no certificate behind",
  {
    blind: oneOf("did not run", "another error", "cut short", "nothing at all"),
    unread: oneOf("certificates", "settings"),
    does: oneOf("trust", "answer", "stop"),
    trusted: Arbitrary.schema(Schema.Boolean),
  },
  ({ blind, unread, does, trusted }) =>
    Effect.gen(function* () {
      const ca = yield* Effect.promise(() => made("mini.local"));
      const other = yield* Effect.promise(() => made("mini.local"));
      const m = yield* mac({
        ca,
        // Something is always there to be cut short.
        keychain: { certificates: [other], settings: { [sha1(other)]: yes } },
      });
      const k = m.start();
      if (trusted) {
        yield* k.trust;
        yield* k.answer("yes");
      }
      if (does === "answer" && !trusted) yield* k.trust;
      const before = structuredClone(m.keychain);
      const changed = acted(m.calls).length;
      m.world.blind = (args) =>
        (args[0] === "find-certificate") === (unread === "certificates") ? blind : undefined;
      expect(yield* k.trusted).toBe(false);
      if (does === "answer" && trusted) return;
      const cannot = `can't tell what this Mac trusts · look in Keychain Access for "Kalfa project ${project}"`;
      if (does === "trust") {
        yield* k.trust;
        if (unread === "settings") {
          expect(k.said.at(-1)).toBe("Type yes to go on. Anything else changes nothing.");
          expect(k.said).not.toContain(cannot);
          expect(k.asking()).toBe(true);
          expect(acted(m.calls)).toHaveLength(changed);
          return;
        }
      } else if (does === "stop") yield* k.stop;
      else expect(yield* k.answer("yes")).toBe(false);
      expect(k.said.at(-1)).toBe(cannot);
      expect(k.asking()).toBe(false);
      if (unread === "certificates") {
        expect(acted(m.calls)).toHaveLength(changed);
        expect(m.keychain).toEqual(before);
      } else {
        expect(m.real(ca).certificate).toBe(false);
        expect(m.real(other)).toEqual({ certificate: true, setting: true, trusted: true });
      }
    }),
  many,
);

// Plants: say before the question that the settings can't be read; believe the exit code; say `nothing changed` of what
// kalfa could not look at; say it again at every start.
it.effect.prop(
  "A8 on a Mac in another language, whose answer for no trust settings kalfa can't read, a yes is trusted and a cancel leaves no certificate",
  {
    reach: oneOf("all", "certificate only", "none"),
    says: oneOf("the truth", "done", "refused"),
    others: Arbitrary.schema(Schema.Boolean),
  },
  ({ reach, says, others }) =>
    Effect.gen(function* () {
      const ca = yield* Effect.promise(() => made("mini.local"));
      const other = yield* Effect.promise(() => made("mini.local"));
      const keychain: Keychain = others
        ? { certificates: [other], settings: { [sha1(other)]: yes } }
        : { certificates: [], settings: {} };
      const before = structuredClone(keychain);
      const m = yield* mac({ ca, keychain, none: "Güven Ayarı bulunamadı." });
      m.world.fault = (n) => (n === 0 ? { reach, says, stops: "no" } : undefined);
      const k = m.start();
      yield* k.trust;
      expect(k.said).toHaveLength(5);
      const trusts = reach === "all";
      expect(yield* k.answer("yes")).toBe(trusts);
      const cannot = words.cannotTell("Kalfa project " + project);
      expect(k.said.at(-1)).toBe(
        trusts ? words.trusts("tea-fabrika") : others ? "nothing changed" : cannot,
      );
      expect(m.real(ca).trusted).toBe(trusts);
      if (!trusts) expect(keychain).toEqual(before);
      yield* k.stop;
      expect(keychain).toEqual(before);
      if (trusts) expect(k.said.at(-1)).toBe(others ? words.stopped("tea-fabrika") : cannot);
      // No certificate is left, so the next start has nothing to tell.
      const next = m.start();
      yield* next.report;
      expect(next.said).toEqual([]);
    }),
  many,
);

// Plant: say nothing at a start that can't read the keychain.
it.effect.prop(
  "A8 the start after a cut stop says so when kalfa can't read what is left",
  {
    blind: oneOf("did not run", "another error", "cut short", "nothing at all"),
    unread: oneOf("certificates", "settings"),
    cut: Arbitrary.schema(Schema.Boolean),
  },
  ({ blind, unread, cut }) =>
    Effect.gen(function* () {
      const ca = yield* Effect.promise(() => made("mini.local"));
      const m = yield* mac({ ca });
      const k = m.start();
      yield* k.trust;
      yield* k.answer("yes");
      if (cut) {
        m.world.fault = () => ({ reach: "none", says: "nothing", stops: "before" });
        expect(Exit.isSuccess(yield* Effect.exit(k.stop))).toBe(false);
      }
      m.world.blind = (args) =>
        (args[0] === "find-certificate") === (unread === "certificates") ? blind : undefined;
      const next = m.start();
      yield* next.report;
      expect(next.said).toEqual(cut ? [words.cannotTell("Kalfa project " + project)] : []);
    }),
  few,
);

// Plant: leave the cut stop open when the person trusts again.
it.effect.prop(
  "A8 a person who trusts again after a cut stop hears nothing more of that stop",
  { stops: oneOf("before", "no"), says: oneOf("the truth", "done", "nothing") },
  ({ stops, says }) =>
    Effect.gen(function* () {
      const ca = yield* Effect.promise(() => made("mini.local"));
      const m = yield* mac({ ca });
      const k = m.start();
      yield* k.trust;
      yield* k.answer("yes");
      m.world.fault = () => ({ reach: "none", says, stops });
      yield* Effect.exit(k.stop);
      m.world.fault = () => undefined;
      const cut = m.start();
      yield* cut.report;
      expect(cut.said).toEqual([words.still]);
      yield* cut.trust;
      expect(cut.said.at(-1)).toBe(words.already("tea-fabrika"));
      const next = m.start();
      yield* next.report;
      expect(next.said).toEqual([]);
      yield* next.stop;
      expect(m.real(ca)).toEqual(none);
    }),
  few,
);

// Plant: ask without looking at the certificate's own dates.
it.effect.prop(
  "A6 an authority that has ended is never offered",
  { days: int(-5000, 0) },
  ({ days }) =>
    Effect.gen(function* () {
      const ca = yield* Effect.promise(() => made("mini.local", days));
      const m = yield* mac({ ca });
      const k = m.start();
      expect((yield* Effect.flip(k.trust)).reason).toBe("file");
      expect(k.said).toEqual([]);
      expect(k.asking()).toBe(false);
      expect(yield* k.answer("yes")).toBe(false);
      expect(acted(m.calls)).toEqual([]);
      expect(yield* m.rows).toEqual([]);
    }),
  few,
);

// Plants: skip the check of the limit; ask over SSH; ask away from a Mac.
it.effect.prop(
  "A4 an authority that could vouch for more is never offered, and neither is any where macOS can't ask for the password",
  {
    how: oneOf("an old home", "another name", "another project", ...wrongs),
    place: oneOf("at the Mac", "over SSH", "not a Mac"),
  },
  ({ how, place }) =>
    Effect.gen(function* () {
      const good = yield* Effect.promise(() => made("mini.local"));
      const ca = yield* Effect.promise(async () =>
        how === "an old home"
          ? (await earlier(project)).cert
          : how === "another name" || how === "another project"
            ? made(how === "another name" ? "other.local" : "mini.local", 728, how)
            : remade(good, "mini.local", how),
      );
      const wide = yield* mac({ ca, place });
      const k = wide.start();
      yield* k.trust;
      expect(k.said).toEqual([
        how === "an old home"
          ? "this home has no approval page · set up again in a new, empty home"
          : "this project's certificate could vouch for more than its page · nothing changed",
      ]);
      expect(k.asking()).toBe(false);
      expect(wide.calls).toEqual([]);
      if (place === "at the Mac") return;

      const keychain = { certificates: [good], settings: {} };
      const m = yield* mac({ ca: good, place, keychain });
      const far = m.start();
      yield* far.trust;
      yield* far.stop;
      yield* far.report;
      const line =
        place === "over SSH"
          ? "your Mac can't ask for your password here · run this at the laptop itself"
          : "kalfa can change this only on a Mac · nothing changed";
      expect(far.said).toEqual([line, line]);
      expect(acted(m.calls)).toEqual([]);
      expect(yield* m.rows).toEqual([]);
    }),
  many,
);
