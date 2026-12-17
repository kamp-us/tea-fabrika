// fabrika/, ticket 887, P21 slice 1. Each plant named here runs after Menu.ts exists.
import { arbGuidedSequence, foldEvents, propertyInvariant, propertyTrace } from "@demlik/tea/pbt";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Function from "effect/Function";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as fc from "fast-check";

import * as Declarations from "../settings/Declarations.ts";
import * as Test from "./Menu.test-support.ts";
import * as Menu from "./Menu.ts";
import { PersonCheck } from "./PersonCheck.ts";
import * as PersonCheckTest from "./PersonCheckTest.ts";

const options = (numRuns: number) => ({ seed: Test.seed, numRuns });

const signed = (cmds: ReadonlyArray<Test.Command>) =>
  Arr.filter(
    cmds,
    (c): c is Extract<Test.Command, { _tag: "sign_grant" | "sign_revoke" }> =>
      c._tag === "sign_grant" || c._tag === "sign_revoke",
  );

const waiting = (s: Test.Model) =>
  Arr.filter(
    Menu.view(s),
    (i): i is Extract<typeof Menu.Item.Type, { _tag: "waiting" }> => i._tag === "waiting",
  );

const safe = (s: string) => Str.replace(/[\p{Cc}\p{Cf}]/gu, "")(s);

// pinned: amendment A-Lint uses the existing brain-line text cap, in UTF-16 code units.
const labelLimit = 256;

const displayed = (raw: string) => {
  const cut = Str.slice(0, labelLimit)(safe(raw));

  return /[\uD800-\uDBFF]$/.test(cut) ? Str.slice(0, -1)(cut) : cut;
};

const hasLabel = (words: string, raw: string) => {
  const clean = safe(raw);
  const shown = displayed(raw);
  const next = Str.codePointAt(clean, shown.length);

  return (
    !/[\uD800-\uDFFF]/u.test(words) &&
    Str.includes(shown)(words) &&
    (Option.isNone(next) || !Str.includes(shown + String.fromCodePoint(next.value))(words))
  );
};

const hasCode = (words: string, code: string) =>
  Function.pipe(words, Str.replace(/\s/g, ""), Str.includes(code));

// After build: sign on approve, approve on Enter, or accept a checked reply with the wrong cmd.
it("L1: signatures follow the matching check; no check failure or Enter writes", () => {
  propertyTrace(
    Test.machine,
    Test.ctx,
    Test.walks,
    (steps, _final, initCmds) => {
      if (signed(initCmds).length > 0) {
        return "init signed without a checked person";
      }

      const pending = new Set(Arr.flatMap(initCmds, (c) => (c._tag === "check" ? [c.cmd] : [])));

      for (const { prev, msg, next, cmds } of steps) {
        if (msg._tag === "enter" && (!Test.same(prev, next) || cmds.length > 0)) {
          return "Enter acted";
        }

        if (msg._tag === "not_checked") {
          const stale = prev._tag !== "checking" || msg.cmd !== prev.cmd;

          if (cmds.length > 0 || (stale ? !Test.same(prev, next) : next._tag !== "idle")) {
            return "a failed check acted";
          }
        }

        if (
          msg._tag === "checked" &&
          (prev._tag !== "checking" || msg.cmd !== prev.cmd) &&
          (!Test.same(prev, next) || cmds.length > 0)
        ) {
          return "a stale check acted";
        }

        // Live-pass grants are checked separately by L6. A rows message can never revoke.
        const writes = Arr.filter(
          signed(cmds),
          (c) => msg._tag !== "rows" || c._tag === "sign_revoke",
        );

        if (
          writes.length > 0 &&
          !(
            msg._tag === "checked" &&
            prev._tag === "checking" &&
            msg.cmd === prev.cmd &&
            pending.has(msg.cmd) &&
            writes.length === 1 &&
            next._tag === "idle"
          )
        ) {
          return "a signature had no matching check command";
        }

        if (msg._tag === "checked" || msg._tag === "not_checked") {
          pending.delete(msg.cmd);
        }

        for (const command of cmds) {
          if (command._tag === "check") {
            pending.add(command.cmd);
          }
        }
      }

      return true;
    },
    options(300),
  );
});

// After build: look up the current row instead of act.shown; erase approve/remove's distinction.
it("L2: the signature keeps the clicked row, capabilities and act across later row changes", () => {
  propertyInvariant(
    Test.machine,
    Test.ctx,
    Test.walks,
    ({ prev, msg, next, cmds }) => {
      if (prev._tag === "idle" && (msg._tag === "approve" || msg._tag === "remove")) {
        const shown =
          msg._tag === "approve"
            ? Option.getOrUndefined(Arr.findFirst(prev.rows, (r) => r.key === msg.key))
            : Option.getOrUndefined(
                Arr.findFirst(prev.clients, (c) => c.key === msg.key && !c.own),
              );

        return (
          shown === undefined ||
          (next._tag === "checking" &&
            next.act._tag === msg._tag &&
            next.act.key === shown.key &&
            cmds.length === 1 &&
            cmds[0]?._tag === "check" &&
            cmds[0].cmd === msg.cmd &&
            next.cmd === msg.cmd &&
            Test.same(next.act.shown, shown)) ||
          "click did not capture its row"
        );
      }

      if (prev._tag !== "checking") {
        return true;
      }

      if (msg._tag === "rows" || msg._tag === "clients") {
        return (
          (next._tag === "checking" && Test.same(next.act, prev.act) && next.cmd === prev.cmd) ||
          "news replaced the clicked row"
        );
      }

      if (msg._tag !== "checked" || msg.cmd !== prev.cmd) {
        return true;
      }

      const [command] = signed(cmds);
      const act = prev.act;

      if (act._tag === "approve") {
        return (
          (signed(cmds).length === 1 &&
            command?._tag === "sign_grant" &&
            command.key === act.key &&
            command.as === act.as &&
            Test.same(command.saw, {
              code: act.shown.code,
              label: act.shown.label,
              location: act.shown.location,
              method: "compare",
              check: msg.check,
              has: act.shown.has,
            })) ||
          "grant did not sign the clicked row"
        );
      }

      return (
        (signed(cmds).length === 1 &&
          command?._tag === "sign_revoke" &&
          command.key === act.key &&
          command.saw.label === act.shown.label &&
          command.saw.location === act.shown.location &&
          command.saw.check === msg.check) ||
        "remove did not sign the clicked client"
      );
    },
    options(300),
  );
});

// After build: ask for a finger on Deny, or repeat a waiting item once per tab.
it("L3: Deny writes once without a finger in both states, and tabs share one waiting item", () => {
  propertyInvariant(
    Test.machine,
    Test.ctx,
    Test.walks,
    ({ prev, msg, next, cmds }) => {
      const items = waiting(next);

      if (
        new Set(Arr.map(items, (i) => i.key)).size !== items.length ||
        Arr.some(next.rows, (r) => Arr.filter(items, (i) => i.key === r.key).length !== 1)
      ) {
        return "tabs split a waiting key into multiple items";
      }

      if (msg._tag !== "deny") {
        return true;
      }

      const row = Option.getOrUndefined(Arr.findFirst(prev.rows, (r) => r.key === msg.key));

      if (row === undefined) {
        return cmds.length === 0 || "an unknown row was denied";
      }

      const [command] = cmds;

      return (
        (cmds.length === 1 &&
          command?._tag === "deny" &&
          command.key === row.key &&
          Test.same(command.saw, {
            code: row.code,
            label: row.label,
            location: row.location,
            has: row.has,
            method: "compare",
            check: "none",
          }) &&
          (prev._tag !== "checking" ||
            (next._tag === "checking" && Test.same(next.act, prev.act)))) ||
        "Deny asked for a check or lost the pending act"
      );
    },
    options(200),
  );
});

// After build: offer Remove on own, or let an own key reach check.
it("L4: the app's own client stays visible and cannot be removed", () => {
  propertyInvariant(
    Test.machine,
    Test.ctx,
    Test.walks,
    ({ prev, msg, next, cmds }) => {
      for (const own of Arr.filter(next.clients, (c) => c.own)) {
        const item = Option.getOrUndefined(
          Arr.findFirst(Menu.view(next), (i) => i._tag === "client" && i.key === own.key),
        );

        if (item?._tag !== "client" || item.removable) {
          return "the own client is missing or removable";
        }
      }

      return (
        msg._tag !== "remove" ||
        !Arr.some(prev.clients, (c) => c.own && c.key === msg.key) ||
        (cmds.length === 0 && Test.same(prev, next)) ||
        "Remove acted on the own client"
      );
    },
    options(200),
  );
});

// After build: issue a second check or replace the first act while a check waits.
it("L5: one pending check blocks a second click and marks other rows busy in words", () => {
  propertyInvariant(
    Test.machine,
    Test.ctx,
    Test.walks,
    ({ prev, msg, next, cmds }) => {
      if (prev._tag === "checking" && (msg._tag === "approve" || msg._tag === "remove")) {
        return (
          (cmds.length === 0 && Test.same(prev, next)) || "a second click replaced the pending act"
        );
      }

      if (next._tag === "checking") {
        return (
          Arr.every(
            Menu.view(next),
            (i) =>
              (i._tag !== "waiting" && i._tag !== "client") ||
              i.key === next.act.key ||
              (i.busy && /busy|checking|waiting|in progress/i.test(i.words)),
          ) || "a second row does not explain that a check is pending"
        );
      }

      return true;
    },
    options(200),
  );
});

// After build: reuse a pass, ignore until, or trust a digest that came only from rows.
it("L6: only a matching opened reply creates a pass, live passes sign once, expired passes are ordinary rows", () => {
  propertyTrace(
    Test.machine,
    Test.ctx,
    Test.walks,
    (steps) => {
      const pending = new Set<string>();
      const passes = new Map<string, number>();

      for (const { msg, next, cmds } of steps) {
        if (msg._tag === "opened" && pending.delete(msg.cmd)) {
          passes.set(msg.digest, msg.at + Test.ttl);
        }

        if (msg._tag === "rows") {
          for (const [digest, until] of passes) {
            if (until <= msg.at) {
              passes.delete(digest);
            }
          }

          const expected: Array<{ key: string; as: Test.Row["as"]; saw: unknown }> = [];

          for (const row of msg.rows) {
            if (row.pass !== null && passes.has(row.pass)) {
              passes.delete(row.pass);
              expected.push({
                key: row.key,
                as: row.as,
                saw: {
                  code: row.code,
                  label: row.label,
                  location: row.location,
                  has: row.has,
                  method: "link",
                  check: "none",
                },
              });
            }
          }

          const actual = Arr.flatMap(cmds, (c) =>
            c._tag === "sign_grant" ? [{ key: c.key, as: c.as, saw: c.saw }] : [],
          );

          if (!Test.same(actual, expected) || Arr.some(cmds, (c) => c._tag === "check")) {
            return "a missing, spent or expired pass signed, or a live pass asked for a finger";
          }

          for (const row of Arr.filter(
            msg.rows,
            (r) => !Arr.some(expected, (e) => e.key === r.key),
          )) {
            if (!Arr.some(waiting(next), (i) => i.key === row.key)) {
              return "a normal row disappeared after a spent, expired or unknown digest";
            }
          }
        }

        for (const command of cmds) {
          if (command._tag === "open") {
            pending.add(command.cmd);
          }
        }

        if (
          !Test.same(
            Arr.map([...next.passes], (p) => [p.digest, p.until]).sort(),
            [...passes].sort(),
          )
        ) {
          return "the model holds a pass without a matching pending open";
        }
      }

      return true;
    },
    options(300),
  );
});

// After build: spread opened's secret into a pass, an item's words, and a Cmd, one output per plant.
it.effect.prop(
  "L7 [secrets]: the encoded model, every item and every Cmd keep only link digests",
  {
    text: Schema.String.check(Schema.isMinLength(16), Schema.isMaxLength(64)),
    bytes: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }))).check(
      Schema.isMinLength(24),
      Schema.isMaxLength(48),
    ),
    draw: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xfffffff })),
  },
  ({ text, bytes, draw }) =>
    Effect.gen(function* () {
      const secret = `made-up-link-secret:${text}:${Arr.join(
        Arr.map(bytes, (b) => Str.padStart(2, "0")(b.toString(16))),
        "",
      )}`;

      const raw = new TextEncoder().encode(secret);
      const digest = yield* Digest.Digest;
      const hash = yield* digest.digestHex(Digest.sha256, raw);

      const flows = Test.walks.map((messages) =>
        Arr.map(messages, (msg) =>
          Match.value(msg).pipe(
            Match.discriminator("_tag")("opened", (opened) => ({
              ...opened,
              digest: hash,
              secret,
              bytes: Array.from(raw),
            })),
            Match.discriminator("_tag")("rows", (rows) => ({
              ...rows,
              rows: Arr.map(rows.rows, (r) => ({ ...r, pass: r.pass === null ? null : hash })),
            })),
            Match.orElse(() => msg),
          ),
        ),
      );

      propertyTrace(
        Test.machine,
        Test.ctx,
        flows,
        (steps, final, initCmds) => {
          const outputs = [
            Test.encoded(final),
            JSON.stringify(initCmds),
            ...Arr.flatMap(steps, ({ next, cmds }) => [
              Test.encoded(next),
              JSON.stringify(Menu.view(next)),
              JSON.stringify(cmds),
            ]),
          ];

          const forms = [
            secret,
            Str.slice(1, -1)(JSON.stringify(secret)),
            encodeURIComponent(secret),
            JSON.stringify(Array.from(raw)),
          ];

          return (
            Arr.every(outputs, (output) =>
              Arr.every(forms, (form) => !Str.includes(form)(output)),
            ) || "a link secret escaped its driver"
          );
        },
        { seed: Test.seed + draw, numRuns: 1 },
      );
    }).pipe(Effect.provide(Digest.layerWebCrypto)),
  { arbitrary: { seed: Test.seed, runs: 200 } },
);

// After build: read a clock in view, drop empty, duplicate keys, or rely on color for state.
it("L8: equal models give ordered unique items, empty is explicit, and state is in words", () => {
  propertyTrace(
    Test.machine,
    Test.ctx,
    Test.walks,
    (steps, final) => {
      for (const state of [
        Test.machine.init(null, Test.ctx)[0],
        ...Arr.map(steps, (s) => s.next),
        final,
      ]) {
        const items = Menu.view(state);
        const clone = Schema.decodeSync(Test.modelJson)(Test.encoded(state));

        if (!Test.same(items, Menu.view(clone)) || !Test.same(items, Menu.view(state))) {
          return "equal models rendered differently";
        }

        const rank = { status: 0, empty: 1, waiting: 1, client: 2, action: 3 };

        const keys = Arr.map(items, (i) =>
          i._tag === "action"
            ? `action:${i.id}`
            : i._tag === "waiting" || i._tag === "client"
              ? i.key
              : i._tag,
        );

        if (
          new Set(keys).size !== keys.length ||
          Arr.some(items, (i, n) => n > 0 && rank[i._tag] < rank[items[n - 1]!._tag])
        ) {
          return "items are duplicated or out of their fixed category order";
        }

        if (
          Arr.filter(items, (i) => i._tag === "empty").length !==
          (state.rows.length === 0 && state.clients.length === 0 ? 1 : 0)
        ) {
          return "empty was not explicit";
        }

        if (Arr.some(items, (i) => Str.trim(i.words).length === 0)) {
          return "an item has no words";
        }

        const status = Option.getOrUndefined(Arr.findFirst(items, (i) => i._tag === "status"));

        const statusWords = {
          connecting: /connect|starting/i,
          online: /running|online|connected/i,
          lost: /lost|disconnect|offline/i,
        };

        if (status === undefined || !statusWords[state.link._tag].test(status.words)) {
          return "the link state is not in words";
        }

        for (const item of items) {
          if (item._tag === "waiting" && !/waiting/i.test(item.words)) {
            return "waiting is color only";
          }

          if (item._tag === "client" && !/let in|own|this app/i.test(item.words)) {
            return "admission is color only";
          }

          const client =
            item._tag === "client"
              ? Option.getOrUndefined(Arr.findFirst(state.clients, (c) => c.key === item.key))
              : undefined;

          if (client?.tabs._tag === "unknown" && !/unknown/i.test(item.words)) {
            return "unknown tabs were shown as a count";
          }
        }
      }

      return true;
    },
    options(200),
  );
});

// After build: interpolate the raw label, omit the cap, or cut through a surrogate pair.
it("L9: prompts and items keep the code and the safe label within the pinned 256-unit limit", () => {
  const hostile = fc.record({
    label: fc.oneof(
      fc.constant(""),
      fc
        .tuple(
          Test.label,
          fc.constantFrom("\u0000\n\t\u001b", "\u202e\u2066\u2069", "\u007f\u0085"),
          Test.label,
        )
        .map(([a, controls, b]) => `${a}${controls}${b}`),
      fc.stringMatching(/^[A-Za-z]{512,1024}$/),
      fc
        .tuple(fc.integer({ min: 253, max: 257 }), fc.constantFrom("😀", "𐐷"))
        .map(([length, pair]) => `${Str.repeat(length)("x")}${pair}tail`),
    ),
  });

  const flows = hostile.chain(({ label }) =>
    Test.walks.map((messages) =>
      Arr.map(messages, (msg) =>
        Match.value(msg).pipe(
          Match.discriminator("_tag")("rows", (rows) => ({
            ...rows,
            rows: Arr.map(rows.rows, (r) => ({ ...r, label })),
          })),
          Match.discriminator("_tag")("clients", (clients) => ({
            ...clients,
            clients: Arr.map(clients.clients, (c) => ({ ...c, label })),
          })),
          Match.orElse(() => msg),
        ),
      ),
    ),
  );

  propertyInvariant(
    Test.machine,
    Test.ctx,
    flows,
    ({ prev, next, cmds }) => {
      for (const item of Menu.view(next)) {
        if (/[\p{Cc}\p{Cf}]/u.test(item.words)) {
          return "control or bidi characters reached item words";
        }

        const shown = Match.value(item).pipe(
          Match.tag("waiting", (item) =>
            Option.getOrUndefined(Arr.findFirst(next.rows, (r) => r.key === item.key)),
          ),
          Match.tag("client", (item) =>
            Option.getOrUndefined(Arr.findFirst(next.clients, (c) => c.key === item.key)),
          ),
          Match.orElse(() => undefined),
        );

        if (shown !== undefined && !hasLabel(item.words, shown.label)) {
          return "an item lost the shown label, exceeded its limit or split a surrogate pair";
        }

        if (item._tag === "waiting") {
          const row = Option.getOrUndefined(Arr.findFirst(next.rows, (r) => r.key === item.key));

          if (row === undefined || item.code !== row.code || !hasCode(item.words, row.code)) {
            return "a waiting code was lost or replaced";
          }
        }
      }

      for (const command of cmds) {
        if (command._tag === "check") {
          if (/[\p{Cc}\p{Cf}]/u.test(command.reason)) {
            return "raw control characters reached the check prompt";
          }

          const act =
            next._tag === "checking" ? next.act : prev._tag === "checking" ? prev.act : undefined;

          if (
            act === undefined ||
            !hasLabel(command.reason, act.shown.label) ||
            (act._tag === "approve" && !hasCode(command.reason, act.shown.code))
          ) {
            return "the check prompt lost the clicked label or code";
          }
        }
      }

      return true;
    },
    options(200),
  );
});

// The test Layer is a public sibling, so later driver laws can ask without platform handles.
it.effect.prop(
  "the test PersonCheck consumes only supplied answers and fails closed when exhausted",
  {
    answers: Schema.Array(Schema.Literals(["touch", "click", "declined", "unavailable"])).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(20),
    ),
  },
  ({ answers }) =>
    Effect.gen(function* () {
      const check = yield* PersonCheck;

      for (const answer of answers) {
        const actual = yield* check.ask("generated test request").pipe(Effect.result);
        expect(actual._tag).toBe(answer === "unavailable" ? "Failure" : "Success");

        if (actual._tag === "Success") {
          expect(actual.success).toEqual(
            answer === "declined" ? { _tag: "declined" } : { _tag: "checked", check: answer },
          );
        }
      }

      const exhausted = yield* check.ask("exhausted").pipe(Effect.result);
      expect(exhausted._tag).toBe("Failure");
    }).pipe(Effect.provide(PersonCheckTest.layer(answers))),
  { arbitrary: { seed: Test.seed, runs: 100 } },
);

describe("browser link start switch", () => {
  it.prop(
    "the action is offered only when its live half is enabled",
    { enabled: Schema.Boolean },
    ({ enabled }) => {
      const machine = Menu.machine({ linkTtl: Test.ttl, browserLink: enabled });
      const initial = machine.init(null, Test.ctx)[0];
      expect(
        Arr.some(Menu.view(initial), (i) => i._tag === "action" && i.id === "open_browser"),
      ).toBe(enabled);
      const msgs: ReadonlyArray<Test.Msg> = [
        Test.Messages.cases.open_browser.make({ cmd: Test.cmdId(3) }),
      ];
      const trace = foldEvents(machine, Test.ctx, null, msgs);
      expect(
        Arr.filter(
          Arr.flatMap(trace.steps, (s) => s.cmds),
          (c) => c._tag === "open",
        ),
      ).toHaveLength(enabled ? 1 : 0);
    },
    { arbitrary: { seed: Test.seed, runs: 200 } },
  );
});

// After build: replace the supplied lifetime with a constant inside the machine.
it.effect.prop(
  "L10: the lifetime loaded through ConfigProvider reaches the menu's live-pass boundary",
  {
    lifetime: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 })),
  },
  ({ lifetime }) =>
    Effect.gen(function* () {
      const settings = yield* Declarations.all.parse(
        ConfigProvider.fromUnknown({ desktop: { "link-ttl": lifetime } }),
      );
      const machine = Menu.machine({ linkTtl: settings.desktopLinkTtl, browserLink: true });

      // fast-check: edge cases -- the guided walk draws exactly one tick before, at and after this generated lifetime.
      const flows = arbGuidedSequence(
        machine,
        Test.ctx,
        {
          outside: {
            open_browser: Test.command.map((cmd) => Test.Messages.cases.open_browser.make({ cmd })),
            rows: fc
              .record({
                at: fc.constantFrom(lifetime - 1, lifetime, lifetime + 1),
                rows: fc.array(
                  Test.row.map((r) => ({ ...r, pass: "loaded-digest" })),
                  { maxLength: 1 },
                ),
              })
              .map((fields) => Test.Messages.cases.rows.make(fields)),
          },
          answers: {
            open: {
              draw: fc.constant("loaded-digest"),
              make: (pending, digest): Test.Msg =>
                Test.Messages.cases.opened.make({ cmd: pending.cmd, digest, at: 0 }),
            },
          },
        },
        { maxLength: 60, size: "max" },
      );

      propertyTrace(
        machine,
        Test.ctx,
        flows,
        (steps) => {
          let live = false;

          for (const { msg, next, cmds } of steps) {
            if (msg._tag === "opened") {
              live = true;

              if (
                !Arr.some(next.passes, (p) => p.digest === "loaded-digest" && p.until === lifetime)
              ) {
                return "the machine replaced the loaded lifetime";
              }
            }

            if (msg._tag === "rows") {
              const count: number = live && msg.at < lifetime && msg.rows.length > 0 ? 1 : 0;

              if (Arr.filter(cmds, (c) => c._tag === "sign_grant").length !== count) {
                return "the loaded lifetime did not decide whether a pass signs";
              }

              live = live && msg.at < lifetime && count === 0;
            }
          }

          return true;
        },
        { seed: Test.seed, numRuns: 1 },
      );
    }),
  { arbitrary: { seed: Test.seed, runs: 100 } },
);
