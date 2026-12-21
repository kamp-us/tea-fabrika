import { expect, it } from "@effect/vitest";
import { Effect, Exit, Result } from "effect";
import { vi } from "vitest";

import { defectMessage, denial, failures, refusal, unavailability } from "./Errors.test-support.ts";
import { Model, Relation, RelationshipStore } from "./index.ts";
import { classFor } from "./Permission.test-support.ts";
import { answersMatch, check, fact, graphs } from "./Rules.test-support.ts";
import { endedAs, parentId, traced } from "./Spans.test-support.ts";
import { type Fact, failingStore, memory } from "./Store.test-support.ts";

const projects = Model.make("projects")
  .type("agent", {})
  .type("human", { relations: { agent: Relation.many(["agent"]) } })
  .type("project", {
    relations: {
      owner: Relation.one(["human"], { change: "transfer" }),
      admin: Relation.many(["human"], { change: "manageAdmins" }),
      freezer: Relation.many(["agent"], { change: "transfer" }),
      present: Relation.many(["human"]),
      lead: Relation.one(["human"]),
    },
    permissions: {
      manageAdmins: (r) => r.union("owner"),
      transfer: (r) => r.union("owner"),
      ask: (r) => r.union("owner", "admin", r.arrow("owner", "agent")),
      freeze: (r) => r.union("owner", r.intersection("freezer", r.arrow("owner", "agent"))),
      approve: (r) => r.intersection("owner", "present"),
    },
  });

const transfer = classFor(projects, "project", "transfer");
const ask = classFor(projects, "project", "ask");
const freeze = classFor(projects, "project", "freeze");
const approve = classFor(projects, "project", "approve");

const decision = Effect.fnUntraced(function* (
  call: ReturnType<typeof ask.check>,
  allowed: boolean,
) {
  const exit = yield* Effect.exit(call);
  if (allowed) expect(Exit.isSuccess(exit)).toBe(true);
  else expect(denial(exit)).toBeDefined();
});

it.effect.prop(
  "X2 only the owner's agents can ask, only its freezers can freeze and no agent can transfer",
  { graph: graphs },
  ({ graph: { id, subject: owner, order, noise } }) =>
    Effect.gen(function* () {
      const project = `project:${id}`;
      const admin = `human:a${id}`;
      const both = `agent:${id}`;
      const linked = `agent:l${id}`;
      const kept = `agent:k${id}`;
      const facts = order([
        fact(owner, "owner", project),
        fact(admin, "admin", project),
        fact(both, "freezer", project),
        fact(kept, "freezer", project),
        fact(linked, "freezer", `project:other${id}`),
        ...noise("admin", "project"),
      ]);
      const options = {
        contextual: order([
          fact(both, "agent", owner),
          fact(linked, "agent", owner),
          fact(kept, "agent", admin),
          ...noise("agent", "human", "agent"),
        ]),
      };
      const cases = [
        [owner, true, true, true],
        [admin, false, true, false],
        [`human:z${id}`, false, false, false],
        [both, false, true, true],
        [linked, false, true, false],
        [kept, false, false, false],
        [`agent:z${id}`, false, false, false],
      ] as const;
      const store = yield* RelationshipStore.pipe(Effect.provide(memory(projects, facts)));
      const supply = Effect.provideService(RelationshipStore, store);
      for (const [subject, transfers, asks, freezes] of cases) {
        yield* decision(transfer.check(subject, project, options), transfers).pipe(supply);
        yield* decision(ask.check(subject, project, options), asks).pipe(supply);
        yield* decision(freeze.check(subject, project, options), freezes).pipe(supply);
      }
    }),
  check,
);

const library = Model.make("library")
  .type("reader", {})
  .type("book", {
    relations: { author: Relation.many(["reader"]) },
    permissions: { edit: (r) => r.union("author") },
  })
  .type("page", {
    relations: {
      writer: Relation.many(["reader"]),
      editor: Relation.many(["reader"]),
      source: Relation.many(["book"]),
    },
    permissions: {
      either: (r) => r.union("writer", "editor"),
      both: (r) => r.intersection("writer", "editor"),
      direct: (r) => r.arrow("source", "author"),
      indirect: (r) => r.arrow("source", "edit"),
    },
  });
const pageRules = ["either", "both", "direct", "indirect"].map((permission) => ({
  permission,
  klass: classFor(library, "page", permission),
}));

it.effect.prop(
  "X3 I3 every split between kept and contextual facts matches a complete seed and the rule's truth table",
  { graph: graphs },
  ({ graph: { id, order, noise } }) =>
    Effect.gen(function* () {
      const reader = `reader:${id}`;
      const book = `book:${id}`;
      const page = `page:${id}`;
      const left = [fact(reader, "writer", page), fact(book, "source", page)];
      const right = [fact(reader, "editor", page), fact(reader, "author", book)];
      const locations = ["none", "kept", "contextual", "both"];
      for (const a of locations) {
        for (const b of locations) {
          const split = (where: string) => [
            ...(a === where || a === "both" ? left : []),
            ...(b === where || b === "both" ? right : []),
          ];
          const kept = [
            fact(`book:k${id}`, "source", page),
            ...order([...split("kept"), ...noise("writer", "page", "reader")]),
          ];
          const contextual = [
            fact(`book:c${id}`, "source", page),
            fact(`reader:c${id}`, "writer", page),
            ...order(split("contextual")),
          ];
          const all = a !== "none" && b !== "none";
          for (const complete of [true, false]) {
            const layer = memory(library, complete ? [...kept, ...contextual] : kept);
            const store = yield* RelationshipStore.pipe(Effect.provide(layer));
            const snapshot = yield* store.read;
            const options = complete ? undefined : { contextual };
            for (const { permission, klass } of pageRules) {
              const live = yield* klass
                .check(reader, page, options)
                .pipe(Effect.provideService(RelationshipStore, store), Effect.result);
              const allowed = permission === "either" ? a !== "none" || b !== "none" : all;
              answersMatch(
                klass.checkIn(snapshot, reader, page, options),
                live,
                { subject: reader, permission, object: page },
                allowed,
              );
            }
          }
        }
      }
    }),
  check,
);

it.effect.prop(
  "X4 a link or approval counts for one call and leaves the store unchanged",
  { graph: graphs },
  ({ graph: { id, subject: owner, order, noise } }) =>
    Effect.gen(function* () {
      const object = `project:${id}`;
      const agent = `agent:${id}`;
      const other = `human:o${id}`;
      const link = fact(agent, "agent", owner);
      const present = fact(owner, "present", object);
      const kept = order([
        fact(owner, "owner", object),
        fact(agent, "freezer", object),
        fact(`agent:k${id}`, "agent", owner),
        ...noise("admin", "project"),
      ]);
      const store = yield* RelationshipStore.pipe(Effect.provide(memory(projects, kept)));
      const snapshot = structuredClone((yield* store.read).index);
      const run = Effect.fnUntraced(function* (
        klass: typeof ask,
        subject: string,
        contextual: ReadonlyArray<Fact> | undefined,
        allowed: boolean,
      ) {
        const options = contextual && { contextual };
        expect(Result.isSuccess(klass.checkIn(yield* store.read, subject, object, options))).toBe(
          allowed,
        );
        for (const call of [
          klass.check(subject, object, options),
          klass.pipe(klass.guard(subject, object, options)),
        ]) {
          yield* decision(call, allowed).pipe(Effect.provideService(RelationshipStore, store));
          expect((yield* store.read).index).toEqual(snapshot);
        }
      });
      for (const klass of [ask, freeze]) {
        yield* run(klass, agent, [link], true);
        yield* run(klass, agent, undefined, false);
        yield* run(klass, agent, [], false);
      }
      for (const subject of [owner, other]) {
        yield* run(approve, subject, [fact(subject, "present", object)], subject === owner);
        yield* run(approve, subject, undefined, false);
        yield* run(approve, subject, [fact(subject, "present", `project:p${id}`)], false);
        yield* run(
          approve,
          subject,
          [subject === owner ? fact(other, "present", object) : present],
          false,
        );
      }
    }),
  check,
);

const withReads = <A>(
  store: RelationshipStore["Service"],
  program: Effect.Effect<A, never, RelationshipStore>,
) => {
  const read = vi.fn(() => store.read);
  return program.pipe(
    Effect.provideService(RelationshipStore, { ...store, read: Effect.suspend(read) }),
    Effect.map((result) => [result, read.mock.calls] as const),
  );
};

it.effect.prop(
  "X5 I4 every contextual fact must be valid before either call reads the store",
  { graph: graphs },
  ({ graph: { id, subject, order, noise } }) =>
    Effect.gen(function* () {
      const object = `project:${id}`;
      const owner = fact(subject, "owner", object);
      const other = `project:o${id}`;
      const bad: Array<readonly [Fact, string]> = [];
      for (const slot of ["subject", "object"] as const) {
        const good = fact(subject, "admin", other);
        for (const text of [`${good[slot]}#`, `unknown:${id}`]) {
          bad.push([{ ...good, [slot]: text }, `"${text}" is no reference of model projects`]);
        }
      }
      for (const name of [`unknown${id}`, "transfer"]) {
        bad.push([fact(subject, name, other), `project has no relation ${name}`]);
      }
      bad.push([
        fact(`agent:${id}`, "admin", other),
        "admin of project takes no subject of type agent",
      ]);
      const store = yield* RelationshipStore.pipe(Effect.provide(memory(projects, [owner])));
      let steps = 0;
      const fields = { object: 0, subject: 0, relation: 0 };
      const snapshot = {
        get object() {
          fields.object++;
          return object;
        },
        get subject() {
          fields.subject++;
          return subject;
        },
        get relation() {
          fields.relation++;
          return "owner";
        },
      };
      yield* transfer
        .check(subject, object, { contextual: [snapshot] })
        .pipe(Effect.provideService(RelationshipStore, store));
      expect(fields).toEqual({ object: 1, subject: 1, relation: 1 });
      for (const [invalid, message] of bad) {
        const options = { contextual: [owner, ...order(noise("admin", "project")), invalid] };
        const kept = yield* store.read;
        expect(() => transfer.checkIn(kept, subject, object, options)).toThrow(
          refusal(`contextual: ${message}`),
        );
        const step = transfer.pipe(Effect.tap(() => Effect.sync(() => ++steps)));
        for (const call of [
          transfer.check(subject, object, options),
          step.pipe(transfer.guard(subject, object, options)),
        ]) {
          const [exit, reads] = yield* withReads(store, Effect.exit(call));
          expect(defectMessage(exit)).toBe(`contextual: ${message}`);
          expect(reads).toHaveLength(0);
          expect(steps).toBe(0);
        }
      }
    }),
  check,
);

const wide = Model.make("wide")
  .type("human", {})
  .type("project", {
    relations: { owner: Relation.many(["human"]) },
  });

it.effect.prop(
  "X6 I4 one holder per object and relation across both sources, with duplicates allowed",
  { graph: graphs },
  ({ graph: { id, subject, order } }) =>
    Effect.gen(function* () {
      const object = `project:${id}`;
      const other = `project:o${id}`;
      const [first = "", second = ""] = order([`human:f${id}`, `human:h${id}`]);
      const owner = fact(first, "owner", other);
      const conflict = fact(second, "owner", other);
      const grant = fact(subject, "owner", object);
      const kept = [grant, owner, fact(first, "admin", other)];
      const store = yield* RelationshipStore.pipe(Effect.provide(memory(projects, kept)));
      const snapshot = structuredClone((yield* store.read).index);
      const valid = [
        owner,
        owner,
        grant,
        fact(second, "lead", other),
        fact(second, "admin", other),
      ];
      const message = `contextual: ${other} has two holders of owner, ${first} and ${second}`;
      for (const [contextual, count, allowed] of [
        [valid, 1, true],
        [[owner, conflict], 0, false],
        [[conflict], 1, false],
      ] as const) {
        const current = yield* store.read;
        const plain = () => transfer.checkIn(current, subject, object, { contextual });
        if (allowed) expect(Result.isSuccess(plain())).toBe(true);
        else expect(plain).toThrow(refusal(message));
        expect(current.index).toEqual(snapshot);
        for (const call of [
          transfer.check(subject, object, { contextual }),
          transfer.pipe(transfer.guard(subject, object, { contextual })),
        ]) {
          const [exit, reads] = yield* withReads(store, Effect.exit(call));
          expect(reads).toHaveLength(count);
          if (allowed) expect(Exit.isSuccess(exit)).toBe(true);
          else expect(defectMessage(exit)).toBe(message);
          expect((yield* store.read).index).toEqual(snapshot);
        }
      }
      // A store seeded under a wider model can already have a second holder.
      const exit = yield* transfer
        .check(subject, object, { contextual: [owner] })
        .pipe(Effect.provide(memory(wide, [grant, owner, conflict])), Effect.exit);
      expect(defectMessage(exit)).toBe(
        `contextual: ${other} has two holders of owner, ${second} and ${first}`,
      );
    }),
  check,
);

it.effect.prop(
  "X7 one read and one span per decision, with the original proof, denial or store failure",
  { graph: graphs },
  ({ graph: { id, subject: owner, order } }) =>
    Effect.gen(function* () {
      const object = `project:${id}`;
      const subject = `agent:${id}`;
      const fields = { subject, permission: "freeze", object };
      const facts = [fact(owner, "owner", object), fact(subject, "freezer", object)];
      const link = fact(subject, "agent", owner);
      for (const outcome of ["pass", "deny", ...failures(id)] as const) {
        const pass = outcome === "pass";
        const options = { contextual: order(outcome === "deny" ? facts : [...facts, link]) };
        const layer =
          typeof outcome === "string" ? memory(projects, []) : failingStore(outcome.failure);
        const store = yield* RelationshipStore.pipe(Effect.provide(layer));
        for (const call of ["check", "guard"]) {
          const step = freeze.pipe(Effect.withSpan("step"));
          const program =
            call === "check"
              ? freeze.check(subject, object, options)
              : step.pipe(freeze.guard(subject, object, options));
          const [{ exit, spans }, reads] = yield* withReads(
            store,
            traced(program.pipe(Effect.withSpan("outer"))),
          );
          expect(reads).toHaveLength(1);
          const runs = pass && call === "guard";
          expect(spans.map((span) => span.name)).toEqual([
            "outer",
            `permissions.${call}`,
            ...(runs ? ["step"] : []),
          ]);
          const [outer, permission, guarded] = spans;
          expect(permission && endedAs(permission)).toBe(pass ? "success" : "failure");
          expect(permission?.attributes).toEqual(
            new Map(
              Object.entries({ ...fields, id: freeze.key }).map(([key, value]) => [
                `kalfa.permissions.${key}`,
                value,
              ]),
            ),
          );
          expect(permission && parentId(permission)).toBe(outer?.spanId);
          if (runs) expect(guarded && parentId(guarded)).toBe(outer?.spanId);
          if (typeof outcome !== "string") {
            expect(unavailability(exit)?.reason).toBe(outcome.failure);
          } else if (pass) {
            expect(Exit.isSuccess(exit) && exit.value).toEqual(fields);
            if (Exit.isSuccess(exit))
              expect(yield* freeze.pipe(freeze.provide(exit.value))).toBe(exit.value);
          } else {
            expect(denial(exit)).toMatchObject(fields);
          }
        }
      }
    }),
  check,
);
