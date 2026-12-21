import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { Model, Relation } from "./index.ts";
import { refusal } from "./Permissions.test-support.ts";
import { answers, check, fact, graphs, linked, nested, secrets } from "./Rules.test-support.ts";

it.effect.prop(
  "Declaration checks every nested part and keeps its own copy",
  { graph: graphs },
  ({ graph: { id, subject, order } }) =>
    Effect.gen(function* () {
      const arrow = (relation: string, name: string) => ({ _tag: "arrow", relation, name });
      const unknown = (kind: string) => `has a rule of kind "${kind}", which is no kind of rule`;
      const missing = (name: string, type: string) =>
        `names ${name}, which is no relation or permission of ${type}`;
      const mistakes = {
        union: [{ _tag: "union", parts: [] }, "names nothing"],
        intersection: [{ _tag: "intersection", parts: [] }, "names nothing"],
        malformed: [{ _tag: "arrow", relation: "source" }, "has a malformed arrow rule"],
        local: ["absent", missing("absent", "page")],
        tag: [{ _tag: `${id}_bad`, parts: ["author"] }, unknown(`${id}_bad`)],
        reserved: [{ _tag: "exclusion", parts: ["author", "view"] }, unknown("exclusion")],
        left: [arrow("absent", "read"), "names absent, which is no relation of page"],
        permission: [arrow("view", "read"), "names view, which is no relation of page"],
        later: [arrow("source", "edit"), missing("edit", "draft")],
        self: [arrow("parent", "read"), missing("read", "page")],
      } as const;
      expect(Object.keys(mistakes)).toEqual([
        "union",
        "intersection",
        "malformed",
        "local",
        "tag",
        "reserved",
        "left",
        "permission",
        "later",
        "self",
      ]);

      for (const [label, [part, message]] of Object.entries(mistakes)) {
        const group = { _tag: "union", parts: order(["author", part]) };
        expect(() => nested(id, group), label).toThrow(
          refusal(`model ${id}: page.view ${message}`),
        );
      }

      const link = arrow("source", "read");
      const parts = [link];
      const model = nested(id, { _tag: "union", parts });
      Object.assign(link, arrow("parent", "author"));

      const object = `page:${id}`;
      const book = `book:${id}`;
      const test = answers(model, "page", subject, object);
      const facts = [fact(subject, "author", object), fact(book, "source", object)];
      yield* test([...facts, fact(subject, "read", book)], { view: true }, "kept arrow");
      parts.push(arrow("parent", "author"));
      yield* test([...facts, fact(object, "parent", object)], { view: false }, "kept parts");
    }),
  check,
);

it.effect.prop(
  "Composition follows the truth table of each grouping",
  { graph: graphs },
  ({ graph: { id, subject, order, noise } }) =>
    Effect.gen(function* () {
      const model = Model.make("groups")
        .type("human", {})
        .type("page", {
          relations: {
            a: Relation.one(["human"]),
            b: Relation.one(["human"]),
            c: Relation.one(["human"]),
          },
          permissions: {
            one: (r) => r.intersection("last"),
            twice: (r) => r.intersection("last", "last"),
            all: (r) => r.intersection("a", "b", "last"),
            any: (r) => r.union("a", "b", "last"),
            both: (r) => r.intersection("a", r.union("b", "last")),
            either: (r) => r.union("a", r.intersection("b", "last")),
            last: (r) => r.union("c"),
          },
        });
      const object = `page:${id}`;
      const test = answers(model, "page", subject, object);
      const cases = [];
      for (let bits = 0; bits < 8; bits++) {
        const [a, b, c] = [Boolean(bits & 1), Boolean(bits & 2), Boolean(bits & 4)] as const;
        const facts = ["a", "b", "c"]
          .filter((_, i) => bits & (1 << i))
          .map((name) => fact(subject, name, object));
        cases.push([a, b, c].map(Number).join(""));
        yield* test(
          order([...facts, ...noise("a", "page")]),
          {
            one: c,
            twice: c,
            all: a && b && c,
            any: a || b || c,
            both: a && (b || c),
            either: a || (b && c),
          },
          `bits ${bits}`,
        );
      }
      expect(cases).toEqual(["000", "100", "010", "110", "001", "101", "011", "111"]);
    }),
  check,
);

it.effect.prop(
  "Arrow follows any allowed holder and keeps the checked subject",
  { graph: graphs },
  ({ graph: { id, subject, other, order, noise } }) =>
    Effect.gen(function* () {
      const object = `page:${id}`;
      const book = `book:${id}`;
      const draft = `draft:${id}`;
      const archive = `archive:${id}`;
      const via = (holder: string) => fact(holder, "source", object);
      const author = fact(subject, "author", book);
      const read = fact(subject, "read", draft);
      const model = linked(false);
      const wide = linked(true);
      const test = answers(model, "page", subject, object, wide);
      const sources = order([via(book), via(draft)]);
      const cases = {
        none: [false, [author, read]],
        permission: [true, [via(book), author]],
        relation: [true, [via(draft), read]],
        last: [true, [via(book), via(draft), read]],
        first: [true, [via(book), via(draft), author]],
        neither: [false, sources],
        both: [true, [...sources, author, read]],
        type: [false, [via(book), read]],
        subject: [false, [via(book), fact(`human:_${id}`, "author", book)]],
        object: [false, [via(book), fact(subject, "author", `book:_${id}`)]],
        relationOnly: [false, [via(book), fact(subject, "editor", book)]],
        link: [false, [fact(book, "copy", object), author]],
        disallowed: [false, [via(archive), fact(subject, "read", archive)]],
        skip: [true, [via(archive), via(book), author]],
      } as const;
      expect(Object.keys(cases)).toEqual([
        "none",
        "permission",
        "relation",
        "last",
        "first",
        "neither",
        "both",
        "type",
        "subject",
        "object",
        "relationOnly",
        "link",
        "disallowed",
        "skip",
      ]);
      for (const [label, [view, facts]] of Object.entries(cases)) {
        yield* test([...facts, ...order(noise("source", "page", "book"))], { view }, label);
      }
      yield* answers(
        model,
        "page",
        other,
        object,
        wide,
      )([via(book), fact(other, "author", book)], { view: false }, "final type");
    }),
  check,
);

it.effect.prop(
  "Loops prove nothing and leave exits and shared branches open",
  { graph: graphs },
  ({ graph: { id, subject, order, noise } }) =>
    Effect.gen(function* () {
      const model = Model.make("tree")
        .type("human", {})
        .type("page", {
          relations: { parent: Relation.many(["page"]), author: Relation.one(["human"]) },
          permissions: {
            read: (r) => r.union(r.arrow("parent", "read"), "author"),
            shared: (r) => r.intersection("read", r.union("read")),
            loop: (r) => r.intersection("read", r.arrow("parent", "loop")),
          },
        });
      const root = `page:${id}`;
      const next = `page:n${id}`;
      const exit = `page:e${id}`;
      const link = fact(next, "parent", root);
      const cycle = [link, fact(root, "parent", next)];
      const cases = {
        self: [false, [fact(root, "parent", root)]],
        alone: [false, cycle],
        other: [true, [link, fact(subject, "author", next)]],
        exit: [true, [...cycle, fact(exit, "parent", next), fact(subject, "author", exit)]],
      } as const;
      expect(Object.keys(cases)).toEqual(["self", "alone", "other", "exit"]);
      const test = answers(model, "page", subject, root);
      for (const [label, [read, facts]] of Object.entries(cases)) {
        yield* test(
          [...order(noise("author", "page")), ...facts],
          { read, shared: read, loop: false },
          label,
        );
      }
    }),
  check,
);

it.effect.prop(
  "Startup and Secrets keep the chosen rule when project admins change",
  { graph: graphs },
  ({ graph: { id, subject, order, noise } }) =>
    Effect.gen(function* () {
      const projects = [`a${id}`, `b${id}`];
      const objects = projects.flatMap((project) =>
        [1, 2, 3].map((i) => fact(`project:${project}`, "project", `secret:${project}_${i}`)),
      );
      const reviewed = `secret:a${id}_1`;
      const facts = [
        ...objects,
        fact(subject, "reviewer", reviewed),
        ...noise("reviewer", "secret"),
      ];
      const cases = [];
      const builds = [secrets(false), secrets(true)];
      for (const [index, build] of builds.entries()) {
        expect(build.calls()).toBe(1);
        const review = index === 1;
        const test = answers(build.model, "secret", subject, reviewed);
        for (const added of [false, true]) {
          cases.push({ review, added });
          const seed = order(added ? [...facts, fact(subject, "admin", `project:a${id}`)] : facts);
          for (const { object, subject: project } of objects) {
            const fetch = added && project === `project:a${id}` && (!review || object === reviewed);
            yield* test(seed, { fetch }, "admin", subject, object);
            yield* test(seed, { fetch: false }, "other", `human:_${id}`, object);
          }
        }
        expect(build.calls()).toBe(1);
      }
      expect(cases).toEqual([
        { review: false, added: false },
        { review: false, added: true },
        { review: true, added: false },
        { review: true, added: true },
      ]);
    }),
  check,
);
