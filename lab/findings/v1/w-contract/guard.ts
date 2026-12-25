/**
 * Three small guards for the contract, all outside the kernel. They read the record's file the way the kernel's own
 * tests do, so no kernel line changes.
 *
 * (a) `misfits`: decode every saved payload, answer and failure with today's schemas. An open is refused by name if
 *     one does not fit, unless the author gave a word for that input (`dropped`).
 * (b) `fingerprint`: a text of each input's JSON schemas, to save and compare.
 * (c) `declared`: a replay that no longer fits becomes `Outdated`, a failure a caller can match, never a defect.
 * And `mergeOnce`: a merge that names one input twice is refused when the program is made.
 */
import { Cause, Exit, Schema } from "effect";
import type { Rpc, RpcGroup } from "effect/rpc";

import { rows } from "../test/kit.ts";

export class Outdated extends Schema.TaggedError<Outdated>()("Outdated", {
  input: Schema.String,
}) {}

interface Contract {
  readonly inputs: { readonly [tag: string]: Schema.Top };
  readonly replies: { readonly [tag: string]: Schema.Top };
  readonly error?: Schema.Top | undefined;
}
export interface Misfit {
  readonly message: string;
  readonly input: string;
  readonly part: "input" | "payload" | "answer" | "failure";
}
const reads = (schema: Schema.Top | undefined, saved: unknown) =>
  schema !== undefined &&
  Exit.isSuccess(Schema.decodeUnknownExit(Schema.toCodecJson(schema) as never)(saved));

/** Guard (a), on rows already read. The nth message of the inbox is the step with cursor n. */
export const misfitsOf = (
  contract: Contract,
  inbox: ReadonlyArray<{ id: string; body: any }>,
  steps: ReadonlyArray<{ type: string; body: any }>,
): ReadonlyArray<Misfit> => {
  const outcome = new Map(steps.map((row) => [row.body.cursor as number, row]));
  const found: Array<Misfit> = [];
  inbox.forEach(({ id, body }, index) => {
    const at = { message: id.replace(/^in:/, ""), input: body.input as string };
    if (contract.inputs[at.input] === undefined) return void found.push({ ...at, part: "input" });
    if (!reads(contract.inputs[at.input], body.payload)) found.push({ ...at, part: "payload" });
    const step = outcome.get(index + 1);
    if (step?.type === "step" && step.body.reply !== undefined) {
      if (!reads(contract.replies[at.input], step.body.reply))
        found.push({ ...at, part: "answer" });
    } else if (step?.type === "failed" && !reads(contract.error, step.body.error))
      found.push({ ...at, part: "failure" });
  });
  return found;
};
export const misfits = (dir: string, contract: Contract, id = "p") =>
  misfitsOf(
    contract,
    rows(dir, `inbox/${id}`).filter(({ type }) => type === "input"),
    rows(dir, `steps/${id}`),
  );
/** The open's refusal, by name. `dropped` is the author's word: old answers of these inputs may be lost. */
export const check = (
  dir: string,
  contract: Contract,
  dropped: ReadonlyArray<string> = [],
): string => {
  const left = misfits(dir, contract).filter(({ input }) => !dropped.includes(input));
  const names = [...new Set(left.map(({ input, part }) => `${input} (${part})`))];
  return left.length === 0
    ? "opens"
    : `REFUSED ContractMoved: ${left.length} saved lines no longer fit: ${names.join(", ")}. Give a default, or drop the old answers of these inputs by name.`;
};

/** Guard (b). One text for each input, made of the JSON schemas of its payload, answer and failure. */
export const fingerprint = (group: RpcGroup.RpcGroup<any>) =>
  Object.fromEntries(
    [...(group.requests as ReadonlyMap<string, Rpc.AnyWithProps>)].map(([tag, rpc]) => [
      tag,
      JSON.stringify(
        [rpc.payloadSchema, rpc.successSchema, rpc.errorSchema].map(
          (schema) => Schema.toJsonSchemaDocument(Schema.toCodecJson(schema)).schema,
        ),
      ),
    ]),
  );
export const moved = (was: Record<string, string>, now: Record<string, string>) =>
  [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((tag) => was[tag] !== now[tag]);

/** Guard (c). A replay that died on a saved line it cannot read is `Outdated`. Any other end is left as it is. */
export const declared = <A, E>(
  input: string,
  exit: Exit.Exit<A, E>,
): Exit.Exit<A, E | Outdated> => {
  if (Exit.isSuccess(exit)) return exit;
  const defect = exit.cause.reasons.find(Cause.isDieReason)?.defect as any;
  const schema =
    defect?._tag === "SchemaError" ||
    defect?.["~effectIssue"] !== undefined ||
    defect?.issue !== undefined;
  return schema ? Exit.fail(new Outdated({ input })) : exit;
};

/** Names. Upstream's `merge` keeps the last of two inputs with one name. This one refuses, when the program is made. */
export const mergeOnce = (
  first: RpcGroup.RpcGroup<any>,
  ...groups: ReadonlyArray<RpcGroup.RpcGroup<any>>
): RpcGroup.RpcGroup<any> => {
  const seen = new Set<string>(first.requests.keys());
  for (const group of groups)
    for (const tag of group.requests.keys()) {
      if (seen.has(tag)) throw new Error(`two inputs are named ${tag}: give one library a prefix`);
      seen.add(tag);
    }
  return first.merge(...groups) as RpcGroup.RpcGroup<any>;
};
