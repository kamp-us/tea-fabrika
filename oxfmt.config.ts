// The shared oxfmt settings from @kalfa/quality, by path since the root names no workspace package, and this repo's own
// paths: frozen/ (0119) and the dead-exports ledger code-graph writes.
import shared from "./kalfa/quality/src/oxfmt/index.ts";

export default { ...shared, ignorePatterns: [...shared.ignorePatterns, "frozen/**", "unreachable-ledger.json"] };
