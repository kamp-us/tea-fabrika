// A library with two ways to retitle a book and a separate permission to change the list of delegates.
import { Arbitrary, Schema } from "effect";

import { Model, Permission, Relation } from "./index.ts";

export const library = () =>
  Model.make("library")
    .type("reader", {})
    .type("press", {
      relations: { founder: Relation.one(["reader"], { change: "run" }) },
      permissions: { run: (r) => r.union("founder") },
    })
    .type("book", {
      relations: {
        author: Relation.one(["reader"], { change: "retitle" }),
        publisher: Relation.one(["press"], { change: "retitle" }),
        editor: Relation.many(["reader"], { change: "retitle" }),
        printer: Relation.many(["press"], { change: "retitle" }),
        delegate: Relation.many(["reader"], { change: "appoint" }),
        source: Relation.one(["reader"]),
        reviewer: Relation.many(["reader"]),
      },
      permissions: {
        retitle: (r) => r.union("author", "delegate"),
        appoint: (r) => r.union("author"),
        edit: (r) => r.union("editor"),
      },
    });

export const model = library();

export class Retitle extends Permission<Retitle>()("t2095/Retitle", {
  model,
  on: "book",
  permission: "retitle",
}) {}

export class Appoint extends Permission<Appoint>()("t2095/Appoint", {
  model,
  on: "book",
  permission: "appoint",
}) {}

export class Edit extends Permission<Edit>()("t2095/Edit", {
  model,
  on: "book",
  permission: "edit",
}) {}

export const books = Arbitrary.schema(Schema.String).pipe(
  Arbitrary.map((word) => {
    const id = word.replace(/[\s#:]/gu, "_") || "_";
    return {
      object: `book:${id}`,
      other: `book:${id}2`,
      a: `reader:${id}`,
      b: `reader:${id}2`,
      c: `reader:${id}3`,
      press: `press:${id}`,
    } as const;
  }),
);

export const options = { arbitrary: { seed: 2095, runs: 40 } };
