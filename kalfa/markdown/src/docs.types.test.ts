// P3: the code blocks of the README and of every page under docs/, word for word, so the package's compiler checks
// that they compile. Package.test.ts reads the docs and this file and checks that every block is here, apart from
// import lines, which sit together at the top. Change a block in one and the same block in the other.
// Each page's blocks sit in a function named for the page, so their names stay apart and nothing runs here.
// P3 plant: change `Schema.Int` to `Schema.String` in the write guide below, and tsc refuses `count: 1.5`.
import { expectTypeOf, it } from "@effect/vitest";
import * as Frontmatter from "@kalfa/markdown/Frontmatter";
import * as Markdown from "@kalfa/markdown/Markdown";
import { Effect, Option, Result, Schema } from "effect";
import type { Heading } from "mdast";

// README.md.
const readme = () => {
  const Note = Schema.Struct({ title: Schema.String, tags: Schema.Array(Schema.String) });

  const note = "---\ntitle: Tea notes\ntags: [green, black]\n---\nSteep for three minutes.\n";

  Effect.runSync(Frontmatter.read(note, Note));
  // { data: { title: "Tea notes", tags: ["green", "black"] }, body: "Steep for three minutes.\n" }

  return Note;
};

// tutorials/first-frontmatter.md.
const tutorial = () => {
  const note =
    "---\ntitle: Tea notes   # for the shelf\ntags: [green, black]\n---\nSteep for three minutes.\n";

  console.log(Frontmatter.split(note));

  const Note = Schema.Struct({
    title: Schema.String,
    tags: Schema.Array(Schema.String),
  });

  console.log(Effect.runSync(Frontmatter.read(note, Note)));

  const wrong = "---\ntitle: 7\ntags: []\n---\n";

  const refusal = Frontmatter.read(wrong, Note).pipe(
    Effect.catchTag("BadFrontmatter", (error) =>
      Effect.succeed(`${error.reason}: ${error.message}`),
    ),
  );

  console.log(Effect.runSync(refusal));

  const edited = Effect.runSync(Frontmatter.set(note, { tags: ["green", "black", "white"] }, Note));

  console.log(edited);

  return { refusal, edited };
};

// how-to/read-data-on-a-comment.md.
const readDataOnAComment = () => {
  const Decision = Schema.Struct({
    status: Schema.Literals(["proposed", "accepted"]),
    summary: Schema.String,
  });

  const dataOnTop = (comment: string) =>
    Frontmatter.read(comment, Decision).pipe(
      Effect.map(({ data }) => Option.some(data)),
      Effect.catchTag("NoFrontmatter", () => Effect.succeedNone),
    );
  // (comment: string) => Effect<Option<{ status: "proposed" | "accepted"; summary: string }>, BadFrontmatter>

  const decided = dataOnTop(
    "---\r\nstatus: accepted\r\nsummary: Ship it\r\n---\r\nWe agreed today.\r\n",
  );
  // Option.some({ status: "accepted", summary: "Ship it" })

  const plain = dataOnTop("Just a comment.");
  // Option.none()

  const report = (comment: string) =>
    dataOnTop(comment).pipe(
      Effect.catchTag("BadFrontmatter", (error) =>
        Effect.logWarning(
          `data on top refused (${error.reason}, line ${error.line ?? "?"}): ${error.message}`,
        ).pipe(Effect.as(Option.none())),
      ),
    );
  // (comment: string) => Effect<Option<{ ... }>>

  return { dataOnTop, decided, plain, report };
};

// how-to/write-a-file.md.
const writeAFile = () => {
  const Entry = Schema.Struct({
    id: Schema.String,
    status: Schema.String,
    count: Schema.Int,
  });

  const text = Frontmatter.write(
    { data: { id: "0146", status: "yes", count: 3 }, body: "# Entry\n" },
    Entry,
  );
  // Result.succeed('---\nid: "0146"\nstatus: yes\ncount: 3\n---\n# Entry\n')

  const refused = Frontmatter.write(
    { data: { id: "0147", status: "no", count: 1.5 }, body: "" },
    Entry,
  );

  const message = Result.match(refused, {
    onSuccess: () => "written",
    onFailure: (error) => `${error.reason}: ${error.message}`,
  });
  // "schema: Expected an integer at [\"count\"]"

  return { text, message };
};

// how-to/set-a-value.md.
const setAValue = () => {
  const Ticket = Schema.Struct({
    number: Schema.Int,
    status: Schema.Literals(["proposed", "accepted"]),
    owner: Schema.optional(Schema.String),
  });

  const file = "---\nnumber: 87\nstatus: proposed   # waits for a yes\n---\n# A title\n";

  const accepted = Frontmatter.set(file, { status: "accepted" }, Ticket);
  // Effect<"---\nnumber: 87\nstatus: accepted   # waits for a yes\n---\n# A title\n", NoFrontmatter | BadFrontmatter>

  const owned = Frontmatter.set(file, { owner: "ada" }, Ticket);
  // Effect<"---\nnumber: 87\nstatus: proposed   # waits for a yes\nowner: ada\n---\n# A title\n", ...>

  return { accepted, owned };
};

// how-to/keep-a-date.md.
const keepADate = () => {
  const Task = Schema.toCodecJson(Schema.Struct({ due: Schema.Date }));

  const written = Frontmatter.write(
    { data: { due: new Date("2026-12-01T00:00:00Z") }, body: "" },
    Task,
  );
  // Result.succeed("---\ndue: 2026-12-01T00:00:00.000Z\n---\n")

  const due = Frontmatter.read("---\ndue: 2026-12-01T00:00:00.000Z\n---\n", Task).pipe(
    Effect.map(({ data }) => data.due),
  );
  // Effect<Date, NoFrontmatter | BadFrontmatter>

  return { written, due };
};

// how-to/find-a-heading.md.
const findAHeading = () => {
  const file =
    "---\ntitle: Tea notes\n---\n# Green tea\n\nSteep for **three** minutes.\n\n## Water\n\nNot boiling.\n";

  const { body } = Frontmatter.split(file);
  const document = Markdown.parse(body);
  // children: heading, paragraph, heading, paragraph

  const isTitle = (part: Markdown.Document["children"][number]): part is Heading =>
    part.type === "heading" && part.depth === 1;

  const title = document.children.find(isTitle);
  // { type: "heading", depth: 1, children: [{ type: "text", value: "Green tea", ... }], position: { start: { line: 1, ... } } }

  const before = file.slice(0, file.length - body.length);
  const linesBefore = before.match(/\r\n|\r|\n/g)?.length ?? 0;

  const water = document.children.find(
    (part): part is Heading => part.type === "heading" && part.depth === 2,
  );
  const fileLine = (water?.position?.start.line ?? 0) + linesBefore;
  // 8: line 5 of the body, after the three lines of the frontmatter and its fences

  return { title, fileLine };
};

it("P3 type: the docs' examples compile, with the types the docs give", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(readme).returns.toBeObject();
  expectTypeOf(tutorial().edited).toEqualTypeOf<string>();
  expectTypeOf(readDataOnAComment().decided).toExtend<
    Effect.Effect<
      Option.Option<{ readonly status: "proposed" | "accepted"; readonly summary: string }>,
      Frontmatter.BadFrontmatter
    >
  >();
  expectTypeOf(readDataOnAComment().report).returns.toExtend<
    Effect.Effect<Option.Option<unknown>>
  >();
  expectTypeOf(writeAFile().text).toEqualTypeOf<
    Result.Result<string, Frontmatter.BadFrontmatter>
  >();
  expectTypeOf(setAValue().accepted).toEqualTypeOf<
    Effect.Effect<string, Frontmatter.NoFrontmatter | Frontmatter.BadFrontmatter>
  >();
  expectTypeOf(keepADate().due).toEqualTypeOf<
    Effect.Effect<Date, Frontmatter.NoFrontmatter | Frontmatter.BadFrontmatter>
  >();
  expectTypeOf(findAHeading().title).toEqualTypeOf<Heading | undefined>();
  expectTypeOf(findAHeading().fileLine).toEqualTypeOf<number>();
});
