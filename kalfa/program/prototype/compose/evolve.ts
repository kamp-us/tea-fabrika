// PROTOTYPE, throwaway, never merged. What changed between two versions of a program's declaration, and what the
// masters' rules say each change does to a line that was saved against the old one. The rules are Avro's schema
// resolution (a reader and a writer schema), Protobuf's "updating a message type", and the forward and backward
// compatibility of Kleppmann's Designing Data-Intensive Applications, chapter 4. A program's answer is the writer;
// the input it lands on is the reader.
import { fits, isError } from "./fits.ts";
import { load, type Published } from "./published.ts";
import { show, type Ty } from "./ty.ts";

export interface Change {
  readonly program: string;
  readonly where: string;
  readonly what: string;
  readonly rule: "keeps lines working" | "breaks lines that read it" | "breaks every line that uses it";
  readonly source: string;
  /** For a rename: the old name and the new, so a diagnostic can say it. */
  readonly rename?: { readonly from: string; readonly to: string };
}

const same = (a: Ty, b: Ty) => fits(a, b, "S5").every((m) => !isError(m)) && fits(b, a, "S5").every((m) => !isError(m));

const fieldsOf = (ty: Ty) => (ty.k === "object" ? ty.fields : {});

/** Field by field: added, removed, renamed (removed and added with the same type and meaning), changed. */
const diffFields = (
  program: string,
  where: string,
  before: Ty,
  after: Ty,
  side: "answer" | "input",
): Array<Change> => {
  const out: Array<Change> = [];
  const a = fieldsOf(before);
  const b = fieldsOf(after);
  const removed = Object.keys(a).filter((k) => !(k in b));
  const added = Object.keys(b).filter((k) => !(k in a));
  for (const r of [...removed]) {
    const twin = added.find((n) => same(a[r]!.ty, b[n]!.ty));
    if (twin) {
      out.push({
        program,
        where,
        what: `\`${r}\` renamed to \`${twin}\` (same type, same meaning)`,
        rule: "breaks lines that read it",
        source: "Avro: a rename needs an alias; Protobuf JSON: field names are the wire",
        rename: { from: r, to: twin },
      });
      removed.splice(removed.indexOf(r), 1);
      added.splice(added.indexOf(twin), 1);
    }
  }
  for (const r of removed) {
    out.push({ program, where, what: `\`${r}\` removed`, rule: side === "answer" ? "breaks lines that read it" : "keeps lines working", source: side === "answer" ? "Avro: a reader field with no writer field needs a default" : "Avro: a writer field the reader lacks is ignored" });
  }
  for (const n of added) {
    const optional = b[n]!.optional;
    out.push(
      side === "answer"
        ? { program, where, what: `\`${n}\` added (${optional ? "optional" : "required"})`, rule: "keeps lines working", source: "Avro and Protobuf: a reader ignores a field it does not know" }
        : optional
          ? { program, where, what: `\`${n}\` added (optional)`, rule: "keeps lines working", source: "Avro: a reader field with a default" }
          : { program, where, what: `\`${n}\` added (required)`, rule: "breaks every line that uses it", source: "Avro: a reader field with no default; DDIA: not backward compatible" },
    );
  }
  for (const k of Object.keys(a).filter((x) => x in b)) {
    const before = a[k]!.ty;
    const after = b[k]!.ty;
    if (same(before, after)) continue;
    const widened = before.k === "string" && after.k === "string" && before.values && after.values && before.values.every((v) => after.values!.includes(v));
    out.push({
      program,
      where,
      what: widened ? `\`${k}\` takes more values: ${show(after)}` : `\`${k}\` changed from ${show(before)} to ${show(after)}`,
      rule: "breaks lines that read it",
      source: widened ? "Avro: a writer enum symbol the reader lacks is an error unless the reader has a default" : "Avro and Protobuf: a type change is not compatible",
    });
  }
  return out;
};

export const changes = (v1: Published, v2: Published): Array<Change> => {
  const a = load(v1);
  const b = load(v2);
  const program = `${v1.program} ${v1.version} -> ${v2.version}`;
  const out: Array<Change> = [];
  for (const [name, ty] of Object.entries(b.inputs)) {
    const old = a.inputs[name];
    if (old === undefined) out.push({ program, where: `input ${name}`, what: "new input", rule: "keeps lines working", source: "nothing sends to it yet" });
    else out.push(...diffFields(program, `input ${name}`, old, ty, "input"));
  }
  for (const [kase, ans] of Object.entries(b.answers)) {
    if (ans.field === "run") continue;
    const old = a.answers[kase];
    if (old === undefined) {
      out.push({ program, where: `answer ${kase}`, what: "new answer", rule: "breaks every line that uses it", source: "Avro: a writer union branch the reader lacks is an error; here, an answer no route takes" });
    } else out.push(...diffFields(program, `answer ${kase}`, old.ty, ans.ty, "answer"));
  }
  for (const kase of Object.keys(a.answers)) {
    if (!(kase in b.answers)) out.push({ program, where: `answer ${kase}`, what: "answer removed", rule: "breaks lines that read it", source: "a route from it never fires" });
  }
  return out;
};
