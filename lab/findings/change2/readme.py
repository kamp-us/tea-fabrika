"""Writes the README of the three arms that share a kernel. All words are the same but where the form differs.
usage: readme.py <folder with src-*>"""
import re, sys
from pathlib import Path
here, bench = Path(__file__).parent, Path(sys.argv[1])
body = (here / "readme/README.md").read_text()
for arm in ["construct", "beside", "owner"]:
    text = body
    # <!-- construct owner --> ... <!-- end --> is kept for the arms it names.
    text = re.sub(r"<!-- ([a-z ]+) -->\n(.*?)<!-- end -->\n", lambda m: m[2] if arm in m[1].split() else "", text, flags=re.S)
    notes = (bench / f"src-{arm}/programs/Notes.ts").read_text()
    text = text.replace("{{notes}}", notes[notes.index("export class Note "):].rstrip())
    assert "<!--" not in text and "{{" not in text, arm
    (bench / f"src-{arm}/README.md").write_text(text)
