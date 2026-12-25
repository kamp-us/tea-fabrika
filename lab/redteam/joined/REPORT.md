# Second opinion on the joined kernel

Work in progress. Checked at `835830c` of `claude/lab-k-joined`.

## Latest

The step, the kills and the author's own 155 tests hold here. Around the step, the first counterexamples, each a test in `breaks/`:

- **Every process is locked for life to its first arguments** (`A1`, `A2`). A setting can only come in as an argument, so a setting that changes, or a release that adds one argument with a default, refuses every process there is.
- **`B5` is not closed** (`B5b`). With two real processes and 5,000 saved values, a new copy never gets in beside a busy old one. Every saved value is read again at each try.
- **An old copy can kill the new one** (`Q3`). For up to a second after a take-over it still takes messages in. One that the new code does not know stops the new copy, and it does not open again.
- **`U9` is closed for a single value only** (`U9b`). On a list, undo put back after a while takes back another note's change and says `undone`.
- **Work that a watcher asks for passes a host's permission unseen** (`S1`), and a watcher can write the program's own state (`S2`).
- **The advice in a refusal can be wrong** (`N1`, `N2`, `Q1`). Followed, it can cross two counters in silence, so that a number is given twice.
- **The owner form** (`W2`, `W4`): two files that each ask for the owner have two owners, and a name that construction refuses shares a family member's value.

Set up: `cd lab && node candidates/joined/setup.mjs && node redteam/joined/setup.mjs`, then `npx vitest run redteam/joined/breaks`.
