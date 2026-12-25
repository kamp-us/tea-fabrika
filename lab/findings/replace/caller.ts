/**
 * The caller. It is the same in every run of this folder: these lines, in this order, and nothing else.
 *
 * Every line here is in fabsh's grammar as it stands (`.kalfa/guidelines/programs/fabsh.md`): a start (`word --arg value as name`)
 * and a typed input (`@name input --field value`). None was run in an installed fabsh. The harness reads them as fabsh would:
 * the word names a program of the pack, and the name after `@` is looked up when the line is sent.
 *
 * The wiring is not here. It differs by design, and each design says which of its lines fabsh can write today.
 */
export const start = [
  "notes as mine",
  `@mine save --text "the total is wrong in src/cart.ts"`,
  "watch --folder repo as tree",
  "brief as today",
] as const;

export const scan = "@tree scan";
export const archive = "@mine archive --id 1";
export const undo = "@mine undo";

/** One line, in its parts. */
export type Line =
  | {
      readonly kind: "start";
      readonly word: string;
      readonly name: string;
      readonly args: Record<string, string | number>;
    }
  | {
      readonly kind: "input";
      readonly name: string;
      readonly input: string;
      readonly data: Record<string, string | number>;
    };

const fields = (text: string) =>
  Object.fromEntries(
    [...text.matchAll(/--(\w+) (?:"([^"]*)"|(\S+))/g)].map(([, key, quoted, bare]) => [
      key!,
      quoted ?? (/^\d+$/.test(bare!) ? Number(bare) : bare!),
    ]),
  );

export const read = (line: string): Line => {
  const input = /^@(\w+) (\w+)(.*)$/.exec(line);
  if (input !== null)
    return { kind: "input", name: input[1]!, input: input[2]!, data: fields(input[3]!) };
  const started = /^(\w+)(.*) as (\w+)$/.exec(line);
  if (started !== null)
    return { kind: "start", word: started[1]!, name: started[3]!, args: fields(started[2]!) };
  throw new Error(`not a line of this caller: ${line}`);
};
