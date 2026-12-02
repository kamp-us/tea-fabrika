import { Array as Arr, Equal, Schema } from "effect";
import { CheckName } from "./Check.ts";
import { HostAccount } from "./HostAccount.ts";

/** The exact name the host gives a ref rule. */
export const RefRuleName = Schema.NonEmptyString.pipe(Schema.brand("@kalfa/codehost/RefRuleName"));

export type RefRuleName = typeof RefRuleName.Type;

const Matches = Schema.Struct({
  include: Schema.Array(Schema.NonEmptyString),
  exclude: Schema.Array(Schema.NonEmptyString),
});

const fields = {
  _tag: Schema.Literals(["Current", "Older"]),
  name: RefRuleName,
  matches: Matches,
  mayPush: Schema.Array(HostAccount),
  forcePush: Schema.Boolean,
  requiredChecks: Schema.Array(CheckName),
  approvals: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  unrecognizedLimits: Schema.Array(Schema.Json),
};

/** A reported fact that can differ between two ref rules. */
export type Field = Exclude<keyof typeof fields, "_tag"> | "readOnly";

const sameMembers = <A>(left: ReadonlyArray<A>, right: ReadonlyArray<A>): boolean =>
  Equal.equals(new Set(left), new Set(right));

// Schema.Json admits deeply nested values and plain objects from other realms. Compare their data without hashing or recursion.
const sameJson = (left: Schema.Json, right: Schema.Json): boolean => {
  const pending: Array<readonly [Schema.Json | undefined, Schema.Json | undefined]> = [[left, right]];
  const compared = new WeakMap<object, WeakSet<object>>();
  for (let pair = pending.pop(); pair !== undefined; pair = pending.pop()) {
    const [a, b] = pair;
    if (a === b) continue;
    if (typeof a !== "object" || a === null || typeof b !== "object" || b === null) return false;

    // Shared subtrees need one visit per pair, not one visit per path or per object alone.
    let partners = compared.get(a);
    if (partners?.has(b)) continue;
    if (partners === undefined) {
      partners = new WeakSet();
      compared.set(a, partners);
    }
    partners.add(b);

    if (Arr.isArray<Schema.Json>(a)) {
      if (!Arr.isArray<Schema.Json>(b) || a.length !== b.length) return false;
      for (let index = 0; index < a.length; index++) pending.push([a[index], b[index]]);
    } else {
      if (Arr.isArray<Schema.Json>(b)) return false;
      const keys = Object.keys(a);
      const otherKeys = new Set(Object.keys(b));
      if (keys.length !== otherKeys.size) return false;
      for (const key of keys) {
        if (!otherKeys.has(key)) return false;
        pending.push([a[key], b[key]]);
      }
    }
  }
  return true;
};

/** A reported rule. Match text is for display, not for deciding what applies to a ref. */
export class RefRule extends Schema.Class<RefRule, { readonly brand: unique symbol }>("@kalfa/codehost/RefRule")(
  fields,
) {
  get readOnly(): boolean {
    return this._tag === "Older";
  }

  /** Compares reported facts, not how to change them. */
  differences(other: RefRule): ReadonlyArray<Field> {
    const changed: Array<Field> = [];
    if (this.name !== other.name) changed.push("name");
    if (
      !sameMembers(this.matches.include, other.matches.include) ||
      !sameMembers(this.matches.exclude, other.matches.exclude)
    ) {
      changed.push("matches");
    }
    if (
      !sameMembers(
        this.mayPush.map((account) => account.id),
        other.mayPush.map((account) => account.id),
      )
    ) {
      changed.push("mayPush");
    }
    if (this.forcePush !== other.forcePush) changed.push("forcePush");
    if (!sameMembers(this.requiredChecks, other.requiredChecks)) changed.push("requiredChecks");
    if (this.approvals !== other.approvals) changed.push("approvals");
    if (!sameJson(this.unrecognizedLimits, other.unrecognizedLimits)) changed.push("unrecognizedLimits");
    if (this.readOnly !== other.readOnly) changed.push("readOnly");
    return changed;
  }
}

/** All reported rules, in the order seen, including older and same-name rows. */
export class RefRuleList extends Schema.Class<RefRuleList, { readonly brand: unique symbol }>(
  "@kalfa/codehost/RefRuleList",
)({ rules: Schema.Array(RefRule) }) {}
