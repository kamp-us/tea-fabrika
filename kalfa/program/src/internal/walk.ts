/**
 * A step's walk of a stream: the Ledger's step read answers one page and the revision to read after next, so a reader that needs the whole stream reads
 * again until there is none. Both of Program's admissions walk a facts stream this way. It names no Ledger type, so the view's admission may import it
 * and still import the Ledger with `import type` alone.
 */
import { Option } from "effect";

/** One page as a step's read answers it: its entries, and where the next page starts, none at the stream's end. */
interface Page<At, A> {
  readonly entries: ReadonlyArray<A>;
  readonly next: Option.Option<At>;
}

/** Every entry `read` gives from `after` on, oldest first, page by page along each page's `next`: one page in hand at a time. */
export function* walk<At, A>(after: At, read: (after: At) => Page<At, A>): Generator<A> {
  let from = Option.some(after);

  while (Option.isSome(from)) {
    const page = read(from.value);

    yield* page.entries;
    from = page.next;
  }
}
