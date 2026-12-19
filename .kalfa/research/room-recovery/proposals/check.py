"""Local experiment for #3751. Run with python3 check.py. No network or real turns."""

import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from copy import deepcopy
from itertools import permutations
from threading import Barrier

HERE = Path(__file__).resolve().parent


def initial():
    return dict(
        routes={
            "land": dict(source="t7-1", event="done", target="after-1", input="check",
                         mapping="head", cap=1, payer=None),
            "review": dict(source="ci-1", event="passed", target="reviewer-1", input="check",
                           mapping="head", cap=None, payer="Ada"),
        },
        owners={"Scout": "Ada", "Forge": "Ada"}, denied=[], budget_ok=True,
        questions={}, decisions={}, edges=[], events=[], sends={}, notes=[],
    )


def transact(path, action, crash=None):
    # One project, one room, one shared flow. An exclusive writer orders local decisions.
    with closing(sqlite3.connect(path, isolation_level=None)) as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("CREATE TABLE IF NOT EXISTS room (id INTEGER PRIMARY KEY, body TEXT)")
        row = db.execute("SELECT body FROM room WHERE id=1").fetchone()
        state = json.loads(row[0]) if row else initial()
        result = action(state)
        db.execute("REPLACE INTO room VALUES(1, ?)", (json.dumps(state),))
        if crash == "before":
            os._exit(41)
        db.commit()
        if crash == "after":
            os._exit(42)
        return result


def events(s, route):
    return [e for e in s["events"] if e["source"] == route["source"] and e["event"] == route["event"]]


def snapshot(s, lane, history=True):
    # Two disjoint effects in this experiment. Keep removed edges to detect an intervening undo.
    return deepcopy([s["routes"][lane], [e for e in s["edges"]
                                         if e["lane"] == lane and (history or e["active"])]])


def propose(s, q="q1", lane="land", agent="Scout", history=True, asker="Ada"):
    assert q not in s["questions"]
    s["questions"][q] = dict(asker=asker, proposer=agent, owner=s["owners"][agent],
                             lane=lane, shown=snapshot(s, lane, history),
                             answer=None, disposition=None)


def revoke(s, person):
    # A terminal revocation can occur while every prompt is closed.
    s["denied"].append(person)
    for p in s["questions"].values():
        if not p["disposition"] and person in (p["asker"], p["proposer"], p["owner"]):
            p["disposition"] = ["revoked"]


def connect(s, lane, authors, proposer=None):
    route = s["routes"][lane]
    edge = dict(id=len(s["edges"]) + 1, lane=lane, route=deepcopy(route), active=True,
                start=len(events(s, route)), authors=authors,
                owners={proposer: s["owners"][proposer]} if proposer else {})
    s["edges"].append(edge)
    return ["installed", edge["id"], edge["start"]]


def approve(s, q="q1", send="1", actor="Ada", issuer="prompt-1", target="room-1",
            history=True, unchecked=False):
    # Assume issuer, actor and original body are authenticated before entry.
    key, body = json.dumps([issuer, send]), [actor, target, "approve", q]
    saved = s["decisions"].get(key)
    if saved:
        return saved["result"] if saved["body"] == body else ["conflict"]
    proposal = s["questions"].get(q)
    if target != "room-1" or not proposal or proposal["disposition"]:
        result = ["closed"]
    elif actor != proposal["owner"]:
        result = ["denied"]  # A wrong responder cannot retire another person's question.
    else:
        lane, owner, agent = (proposal[k] for k in ("lane", "owner", "proposer"))
        authors = [proposal["asker"], agent, owner, actor]
        route, prior = proposal["shown"]
        current, wiring = snapshot(s, lane, history)
        live = [e for e in wiring if e["active"]]
        if s["owners"].get(agent) != owner or set(authors) & set(s["denied"]):
            result = ["revoked"]
        elif route != current:
            result = ["changed"]
        elif lane == "land" and events(s, route):
            result = ["ended"]
        elif not unchecked and prior != wiring:
            # One new equivalent connection, with its original author and boundary.
            if (not any(e["active"] for e in prior) and len(live) == 1 and
                    live[0]["route"] == route and wiring == prior + live):
                e = live[0]
                result = ["already connected", e["id"], e["authors"], e["start"]]
            else:
                result = ["changed"]
        else:
            result = connect(s, lane, authors, agent)
            proposal["answer"] = dict(actor=actor, result=result)
        proposal["disposition"] = result
    s["decisions"][key] = dict(body=body, result=result)
    return result


def emit(s, lane="land", head="c11", sender="Ada"):
    route = s["routes"][lane]
    assert lane != "land" or not events(s, route)
    owners = {sender: s["owners"][sender]} if sender in s["owners"] else {}
    s["events"].append(dict(source=route["source"], event=route["event"], head=head,
                            sender=sender, owners=owners))


def deliver(s):
    # Record local decisions for each distinct edge and event, never a provider charge.
    for edge in s["edges"]:
        route = edge["route"]
        if not edge["active"]:
            continue
        for pos, event in enumerate(events(s, route), 1):
            key = f"{edge['id']}/{pos}"
            if pos <= edge["start"] or key in s["sends"]:
                continue
            actors = edge["authors"] + [event["sender"], *event["owners"].values()]
            allowed = (s["routes"][edge["lane"]] == route and
                       all(s["owners"].get(k) == v for source in (edge, event)
                           for k, v in source["owners"].items()) and
                       not set(actors) & set(s["denied"]) and
                       (route["payer"] is None or s["budget_ok"]))
            s["sends"][key] = dict(head=event["head"], actors=actors, allowed=allowed,
                                   payer=route["payer"])
    return [d["head"] for d in s["sends"].values() if d["allowed"]]


class Trials(unittest.TestCase):
    def test_unanswered_then_lost_reply(self):
        with tempfile.TemporaryDirectory(dir=HERE) as tmp:
            path = Path(tmp) / "project.db"

            def child(action, expected):
                p = subprocess.run([sys.executable, str(Path(__file__).resolve()), str(path), action])
                self.assertEqual(p.returncode, expected)

            child("propose", 0)  # No live Scout session or issuing process remains.
            child("before", 41)
            s = transact(path, lambda s: s)
            self.assertEqual((s["questions"]["q1"]["answer"], s["edges"], s["decisions"]), (None, [], {}))
            self.assertEqual(transact(path, lambda s: approve(s, actor="Noor", issuer="prompt-2")), ["denied"])
            child("after", 42)
            transact(path, emit)
            self.assertEqual(transact(path, approve), ["installed", 1, 0])
            self.assertEqual(transact(path, deliver), ["c11"])
            self.assertEqual(transact(path, deliver), ["c11"])
            s = transact(path, lambda s: s)
            self.assertEqual(len(s["edges"]), 1)
            q = s["questions"]["q1"]
            self.assertEqual((q["asker"], q["proposer"], q["answer"]["actor"]), ("Ada", "Scout", "Ada"))

    def test_request_and_question_identity(self):
        s = initial()
        propose(s)
        self.assertEqual(approve(s, actor="Noor"), ["denied"])
        self.assertIsNone(s["questions"]["q1"]["disposition"])
        self.assertEqual(approve(s, actor="Noor"), ["denied"])
        self.assertEqual(approve(s, issuer="prompt-2"), ["installed", 1, 0])
        s["edges"][0]["active"] = False
        s["routes"]["land"]["target"] = "after-2"
        propose(s, "q2")
        self.assertEqual(approve(s, issuer="prompt-2"), ["installed", 1, 0])
        for override in (dict(q="q2"), dict(actor="Noor"), dict(target="room-2")):
            self.assertEqual(approve(s, issuer="prompt-2", **override), ["conflict"])
        self.assertEqual(approve(s, send="2"), ["closed"])
        self.assertIsNone(s["questions"]["q2"]["answer"])
        self.assertFalse(any(e["active"] for e in s["edges"]))

    def test_duplicate_before_approval_and_unsafe_control(self):
        for author in ("Ada", "Noor"):
            for unsafe in (True, False):
                s = initial()
                propose(s, lane="review")
                connect(s, "review", [author])
                result = approve(s, unchecked=unsafe)
                if not unsafe:
                    self.assertEqual(result, ["already connected", 1, [author], 0])
                    self.assertEqual(s["questions"]["q1"]["disposition"], result)
                    self.assertIsNone(s["questions"]["q1"]["answer"])
                emit(s, "review")
                self.assertEqual(deliver(s), ["c11"] * (2 if unsafe else 1))
                self.assertEqual(s["edges"][0]["authors"], [author])

    def test_unrelated_edit(self):
        s = initial()
        propose(s)
        s["notes"].append("Noor posted a finding")
        connect(s, "review", ["Noor"])
        self.assertEqual(approve(s), ["installed", 2, 0])

    def test_prior_result_survives_undo_and_replacement(self):
        with tempfile.TemporaryDirectory(dir=HERE) as tmp:
            path = Path(tmp) / "project.db"
            transact(path, lambda s: propose(s, lane="review"))
            transact(path, lambda s: emit(s, "review", "c12"))
            transact(path, lambda s: connect(s, "review", ["Noor"]))
            child = subprocess.run([sys.executable, str(Path(__file__).resolve()), str(path), "after"])
            self.assertEqual(child.returncode, 42)

            def undo(s):
                s["edges"][0]["active"] = False
                s["routes"]["review"]["target"] = "reviewer-2"

            transact(path, undo)
            result = ["already connected", 1, ["Noor"], 1]
            self.assertEqual(transact(path, approve), result)
            self.assertEqual(transact(path, lambda s: approve(s, send="2")), ["closed"])
            transact(path, lambda s: emit(s, "review", "c13"))
            self.assertEqual(transact(path, deliver), [])
            q = transact(path, lambda s: s["questions"]["q1"])
            self.assertEqual((q["disposition"], q["answer"]), (result, None))

    def test_asker_and_agent_owner_are_distinct(self):
        s = initial()
        propose(s, asker="Noor")
        self.assertEqual(approve(s, actor="Noor", issuer="prompt-2"), ["denied"])
        self.assertIsNone(s["questions"]["q1"]["disposition"])
        self.assertEqual(approve(s), ["installed", 1, 0])
        q = s["questions"]["q1"]
        self.assertEqual((q["asker"], q["proposer"], q["owner"], q["answer"]["actor"]),
                         ("Noor", "Scout", "Ada", "Ada"))
        emit(s)
        revoke(s, "Noor")
        self.assertEqual(deliver(s), [])
        self.assertIn("Noor", s["sends"]["1/1"]["actors"])

    def test_revocation_cannot_be_undone_by_regrant(self):
        for who in ("Scout", "Noor", "Ada"):
            for observed_at_answer in (False, True):
                s = initial()
                propose(s, asker="Noor")
                if observed_at_answer:
                    s["denied"].append(who)
                    self.assertEqual(approve(s), ["revoked"])
                else:
                    revoke(s, who)
                s["denied"].remove(who)
                self.assertEqual(approve(s), ["revoked"] if observed_at_answer else ["closed"])
                self.assertEqual(approve(s, send="2"), ["closed"])
                q = s["questions"]["q1"]
                self.assertEqual((q["disposition"], q["answer"]), (["revoked"], None))
                self.assertFalse(s["edges"])
                propose(s, "q2", asker="Noor")
                self.assertEqual(approve(s, "q2", "3"), ["installed", 1, 0])

    def test_replacement_never_adopts_an_old_question(self):
        for field in ("source", "target"):
            s = initial()
            propose(s)
            s["routes"]["land"][field] += "-replacement"
            self.assertEqual(approve(s), ["changed"])
            propose(s, "q2")
            self.assertEqual(approve(s, send="2"), ["closed"])
            self.assertEqual(approve(s, "q2", "3"), ["installed", 1, 0])
            self.assertEqual(approve(s), ["changed"])
            self.assertIsNone(s["questions"]["q1"]["answer"])
            self.assertEqual(len(s["edges"]), 1)

    def test_added_then_removed_and_unsafe_control(self):
        for history in (False, True):
            s = initial()
            propose(s, history=history)
            connect(s, "land", ["Noor"])
            s["edges"][0]["active"] = False
            result = approve(s, history=history)
            if history:
                self.assertEqual(result, ["changed"])
                self.assertEqual(s["questions"]["q1"]["disposition"], result)
                self.assertIsNone(s["questions"]["q1"]["answer"])
                self.assertEqual(approve(s, send="2"), ["closed"])
            emit(s)
            self.assertEqual(deliver(s), [] if history else ["c11"])

    def test_changes_while_approval_waits(self):
        for field, value in dict(source="ci-2", target="reviewer-2", input="another",
                                 mapping="another", payer="Noor", cap=2).items():
            with self.subTest(field=field):
                s = initial()
                propose(s, lane="review")
                s["routes"]["review"][field] = value
                self.assertEqual(approve(s), ["changed"])
                self.assertFalse(s["edges"])
        for who in ("Ada", "Scout", "new owner"):
            s = initial()
            propose(s)
            if who == "new owner":
                s["owners"]["Scout"] = "Noor"
            else:
                s["denied"].append(who)
            self.assertEqual(approve(s), ["revoked"])
            self.assertFalse(s["edges"])

    def test_race_both_proposals_and_completion(self):
        for order in permutations(("q1", "q2", "done")):
            s = initial()
            propose(s)
            propose(s, "q2", agent="Forge")
            for action in order:
                if action == "done":
                    emit(s)
                else:
                    approve(s, action, action)
            expected = int(order[0] != "done")
            self.assertEqual(len(s["edges"]), expected)
            self.assertEqual(deliver(s), ["c11"] * expected)
            self.assertEqual(deliver(s), ["c11"] * expected)

    def test_two_confirmations_of_a_second_edge(self):
        s = initial()
        connect(s, "review", ["Noor"])
        propose(s, lane="review")
        propose(s, "q2", "review", "Forge")
        self.assertEqual(approve(s), ["installed", 2, 0])
        self.assertEqual(approve(s, "q2", "2"), ["changed"])
        emit(s, "review")
        self.assertEqual(deliver(s), ["c11", "c11"])

    def test_same_count_different_author(self):
        s = initial()
        connect(s, "review", ["Noor"])
        propose(s, lane="review")
        s["edges"][0]["active"] = False
        connect(s, "review", ["Ada"])
        self.assertEqual(approve(s), ["changed"])
        emit(s, "review")
        self.assertEqual(deliver(s), ["c11"])

    def test_concurrent_writers(self):
        with tempfile.TemporaryDirectory(dir=HERE) as tmp, ThreadPoolExecutor(3) as pool:
            for attempt in range(12):
                path = Path(tmp) / f"race-{attempt}.db"
                transact(path, propose)
                transact(path, lambda s: propose(s, "q2", agent="Forge"))
                ready = Barrier(3)

                def race(action):
                    ready.wait()
                    return transact(path, action)

                actions = [approve, lambda s: approve(s, "q2", "2"), emit]
                a, b, _ = pool.map(race, actions)
                winners = sum(x[0] == "installed" for x in (a, b))
                self.assertLessEqual(winners, 1)
                if not winners:
                    self.assertEqual((a, b), (["ended"], ["ended"]))
                self.assertEqual(transact(path, deliver), ["c11"] * winners)
                self.assertEqual(transact(path, deliver), ["c11"] * winners)

    def test_repeatable_source_and_live_start(self):
        s = initial()
        propose(s, lane="review")
        emit(s, "review", "c12")
        self.assertEqual(approve(s), ["installed", 1, 1])
        emit(s, "review", "c13")
        self.assertEqual(approve(s), ["installed", 1, 1])
        self.assertEqual(deliver(s), ["c13"])

    def test_current_checks_at_delivery(self):
        for change in ("Ada", "Scout", "Forge", "owner", "sender owner", "budget", "payer", "target"):
            s = initial()
            propose(s, lane="review")
            approve(s)
            emit(s, "review", sender="Forge")
            if change == "budget":
                s["budget_ok"] = False
            elif change == "owner":
                s["owners"]["Scout"] = "Noor"
            elif change == "sender owner":
                s["owners"]["Forge"] = "Noor"
            elif change in ("payer", "target"):
                s["routes"]["review"][change] = "Noor" if change == "payer" else "reviewer-2"
            else:
                s["denied"].append(change)
            self.assertEqual(deliver(s), [])
            self.assertEqual(len(s["sends"]), 1)


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[2] in ("propose", "before", "after"):
        op = sys.argv[2]
        transact(sys.argv[1], propose if op == "propose" else approve, crash=op)
    else:
        unittest.main(verbosity=2)
