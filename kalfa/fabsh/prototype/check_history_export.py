"""Check the offline export prototype with Playwright and Chromium."""

import json
import os
from datetime import UTC, datetime
from pathlib import Path

from playwright.sync_api import sync_playwright

HTML = Path(__file__).resolve().with_name("history-export.html")
THROUGH = "Through 2026-12-17 17:18 UTC"
ADA = "Noor answered first. Your notes were not sent."
NOOR = "The inbox received your answer."
BOTH = "Ada + Noor · Check refused. Noor can no longer send to @after."
NOTE = "Review note · The footer clips at 320 pixels."
POST = "# Let’s check the merged commit too."
MENTION = "# @scout Do the 日本語 labels fit?"
AUTHORIZATION = "Ada authorized @forge to use Noor’s notes in Ada’s session."
LAYOUTS = [
    (1240, 900), (620, 900), (1240, 450), (620, 450), (1024, 700),
    (390, 844), (320, 570), (288, 240), (800, 132),
]


def check_width(page):
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert page.locator("#log").evaluate("log => log.scrollWidth <= log.clientWidth")


def preview(page, extension, private=False):
    page.locator("#open").press("Enter")
    assert page.locator("#txt:checked:focus").count() == 1
    assert not page.locator("#replies").is_checked()
    text = page.locator("#log").text_content()
    assert all(reply not in text for reply in (ADA, NOOR, BOTH))
    if extension == "jsonl":
        page.keyboard.press("ArrowRight")
    assert page.locator(f"#{extension}:checked:focus").count() == 1
    page.keyboard.press("Tab")
    assert page.locator("#replies:focus").count() == 1
    if private:
        page.keyboard.press("Space")
    page.keyboard.press("Tab")
    assert page.locator("#log:focus").count() == 1
    check_width(page)
    page.keyboard.press("Tab")
    assert page.locator("#download:focus").count() == 1


def check_rows(lines, rows, reader):
    fields = {"at", "room", "kind", "author", "to", "text", "run", "head", "question"}
    for line, row in zip(lines, rows, strict=True):
        assert row.keys() <= fields
        assert row["room"] == "/public/land-7"
        at = datetime.fromisoformat(row["at"])
        assert at.date().isoformat() == "2026-12-17" and at.tzinfo == UTC
        assert line.startswith(row["at"][11:16]) and line.endswith(row["text"])
        assert ("to" in row) == (row["kind"] == "reply")
        assert ("author" in row) == (row["kind"] != "reply")
        if row["kind"] == "reply":
            assert row["to"] == reader
        if row["kind"] == "post":
            assert row["text"].startswith("# ")
    times = [r["at"] for r in rows]
    assert times == sorted(times)
    assert [
        (r["kind"], r["author"], r["run"], r["head"], r["question"])
        for r in rows if r["kind"] in ("question", "answer", "authorization")
    ] == [
        ("question", "t7", "k41", "c4", "q42"),
        ("answer", "noor", "k41", "c4", "q42"),
        ("authorization", "ada", "k41", "c4", "q42"),
        ("question", "t7", "k41", "c5", "q43"),
        ("answer", "ada", "k41", "c5", "q43"),
    ]


def check_files(page, reader="Ada", *, private=False, note=True, post=True):
    count = 12 + int(note) + int(post) + 2 * int(private)
    scope = f"Room + {reader}’s private replies" if private else "Room only"
    expected = {
        ADA: private and reader == "Ada", NOOR: private and reader == "Noor", BOTH: private,
        POST: post, NOTE: note, MENTION: True, AUTHORIZATION: True,
    }
    files = {}
    for extension in ("txt", "jsonl"):
        preview(page, extension, private)
        name = f"land-7{'-private' if private else ''}.{extension}"
        assert page.locator("#summary").text_content() == f"{count} entries · {scope}"
        assert page.locator("#source").text_content() == f"{THROUGH} · {name}"
        text = page.locator("#log").text_content()
        with page.expect_download() as event:
            page.keyboard.press("Enter")
        download = event.value
        assert download.suggested_filename == name
        assert download.path().read_bytes() == text.encode("utf-8")
        download.delete()
        assert page.locator("#open:focus").count() == 1
        assert "Saved files can’t be recalled." in page.locator("#status").text_content()
        assert text.endswith("\n") and "\r" not in text and not text.startswith("\ufeff")
        assert "forbidden" not in text and "17:07" not in text
        for phrase, included in expected.items():
            assert text.count(phrase) == int(included), (reader, name, phrase)
        files[extension] = text.splitlines()

    header, *lines = files["txt"]
    assert header == f"{THROUGH} · /public/land-7 · t7 (k41) · {scope}"
    assert len(lines) == count
    check_rows(lines, [json.loads(line) for line in files["jsonl"]], reader)
    body = "\n".join(lines)
    assert ("to you" in body) == private
    assert body.count("What should @forge change?") == 2
    for phrase in (
        "land --ticket 7 --builder @forge --reviewer @scout as t7",
        "@t7: done -> @after.check", "@forge reported $2.10 for automatic fix 1 of 2",
        "@scout’s cost is unknown", "automatic fix 2 of 2", "17:12  t7      ? c4 · q42",
        "@t7 fix --answer q42 --notes", "17:12  ada     · c4 · q42 · " + AUTHORIZATION,
        "17:13  t7      ? c5 · q43", "@t7 fix --answer q43 --notes",
        "CI passed. @scout approved. Delivery merged.",
    ):
        assert body.count(phrase) == 1, phrase
    return lines


def check_closed(page, reader="Ada"):
    assert page.locator(f"#{reader.lower()}").get_attribute("aria-pressed") == "true"
    assert page.locator("#mode").text_content() == "Look-back"
    assert page.locator("#options").is_hidden() and page.locator("#save").is_hidden()
    assert page.locator("#txt").is_checked() and not page.locator("#replies").is_checked()
    # A late click on the old control must add no download to the final tally.
    page.locator("#download").evaluate("button => button.click()")


def check_history(page):
    log = page.locator("#log")
    status = page.locator("#status")
    check_closed(page)
    original = log.text_content()
    assert page.evaluate("""pages.length === 2 && pages[0].at(-1).question === "q42"
        && pages[1][0].question === "q42" && pages[0].at(-1).time === pages[1][0].time""")
    room = check_files(page)
    # Selecting one word must leave the full export intact.
    log.locator("span").first.evaluate("""span => {
        const node = span.firstChild, start = node.data.indexOf("land");
        getSelection().setBaseAndExtent(node, start, node, start + 4);
    }""")
    assert page.evaluate("getSelection().toString()") == "land"
    assert check_files(page) == room
    assert check_files(page, private=True) == original.splitlines()
    preview(page, "jsonl", True)
    page.keyboard.press("Escape")
    assert page.locator("#open:focus").count() == 1
    check_closed(page)
    preview(page, "jsonl", True)
    page.locator("#noor").click()
    check_closed(page, "Noor")
    assert "discarded" in status.inner_text()
    assert check_files(page, "Noor", note=False) == [line for line in room if NOTE not in line]
    assert check_files(page, "Noor", note=False, private=True) == log.text_content().splitlines()

    for extension in ("txt", "jsonl"):
        page.locator("#reset").click()
        preview(page, extension, True)
        page.locator("#details").click()
        check_closed(page)
        assert "discarded" in status.inner_text() and NOTE not in page.locator("body").inner_text()
        check_files(page, note=False, private=True)
        preview(page, extension, True)
        page.locator("#access").click()
        check_closed(page)
        assert "discarded" in status.inner_text() and "can no longer read" in status.inner_text()
        assert page.locator("#open").is_hidden()
        assert not any(page.locator(key).text_content() for key in ("#source", "#summary", "#log"))
        visible = page.locator("body").inner_text()
        hidden = (ADA, NOOR, BOTH, NOTE, POST, MENTION, "k41", "entries")
        assert all(x not in visible for x in hidden)
        page.locator("#access").click()
        check_closed(page)
        assert "fresh export" in status.inner_text()
        check_files(page, note=False)
        preview(page, extension, True)
        page.locator("#remove").click()
        check_closed(page)
        assert "discarded" in status.inner_text() and POST not in log.text_content()
        check_files(page, note=False, post=False, private=True)
        page.locator("#noor").click()
        check_files(page, "Noor", note=False, post=False, private=True)

    # Bypass the UI notification to exercise the final read just before saving.
    for change in (
        "grants.Ada.room=false", "grants.Ada.details=false", 'words.delete("check")', "revision++"
    ):
        page.locator("#reset").click()
        preview(page, "jsonl", True)
        page.evaluate(change)
        page.locator("#download").click()
        check_closed(page)
        assert "discarded" in status.inner_text(), change

    # Plant synthetic words on excluded rows and extra fields of permitted rows.
    page.evaluate("""() => {
        const facts = pages[0], text = "forbidden";
        for (const kind of ["worktree", "draft", "transcript"])
            facts.push({time: "17:07", author: "ada", kind, text});
        facts.push({time: "17:07", readers: ["@scout"], kind: "reply", text});
        facts.find(f => f.post === "gone").text = text;
        facts[0].draft = facts[1].transcript = facts[3].worktree = text;
    }""")
    page.locator("#reset").click()
    assert log.text_content() == original
    check_files(page)
    check_files(page, private=True)


def check_layouts(page):
    for width, height in LAYOUTS:
        page.set_viewport_size({"width": width, "height": height})
        page.locator("#reset").click()
        check_width(page)
        for extension in ("txt", "jsonl"):
            preview(page, extension, True)
            assert page.locator("#log").evaluate("log => log.scrollTop") == 0
            for selector in ("#source", "#log span" if extension == "jsonl" else "#log"):
                assert page.locator(selector).evaluate_all("""elements => elements.every(el => {
                    const node = el.firstChild, start = node.data.indexOf("2026-12-17");
                    if (start < 0) return false;
                    const date = new Range();
                    date.setStart(node, start);
                    date.setEnd(node, start + 10);
                    return date.getClientRects().length === 1;
                })"""), (width, extension, selector)
            page.keyboard.press("Shift+Tab")
            assert page.locator("#log:focus").count() == 1
            page.keyboard.press("End")
            page.wait_for_function("""() => {
                const log = document.querySelector("#log");
                return log.scrollTop + log.clientHeight >= log.scrollHeight - 1;
            }""")
            page.keyboard.press("Escape")
            assert page.locator("#open:focus").count() == 1
        preview(page, "txt")
        page.locator("#details").click()
        check_width(page)
        preview(page, "jsonl", True)
        page.locator("#access").click()
        check_width(page)


def main():
    errors, downloads = [], []
    with sync_playwright() as playwright:
        chromium = os.getenv("CHROMIUM_PATH") or None
        with playwright.chromium.launch(executable_path=chromium) as browser:
            page = browser.new_page(offline=True, timezone_id="Pacific/Kiritimati")
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
            page.on("request", lambda request: errors.append(request.url))
            page.on("download", lambda event: downloads.append(event.suggested_filename))
            page.set_content(HTML.read_text(encoding="utf-8"))
            check_history(page)
            check_layouts(page)
            assert not errors, errors
            assert len(downloads) == 30, downloads
    print(f"Checked {len(downloads)} downloads and {len(LAYOUTS)} layouts offline.")


if __name__ == "__main__":
    main()
