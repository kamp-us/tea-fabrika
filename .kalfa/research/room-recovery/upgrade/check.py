"""python3 check.py  (standard library). Design model only, no runner or real IO.

A and B are versions of the flow program. The change only fixes a defect in A.
One transition is one atomic, durable decision. JSON round trips simulate wake.
A defunct life is abstracted away: every approved retry has its own fresh
authorization and crashes again on the same delivery. No external state changes.
"""
from itertools import permutations
from json import dumps, loads


def save(s):
    return loads(dumps(s))


def room():
    return dict(id="F", journal=["start A"], code="A", available="A",
                delivery=None, holds={}, boundary=True, compatible=True)


def start(s, key):
    # A committed choice (even if no pid yet) needs its code until it ends.
    s["holds"][key] = s["code"]


def deliver(s):
    s.update(delivery=["d", s["code"]], boundary=False)


def execute(s):
    name, version = s["delivery"]
    if version not in s["available"]:
        return "missing"
    if version == "A" and name == "d":
        return "crash"
    s["journal"].append(f"{name} done on {version}")
    s.update(delivery=None, boundary=True)
    return "done"


def deploy(s, *, future=False, available="B"):
    # Hypothesis: at a proven compatible persisted cut the same receiver
    # may change the executor of *future* work. No migration of a failed turn.
    move = future and s["boundary"] and s["compatible"] and not s["delivery"]
    code = "B" if move else s["code"]
    required = {code, *s["holds"].values()}
    if s["delivery"]:
        required.add(s["delivery"][1])
    if not required.issubset(available):
        return "refused"
    if code != s["code"]:
        s["journal"].append(f"switch {s['code']} to {code}")
    s.update(code=code, available=available)
    return "installed"


s = room()
deliver(s)
assert execute(s) == "crash"   # zero named children, one interrupted delivery
for future in (False, True):
    for available in ("B", "AB"):
        cut = save(s)
        outcome = deploy(cut, future=future, available=available)
        assert outcome == ("refused" if available == "B" else "installed")
        retry = save(cut)
        assert execute(retry) == "crash" and retry == cut  # fixed point
        print("future switch", future, "offer", available, outcome, "retry d on A crashes")
assert execute(dict(s, available="B")) == "missing"

idle = room()
assert deploy(idle) == "refused"
assert deploy(dict(idle, compatible=False), future=True) == "refused"
assert deploy(dict(idle, boundary=False), future=True) == "refused"
assert deploy(idle, future=True) == "installed"
assert idle["id"] == "F" and idle["journal"] == ["start A", "switch A to B"]
deliver(idle)
assert execute(idle) == "done"
print("idle: lifetime pin refuses B, compatible cut takes B, future d succeeds")

for label in ("paused", "running", "start not yet dispatched"):
    active = room()
    start(active, label)
    assert deploy(active, future=True) == "refused"
    ended = save(active)
    del ended["holds"][label]
    assert ended["code"] == "A"  # prior refusal never auto-activates
    assert deploy(ended, future=True) == "installed"
    assert deploy(active, future=True, available="AB") == "installed"
    start(active, "later")
    assert active["holds"] == {label: "A", "later": "B"}
print("3 kinds of active work: B alone refused, A+B keeps old choices")

# Negative control: preflight/activation race, one committed start.
def race(order, recheck):
    r = room()
    for event in order:
        if event == "start":
            start(r, "t7")
        if event == "check":
            approved = deploy(save(r), future=True) == "installed"
        if event == "activate" and approved:
            if recheck:
                deploy(r, future=True)
            else:
                r.update(code="B", available="B")
        r = save(r)
    return r["holds"]["t7"] not in r["available"]


orders = [o for o in permutations(("check", "start", "activate")) if o.index("check") < o.index("activate")]
assert [o for o in orders if race(o, False)] == [("check", "start", "activate")]
assert not any(race(o, True) for o in orders)
print("start vs deploy: preflight alone strands 1/3 orders, atomic recheck 0/3")

# Same local record, either zero or one external effects so far.
# A fresh, non-idempotent action cannot guarantee one effect in both worlds.
for resend in (0, 1):
    assert {seen + resend for seen in (0, 1)} != {1}
print("unconfirmed action: skipping can lose it, fresh resend can duplicate it")
