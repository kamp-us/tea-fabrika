// The laws of `fetch` (F1 to F8), run on each adapter's store. A runner gives a `FetchSubject`: how to seed a remote and a local
// repository that fetches from it. Each law draws one texture, makes the remote's history, the local one and every case from it, and
// compares each answer with the model of the remote's refs. They sit beside RepositoryTest.test-support.ts, the suite a runner calls, as the commit edit laws
// do: a law of `fetch` needs the slot's module, and a runner that did not run them would never load it.
//
// The cases: (a) `under` names one ref exactly, a branch or a ref outside the branches; (b) a folder with two refs or more; (c) a remote ref
// that shares the text of `under`; (d) nothing; (f) the local repository holds part of the remote's history, and a branch of the same name
// at another commit; (h) the remote by name; (i) a name with no remote; (j) by each URL; (k) a URL that reaches nothing; (l) a remote whose
// history is cut; (m) a remote ref that moves; (n) one more ref than `limits.refs` and exactly that many; (o) a credential with
// awkward text; (p) the slot fails; (q) the local repository is shallow. F21 holds a fetch where the remote limit can fire: (a) before the read answers, (b) after the
// stow's listing, (c) after the `.pack` rename, (d) after the `.rev` rename, (e) after the `.idx` rename.

import { describe } from "@effect/vitest";

import { answers } from "./Fetch.answers.test-support.ts";
import { credentials } from "./Fetch.credentials.test-support.ts";
import { holds } from "./Fetch.holds.test-support.ts";
import { remotes } from "./Fetch.remotes.test-support.ts";
import type { FetchSubject } from "./Fetch.subject.test-support.ts";
import type { SuiteOptions } from "./RepositoryTest.test-support.ts";

export {
  type Hold,
  type Gate,
  holdGate,
  type FetchSeeded,
  type FetchSubject,
  ORIGIN,
  NOWHERE,
  type Recorder,
  recorder,
} from "./Fetch.subject.test-support.ts";
export { fetchCarrier, readBack } from "./Fetch.carrier.test-support.ts";

// ---------------------------------------------------------------------------------------------------------
// The suite
// ---------------------------------------------------------------------------------------------------------

export const suite = (name: string, subject: FetchSubject, options: SuiteOptions): void => {
  const run = { arbitrary: { runs: options.runs, seed: 119120 }, timeout: options.timeout };

  describe(`${name}: the laws of fetch`, () => {
    answers(subject, run);
    holds(subject, run);
    remotes(subject, run);
    credentials(subject, run);
  });
};
