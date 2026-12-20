"""Exercise the shared-flow prototype in offline Chromium."""

import os
from pathlib import Path

from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
SIZES = [(1230, 930), (768, 780), (390, 844), (320, 570)]
# One visible result per guided step, in the order offered by the page.
CASES = [
    ("c5 merged",),
    ("Waiting for Ada", "release --answer q42 --head c5", "Ada released c5"),
    ("All three attempts will fail", "blocked!"),
    ("c4 to c5", "Old proposal refused", "Fresh preview", "c6 merged"),
    ("now requires a human review", "Fresh preview", "Delivery needs a human", "Noor reviewed c5"),
    ("will lose its reply", "Reply lost", "Room recovered", "Original decision", "Original decision"),
    ("Ada saved her personal script", "release --answer q42 --head c5", "t7 blocked on c6"),
]


def check(page):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda request: errors.append(f"Unexpected request {request.url}"))
    page.set_content((HERE / "shared-flow-controls.html").read_text(encoding="utf-8"))
    room = page.locator("#room")

    def press(action, scope="#room"):
        control = page.locator(f'{scope} button[data-action="{action}"]')
        assert control.is_enabled(), action
        control.press("Enter")

    def check_focus():
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        focus = page.locator(":focus").bounding_box()
        assert focus and focus["y"] >= -1, focus
        assert focus["y"] + focus["height"] <= page.viewport_size["height"] + 1, focus
        before = page.evaluate("[state, step]")
        page.keyboard.press("Enter")
        assert page.evaluate("[state, step]") == before, "Enter advanced twice"

    assert page.locator("#cases button").count() == len(CASES)
    for width, height in SIZES:
        page.set_viewport_size({"width": width, "height": height})
        for case, steps in enumerate(CASES):
            press(f"case{case}", "#cases")
            check_focus()
            assert page.locator('#guide button[data-action^="step"]').count() == len(steps)
            for index, expected in enumerate(steps):
                press(f"step{index}", "#guide")
                assert expected in room.inner_text(), (width, case, index, expected)
                check_focus()
            if case == 5:
                assert page.evaluate("state.run.spent") == 4
        print(f"{width}×{height} passed all seven keyboard walkthroughs")

    # The last walkthrough expires a release before Delivery starts watching.
    page.locator("details summary").click()
    blocked = page.evaluate("state.run")
    assert blocked["stage"] == "noRoute" and blocked["spent"] == 4
    for action in ("refresh", "accept", "live", "retry", "recover"):
        press(action, "#free")
        assert page.evaluate("state.run") == blocked

    # After ready, three outside commits can start reviews. Recovery keeps that count.
    press("case4", "#cases")
    for index in range(3):
        press(f"step{index}", "#guide")
    for count in range(1, 5):
        press("head", "#free")
        if count == 2:
            press("recover", "#free")
        run = page.evaluate("state.run")
        assert run["stage"] == ("review" if count <= 3 else "stopped")
        assert run["replaced"] == min(count, 3)
        assert run["spent"] == 4 + min(count, 3)

    def download(filename, expected):
        press("after")
        assert (room.locator("pre.whole").text_content() + "\n").encode() == expected
        before = page.evaluate("state")
        with page.expect_download() as saved:
            press("download")
        assert saved.value.suggested_filename == filename
        assert saved.value.path().read_bytes() == expected
        assert page.evaluate("state") == before

    for case, filename in enumerate(("hands_off.fab", "ready_for_me.fab", "prototype.fab")):
        press(f"case{case}", "#cases")
        press("start")
        assert "/users/ada" not in room.inner_text()
        download(filename, (HERE / "flows" / filename).read_bytes())

    press("case0", "#cases")
    for remaining in range(3, -1, -1):
        press("less")
        assert room.locator("output").inner_text() == str(remaining)
    assert "@reviewer: changes  -> stopped!" in room.locator("pre.diff").text_content()
    for _ in range(5):
        press("more")
    edited = (HERE / "flows/hands_off.fab").read_bytes().replace(b"max 4", b"max 5")
    download("hands_off.fab", edited)
    room.locator('input[value="future"]').check()
    assert "/users/ada/land.fab" in room.inner_text() and "profile.fab" in room.inner_text()
    download("hands_off.fab", edited)
    press("accept")
    assert page.evaluate("state.run") is None
    assert (page.evaluate("state.saved") + "\n").encode() == edited

    press("case0", "#cases")
    press("noor", "#free")
    assert "cannot accept" in room.inner_text()
    press("busy", "#free")
    press("accept")
    assert "already reserved" in room.inner_text() and page.evaluate("state.run") is None
    press("busy", "#free")
    press("limit", "#free")
    assert "fresh proposal" in room.inner_text()
    press("refresh")
    press("accept")
    check_focus()
    assert "$3 reported" in room.inner_text() and "$2 budget" in room.inner_text()
    assert not errors, errors
    print("Release, replacement, file, permission and budget checks passed")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH") or None)
        try:
            check(browser.new_page(offline=True))
        finally:
            browser.close()
