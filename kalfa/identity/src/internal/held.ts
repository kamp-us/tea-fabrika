/**
 * What Membership holds: the newest project, its revision, and the revision each kept change landed at, as one pure value.
 *
 * **Details**
 *
 * `take` never changes the value it is called on: the index is a persistent map from each kept change's one text (`Signed.Json`) to its revision. A resend is
 * the same text, byte for byte, whatever time it comes at. A signed value whose text cannot be written got past the types: it is no kept change, and `take`
 * refuses it as `Project` does.
 */
import { HashMap, Option, Result, Schema } from "effect";

import type { ChangeRefused } from "../Errors.ts";
import { Revision } from "../Ids.ts";
import type { Kept } from "../Kept.ts";
import { Project } from "../Project.ts";
import * as Signed from "../Signed.ts";

const textOf = Schema.encodeOption(Signed.Json);

const ZERO = Revision.make(0);

export class Held {
  /** No project, revision 0, nothing kept. */
  static readonly empty: Held = new Held(Option.none(), HashMap.empty());

  readonly project: Option.Option<Project>;
  readonly #kept: HashMap.HashMap<string, Revision>;

  private constructor(project: Option.Option<Project>, kept: HashMap.HashMap<string, Revision>) {
    this.project = project;
    this.#kept = kept;
    Object.freeze(this);
  }

  /** The project's revision, or 0 before a `created`. */
  get revision(): Revision {
    return Option.match(this.project, {
      onNone: () => ZERO,
      onSome: (project) => project.revision,
    });
  }

  /** The revision a signed change, byte for byte, was kept at. */
  find(signed: Signed.Signed): Option.Option<Revision> {
    return Option.flatMap(textOf(signed), (text) => HashMap.get(this.#kept, text));
  }

  /** One more kept change: `Project.created` on an empty value, `project.apply` otherwise. */
  take(kept: Kept): Result.Result<Held, ChangeRefused> {
    const next = Option.match(this.project, {
      onNone: () => Project.created(kept.signed),
      onSome: (project) => project.apply(kept),
    });

    return Result.map(next, (project) => {
      const index = Option.match(textOf(kept.signed), {
        onNone: () => this.#kept,
        onSome: (text) => HashMap.set(this.#kept, text, project.revision),
      });

      return new Held(Option.some(project), index);
    });
  }
}
