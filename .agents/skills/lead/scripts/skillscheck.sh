#!/bin/sh
# Today's tooling: one source per shared skill, with a Claude link to that source, and no skill names a script that is not there.
# Run from the repo root, or name a generated repo for the check's laws.
set -eu
python3 - "${1:-.}" <<'PY'
from pathlib import Path
import re
import sys

root = Path(sys.argv[1])
sources = root / ".agents/skills"
bad = []
count = 0
for source in sorted(sources.iterdir()) if sources.is_dir() else []:
    if not (source / "SKILL.md").is_file():
        continue
    count += 1
    alias = root / ".claude/skills" / source.name
    if not alias.is_symlink():
        bad.append(f".claude/skills/{source.name}: expected a link to .agents/skills/{source.name}")
        continue
    try:
        target = alias.resolve(strict=True)
    except (OSError, RuntimeError):
        bad.append(f".claude/skills/{source.name}: dangling or cyclic link")
        continue
    if target != source.resolve(strict=True):
        bad.append(f".claude/skills/{source.name}: link points to the wrong source")

# Ticket 1248: a skill's prose may not name a script that is not there (a reviewer once hit MODULE_NOT_FOUND on a
# deleted one). A repo path to a .sh, .ts, .mjs or .py under .agents/skills/ must exist. A path with a placeholder
# (<name>, {a,b}, *, $VAR) names a family and is skipped. Fences count like prose, so an example of what not to do
# writes its path with a placeholder. A tree with no skill scripts folder is a links-only tree, as above.
script_path = re.compile(r"\.agents/skills/[^\s`'\"()\[\],;]*?\.(?:sh|ts|mjs|py)(?![\w/-]|\.\w)")
if any(sources.glob("*/scripts")):
    for doc in sorted(sources.rglob("*.md")):
        for number, line in enumerate(doc.read_text().splitlines(), 1):
            for named in script_path.finditer(line):
                path = named[0]
                if not re.search(r"[<>{}*$]", path) and not (root / path).is_file():
                    bad.append(f"{doc.relative_to(root)}:{number}: names a script that is not there: {path}")
for message in bad:
    print(message, file=sys.stderr)
if not bad:
    print(f"skillscheck: {count} shared skills have the correct links")
sys.exit(1 if bad else 0)
PY
