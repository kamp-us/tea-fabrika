# The leak check gives way to secret scanning and two lint rules

On 2026-11-29 the owner removed the leak check: `leakgrep.sh`, the merge gate's leak step (`pr/Leaks.ts`) and every call to them, in `stepcommit.sh`, `botpush.mjs`, `publish.ts`, `land.ts` and the skills. We chose this because the check was a private Python program inside a shell script that every push and merge waited on, its private word list lived on one laptop, and the two kinds of leak it caught most often (keys and machine paths) are better caught where they start. Each kind it read now has one owner:

- **Keys:** GitHub secret scanning and push protection, turned on for the repository. Nothing in this repo builds or runs a key check.
- **Em dashes:** an oxlint rule in `oxlint-plugins/` refuses the em dash character in code and Markdown, and `AGENTS.md` says to use commas, colons or parentheses instead.
- **Machine paths:** an oxlint rule refuses an absolute home path (`/home/<name>/`, `/Users/<name>/`, `C:\Users\<name>\`) in tracked files. A fixture that needs one is allowed by its path in the rule's config.
- **Private words:** dropped. The word list outside the repo, the setting that pointed at it and the hook that read it are gone.

This changes decision 1798's tooling: it named a scanner, a private word list, a pre-push hook and a posting wrapper, and 1798 now points here.

## Consequences

- A lint rule reads the files in the tree, not each commit, a pull request's title or its description. A path or an em dash typed only in a title, a description or a commit message that a later commit removed is no longer caught. The review and the squash commit's message, which is the pull request's text, are where a person still reads them.
- Other shapes the leak check read and that no rule replaces are no longer checked: links to private canvas pages and temp folder paths that may hold a user id. The owner's list above is the whole replacement.
- A lint rule runs in `pnpm lint` and in CI, so a hit fails lint where the leak check refused a push. Nothing refuses a push any more on these grounds. Every change reaches the rules: a docs-only pull request runs the check job's lint, `stepcommit.sh` lints every staged text file, and `plancheck.sh` reads a plan, which starts no CI run of its own (since [3714](./3714-ci-numbers-live-in-the-workflow-that-uses-them.md), every pull request starts the check run, a plan's included).
