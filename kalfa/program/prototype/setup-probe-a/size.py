"""Counts the author's code of each program in each form, without imports: lines and characters without spaces."""
import pathlib, re
here = pathlib.Path(__file__).parent / "author"
print("| form | ci | read_ticket | changerequest |\n| --- | --- | --- | --- |")
for form in ["today", "of", "names", "table", "given", "each", "yield"]:
    parts = re.split(r"// --- \w+\n", (here / f"{form}.ts").read_text())[1:]
    print(f"| {form} | " + " | ".join(f"{len([l for l in p.splitlines() if l.strip()])} lines, {len(re.sub(r'\s', '', p))}" for p in parts) + " |")

names = {"today": "Today", "of": "A1: `.of` returned by setup", "names": "A2 names: a list of names, then A1", "table": "A2 table: `.of` in a plain function of what setup made",
         "given": "A2 given: each handler is handed what setup made", "each": "A2 each: each entry makes its handler", "yield": "A2 yield: today's `implement`, and a private Effect"}
text = "# The author's code, side by side\n\nWritten by `size.py` from `author/*.ts`. Every block was run. Imports are left out.\n"
for i, program in enumerate(["ci", "read_ticket", "changerequest"]):
    text += f"\n## {program}\n"
    for form, title in names.items():
        part = re.split(r"// --- \w+\n", (here / f"{form}.ts").read_text())[1:][i].strip()
        text += f"\n### {program}, {title}\n\n```ts\n{part}\n```\n"
(here.parent / "SIDE-BY-SIDE.md").write_text(text)
