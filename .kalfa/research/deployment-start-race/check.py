"""python3 check.py (Python 3.8+, assertions enabled). B replaces build A and keeps ci.

One approved plan, one host request at most, one t7 choice of A, one ci.
Each Ledger decision is atomic. The handler dies after sending. A read on
wake sees the actual version at that instant. The proof event assumes the
version is available and no earlier write or instance can affect the changed
work. Old processes can still be alive. No host, payment, retry or real crash
is tested.
"""
from itertools import permutations
from json import dumps, loads

if not __debug__:
    raise SystemExit("Run python3 check.py with assertions enabled.")


def insert(steps, event, first=0):
    for i in range(first, len(steps) + 1):
        yield steps[:i] + (event,) + steps[i:]


def cases():
    # A paused run needs A even before its restart. A new start commits
    # before dispatch. Either claim makes the switch refuse without sending.
    for order in permutations(("switch", "t7", "ci")):
        yield order, True, None
        if order.index("t7") < order.index("switch"):
            yield order, False, None

    # Switch wins. The host either applies B or finally fails and leaves A.
    for outcome in ("A", "B"):
        for pair in permutations(("read", "host")):
            steps = ("switch", "send", *pair, "proof")
            for launch in insert(steps, "t7", first=1):
                for order in insert(launch, "ci"):
                    yield order, False, outcome


def stranded(order, paused, outcome, reopen):
    live = "A"
    saved = dict(change="ready", needs={"t7": "A"} if paused else {}, request=None)
    for i, event in enumerate(order):
        if event == "switch":
            saved["change"] = "refused" if "A" in saved["needs"].values() else "pending"
        elif event == "send":
            assert saved["change"] == "pending"
            saved = loads(dumps(saved))  # Replacement handler has only the Ledger.
        elif event == "read" and reopen and live == "A":
            saved["change"] = "failed"  # Unsafe guess after a lost reply.
        elif event == "host":
            live = outcome
        elif event == "proof":
            saved["change"] = "installed" if live == "B" else "failed"
        elif event == "t7":
            if paused:
                assert saved["needs"]["t7"] == "A"
            saved["request"] = "waiting"
        elif event == "ci":
            saved["needs"]["ci"] = "ci"

        if saved["request"] == "waiting" and saved["change"] != "pending":
            if saved["change"] == "installed":
                saved["request"] = "ask again"
            else:
                saved["needs"]["t7"] = "A"
                saved["request"] = "committed"

        seen = order[:i + 1]
        if "ci" in seen:
            assert saved["needs"]["ci"] == "ci"
        if not reopen and outcome and "switch" in seen and "proof" not in seen:
            assert saved["change"] == "pending" and "t7" not in saved["needs"]
            if "t7" in seen:
                assert saved["request"] == "waiting"
        if not set(saved["needs"].values()) <= {live, "ci"}:
            return seen

    if outcome is None:
        assert saved["change"] == "refused"
    assert saved["request"] == ("ask again" if live == "B" else "committed")
    return None


trials = list(cases())
assert len(set(trials)) == len(trials) == 149
for reopen in (True, False):
    losses = [trace for case in trials if (trace := stranded(*case, reopen))]
    late = sum(trace[-1] == "host" for trace in losses)
    assert (late, len(losses) - late) == ((21, 7) if reopen else (0, 0))
    print("reopen on A" if reopen else "wait for proof", len(losses), "stranded of", len(trials))
    if losses:
        print(late, "lost A after commit,", len(losses) - late, "committed after A was gone")
        witness = ("switch", "send", "read", "t7", "host")
        assert witness in losses
        print("switch accepted -> send B -> wake reads A -> commit t7 on A -> host removes A")
