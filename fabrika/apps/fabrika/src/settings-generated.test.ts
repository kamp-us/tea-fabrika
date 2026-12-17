// T730, P38 slice 2, fabrika/: L1 of the approved plan. Written before the build. L9 called `plant`,
// which spawns oxlint in a temp folder, which made the file `.integration.` (0584); 0591 moved L9 to a
// lint rule since deleted (ticket 2619), so the file reaches no real thing and is plain again.
//
// The shape these tests hold the app and libfabrika to:
// - The two schemas and the reference are made from the declarations alone, never from their order,
//   and a changed doc or default reaches every output that shows that declaration. None of them is
//   committed: they are made when read.
// - L9, that only the start files import the TOML adapter and only the adapter imports its parser, is
//   no longer checked: its lint rule went with ticket 2619.
import { describe, expect, it } from "@effect/vitest";
import * as Files from "@kalfa/config/Files";
import * as JsonSchema from "@kalfa/config/JsonSchema";
import * as Reference from "@kalfa/config/Reference";
import * as Declarations from "@kampus/libfabrika/settings/Declarations";
import * as Setting from "@kampus/libfabrika/settings/Fabrika";
import { Array as Arr, String as Str, Result, Schema, Record as Rec } from "effect";
import * as fc from "fast-check";

const SEED = 119120; // the shared seed (AGENTS.md), so a red run repeats

const check = { seed: SEED, numRuns: 100 };

/** The three outputs for a group. */
const outputs = <A>(group: Setting.Group<A>) => ({
  person: Files.schema(group, "person").pipe(JsonSchema.make, JsonSchema.format),
  repo: Files.schema(group, "repo").pipe(JsonSchema.make, JsonSchema.format),
  reference: Reference.markdown(group),
});

const Port = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 }));

const segment = fc.stringMatching(/^[a-z][a-z0-9]{0,5}$/);

const doc = fc.stringMatching(/^[A-Z][a-z |*_`#\n]{3,30}\.$/);

const declared = fc.uniqueArray(
  fc.record({
    table: segment,
    key: segment,
    doc,
    default: fc.integer({ min: 1, max: 65535 }),
    scope: fc.constantFrom<Setting.Scope>(["person"], ["repo"], ["person", "repo"]),
  }),
  { minLength: 1, maxLength: 5, selector: (d) => `${d.table}.${d.key}` },
);

type Declared = typeof declared extends fc.Arbitrary<infer D> ? D : never;

const grouped = (ds: Declared) =>
  Setting.group(
    Rec.fromEntries(
      Arr.map(ds, (d) => [
        `${d.table}_${d.key}`,
        Setting.make(`${d.table}.${d.key}`, {
          schema: Port,
          default: d.default,
          doc: d.doc,
          scope: d.scope,
          reload: "restart",
          since: "0.0.0",
        }),
      ]),
    ),
  );

describe("L1, the schemas and reference are deterministic", () => {
  it.prop(
    "T843 generated settings: person scope carries both rate declarations and repo scope rejects them (50 runs)",
    {
      limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 })),
      window: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100_000 })),
    },
    ({ limit, window }) => {
      expect(
        Result.isSuccess(
          Schema.decodeResult(Files.schema(Declarations.all, "person"), {
            onExcessProperty: "error",
          })({
            gateway: { limit, window },
          }),
        ),
      ).toBe(true);

      for (const gateway of [{ limit }, { window }, { limit, window }]) {
        expect(
          Result.isFailure(
            Schema.decodeResult(Files.schema(Declarations.all, "repo"), {
              onExcessProperty: "error",
            })({
              gateway,
            }),
          ),
        ).toBe(true);
      }

      const generated = outputs(Declarations.all);
      expect(generated.reference).toContain("gateway.limit");
      expect(generated.reference).toContain("gateway.window");
    },
    { arbitrary: { seed: SEED, runs: 50 } },
  );
  it("outputs ignore declaration order, and a changed doc or default reaches each output that shows it", () => {
    fc.assert(
      fc.property(
        declared.chain((ds) =>
          fc.tuple(
            fc.constant(ds),
            fc.shuffledSubarray(
              Arr.map(ds, (_, n) => n),
              { minLength: ds.length, maxLength: ds.length },
            ),
            fc.nat(ds.length - 1),
            fc.oneof(
              doc.map((d) => ({ _tag: "doc" as const, doc: d })),
              fc
                .integer({ min: 1, max: 65535 })
                .map((v) => ({ _tag: "default" as const, default: v })),
            ),
          ),
        ),
        ([ds, order, at, change]) => {
          const base = outputs(grouped(ds));
          expect(outputs(grouped(Arr.map(order, (n) => ds[n]!)))).toEqual(base);

          const before = ds[at]!;
          const after =
            change._tag === "doc"
              ? { ...before, doc: change.doc }
              : { ...before, default: change.default };
          // A doc that differs only in spacing may read the same in Markdown, so the change is in its words.
          const words = (text: string) => Str.trim(Str.replace(/\s+/g, " ")(text));
          fc.pre(
            change._tag === "doc"
              ? words(change.doc) !== words(before.doc)
              : change.default !== before.default,
          );
          const changed = outputs(grouped(Arr.map(ds, (d, n) => (n === at ? after : d))));
          expect(changed.reference).not.toBe(base.reference);
          expect(changed.person !== base.person).toBe(before.scope.includes("person"));
          expect(changed.repo !== base.repo).toBe(before.scope.includes("repo"));
        },
      ),
      check,
    );
  });
});

it.prop(
  "P21 L10: the person editor accepts desktop lifetimes and the repo editor rejects them",
  {
    lifetime: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })),
  },
  ({ lifetime }) => {
    const value = { desktop: { "link-ttl": lifetime } };
    expect(
      Result.isSuccess(
        Schema.decodeResult(Files.schema(Declarations.all, "person"), {
          onExcessProperty: "error",
        })(value),
      ),
    ).toBe(true);
    expect(
      Result.isFailure(
        Schema.decodeResult(Files.schema(Declarations.all, "repo"), {
          onExcessProperty: "error",
        })(value),
      ),
    ).toBe(true);
  },
  { arbitrary: { seed: SEED, runs: 100 } },
);
