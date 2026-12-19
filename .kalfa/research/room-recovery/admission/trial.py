"""Small, independent SQLite model for tea-fabrika issue 3751. Python 3.10+."""

import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from dataclasses import astuple, dataclass, replace
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier


@dataclass(frozen=True)
class Request:
    issuer: str
    asker: str
    number: int = 42
    target: str = "shared-1"
    name: str = "t7"
    action: str = "launch"

    @property
    def key(self):
        return f"{self.issuer}/{self.number}"

    @property
    def body(self):
        return json.dumps(astuple(self))


ada = Request("prompt-a", "Ada")
noor = Request("prompt-n", "Noor")


@contextmanager
def transaction(path):
    # Each call reopens the file. No connection or transaction spans computers.
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        yield db


def one(db, sql, *args):
    return db.execute(sql, args).fetchone()


def race(left, right):
    gate = Barrier(2)

    def run(f):
        gate.wait(timeout=5)
        return f()

    with ThreadPoolExecutor(2) as pool:
        return list(pool.map(run, (left, right)))


def submit(path, req):
    with transaction(path) as db:
        db.execute("CREATE TABLE IF NOT EXISTS local (id PRIMARY KEY, body, state)")
        db.execute("INSERT INTO local VALUES (?, ?, 'waiting')", (req.key, req.body))


def decide(path, req, state):
    with transaction(path) as db:
        return db.execute(
            "UPDATE local SET state=? WHERE id=? AND body=? AND state='waiting'",
            (state, req.key, req.body),
        ).rowcount


def team(path):
    with closing(sqlite3.connect(path)) as db:
        db.executescript("""
            CREATE TABLE project (receiver, state, service, ready);
            INSERT INTO project VALUES ('shared-1', 'live', 'github-1', 1);
            CREATE TABLE access (person PRIMARY KEY, allowed);
            INSERT INTO access VALUES ('Ada', 1), ('Noor', 1);
            CREATE TABLE requests (id PRIMARY KEY, body, decision, outcome);
            CREATE TABLE runs (id PRIMARY KEY, name, starter, service, state);
            CREATE UNIQUE INDEX active ON runs(name) WHERE state != 'ended';
            CREATE TABLE work (id PRIMARY KEY, target, actor);
        """)
    return path


def change(path, sql):
    with transaction(path) as db:
        db.execute(sql)


def read(path, sql, *args):
    with closing(sqlite3.connect(path)) as db:
        return one(db, sql, *args)


def allowed(db, r):
    return one(db, "SELECT allowed FROM access WHERE person=?", r.asker) == (1,)


def destination(db, r):
    if r.action == "launch":
        target, state = one(db, "SELECT receiver, state FROM project")
        return state if r.target == target else "gone"
    run = one(db, "SELECT id FROM runs WHERE name=? AND state='running'", r.name)
    return "live" if run == (r.target,) else "gone"


def deliver(path, r):
    # Caller identity is assumed verified. A receipt row IS the model inbox entry.
    with transaction(path) as db:
        saved = one(db, "SELECT body, decision FROM requests WHERE id=?", r.key)
        if saved and saved[0] != r.body:
            return "conflict"
        if saved and saved[1] != "pending":
            return saved[1]
        state = destination(db, r)
        if not allowed(db, r):
            answer = "denied"
        elif state == "deciding":
            answer = "pending"
        elif state in ("live", "owed"):
            answer = "receipt"
        else:
            answer = "NoProcess"
        db.execute("""INSERT INTO requests VALUES (?, ?, ?, NULL)
                      ON CONFLICT(id) DO UPDATE SET decision=excluded.decision""",
                   (r.key, r.body, answer))
        return answer


def take(path, r):
    with transaction(path) as db:
        decision, outcome = one(db, "SELECT decision, outcome FROM requests WHERE id=? AND body=?",
                                r.key, r.body)
        if decision != "receipt" or outcome:
            return outcome or decision
        state = destination(db, r)
        if state == "gone":
            outcome = "ended before processing"
        elif state != "live":
            return "held"
        elif not allowed(db, r):
            outcome = "denied"
        elif r.action == "input":
            db.execute("INSERT INTO work VALUES (?, ?, ?)", (r.key, r.target, r.asker))
            outcome = "taken"
        elif one(db, "SELECT 1 FROM runs WHERE name=? AND state!='ended'", r.name):
            outcome = "taken name"
        else:
            service, ready = one(db, "SELECT service, ready FROM project")
            if not service:
                outcome = "missing declaration"
            else:
                state = "running" if ready else "waiting"
                db.execute("INSERT INTO runs VALUES (?, ?, ?, ?, ?)",
                           (r.key, r.name, r.asker, service, state))
                if ready:
                    db.execute("INSERT INTO work VALUES (?, ?, ?)", (r.key, r.key, r.asker))
                outcome = "started"
        db.execute("UPDATE requests SET outcome=? WHERE id=?", (outcome, r.key))
        return outcome


def recover_service(path):
    with transaction(path) as db:
        service, ready = one(db, "SELECT service, ready FROM project")
        for rid, expected, starter in db.execute(
            "SELECT id, service, starter FROM runs WHERE state='waiting'"
        ).fetchall():
            if expected != service:
                db.execute("UPDATE runs SET state='ended' WHERE id=?", (rid,))
            elif ready and one(db, "SELECT allowed FROM access WHERE person=?", starter) == (1,):
                db.execute("UPDATE runs SET state='running' WHERE id=?", (rid,))
                db.execute("INSERT INTO work VALUES (?, ?, ?)", (rid, rid, starter))


def issuer_test(folder):
    path = folder / "ada.sqlite"
    project = team(folder / "issuer-team.sqlite")
    # Broken variant. Two readers make a promise on an earlier observation.
    submit(path, ada)
    assert read(path, "SELECT state FROM local") == ("waiting",)  # dispatch sees waiting
    assert read(path, "SELECT state FROM local") == ("waiting",)  # cancel sees waiting
    change(path, "UPDATE local SET state='dispatched'")
    assert deliver(project, ada) == "receipt"
    change(path, "UPDATE local SET state='canceled'")
    assert read(path, "SELECT state FROM local") == ("canceled",)
    assert take(project, ada) == "started"
    print("COUNTEREXAMPLE  unchecked writes reported cancellation, but the project started t7")

    for i in range(26):
        r = replace(ada, number=i)
        submit(path, r)
        def dispatch():
            return decide(path, r, "dispatched")

        def cancel():
            return decide(path, r, "canceled")

        if i == 0:
            sent, canceled = dispatch(), cancel()
        elif i == 1:
            canceled, sent = cancel(), dispatch()
        else:
            sent, canceled = race(dispatch, cancel)
        assert sent + canceled == 1
        expected = "dispatched" if sent else "canceled"
        assert read(path, "SELECT state FROM local WHERE id=?", r.key) == (expected,)
        assert dispatch() == cancel() == 0
    print("PASS  issuer cancellation vs dispatch in both orders and 24 two-writer races")


def contention_test(folder):
    for i in range(26):
        path = team(folder / f"race-{i}.sqlite")
        change(path, "UPDATE project SET state='deciding'")
        assert deliver(path, ada) == take(path, ada) == "pending"
        change(path, "UPDATE project SET state='owed'")
        assert deliver(path, ada) == deliver(path, noor) == "receipt"
        assert take(path, ada) == "held"
        assert read(path, "SELECT count(*) FROM runs") == (0,)
        change(path, "UPDATE project SET state='live'")
        if i < 2:
            first, second = (ada, noor) if i == 0 else (noor, ada)
            assert take(path, first) == "started"
            assert take(path, second) == "taken name"
        else:
            assert sorted(race(lambda: take(path, ada), lambda: take(path, noor))) == ["started", "taken name"]
        assert read(path, "SELECT count(*) FROM runs") == (1,)
        assert read(path, "SELECT count(*) FROM work") == (1,)
        assert sorted(take(path, r) for r in (ada, noor)) == ["started", "taken name"]
    print("PASS  pending, receipt, start and a contested t7 in both orders and 24 two-writer races")


def retry_test(folder):
    path = team(folder / "retry.sqlite")
    assert deliver(path, ada) == "receipt"  # drop the reply
    assert take(path, ada) == "started"
    change(path, "UPDATE access SET allowed=0 WHERE person='Noor'")
    assert deliver(path, noor) == "denied"
    change(path, "UPDATE access SET allowed=1")
    assert deliver(path, noor) == "denied"
    new = replace(noor, number=43, name="t8")
    assert deliver(path, new) == "receipt"
    change(path, "UPDATE access SET allowed=0 WHERE person='Noor'")
    assert take(path, new) == "denied"
    assert deliver(path, new) == "receipt"
    assert read(path, "SELECT count(*) FROM runs") == (1,)
    assert deliver(path, replace(ada, asker="Noor")) == "conflict"
    assert deliver(path, replace(ada, name="t9")) == "conflict"
    change(path, "UPDATE project SET receiver='shared-2'")
    assert deliver(path, ada) == "receipt"
    assert deliver(path, replace(ada, number=44)) == "NoProcess"
    assert deliver(path, replace(ada, target="shared-2")) == "conflict"
    assert read(path, "SELECT count(*) FROM work") == (1,)
    print("PASS  lost receipt, final denial, revocation after receipt, changed body and old receiver")


def rollback_test(folder):
    path = team(folder / "rollback.sqlite")
    assert deliver(path, ada) == "receipt"
    change(path, """CREATE TRIGGER interrupt BEFORE UPDATE OF outcome ON requests
                    BEGIN SELECT RAISE(ABORT, 'interrupted start'); END""")
    try:
        take(path, ada)
    except sqlite3.IntegrityError as error:
        assert str(error) == "interrupted start"
    else:
        raise AssertionError("injected failure did not fire")
    assert read(path, "SELECT count(*) FROM runs") == (0,)
    assert read(path, "SELECT count(*) FROM work") == (0,)
    assert read(path, "SELECT decision, outcome FROM requests") == ("receipt", None)
    change(path, "DROP TRIGGER interrupt")
    assert race(lambda: take(path, ada), lambda: take(path, ada)) == ["started", "started"]
    assert read(path, "SELECT count(*) FROM runs") == (1,)
    assert read(path, "SELECT count(*) FROM work") == (1,)
    print("PASS  interrupted start rolled back, two retries found one run and one work record")


def independent_test(folder):
    path = team(folder / "independent.sqlite")
    first = replace(ada, name="t8")
    assert deliver(path, first) == "receipt" and take(path, first) == "started"
    change(path, "UPDATE project SET state='owed'")
    assert deliver(path, noor) == "receipt" and take(path, noor) == "held"
    direct = replace(noor, number=43, target=first.key, name="t8", action="input")
    assert deliver(path, direct) == "receipt" and take(path, direct) == "taken"
    change(path, "UPDATE project SET state='exhausted'")
    assert deliver(path, replace(noor, number=44)) == "NoProcess"
    assert deliver(path, noor) == "receipt"
    untouched = replace(direct, number=47)
    assert deliver(path, untouched) == "receipt"
    change(path, "UPDATE runs SET state='ended'")
    change(path, "UPDATE project SET state='live'")
    assert deliver(path, replace(noor, number=44)) == "NoProcess"
    fresh = replace(first, number=45)
    assert deliver(path, fresh) == "receipt" and take(path, fresh) == "started"
    assert take(path, untouched) == "ended before processing"
    assert deliver(path, untouched) == "receipt"
    assert deliver(path, replace(direct, number=46)) == "NoProcess"
    assert deliver(path, direct) == "receipt"
    assert take(path, noor) == "started"
    assert read(path, "SELECT count(*) FROM work WHERE target=?", fresh.key) == (1,)
    print("PASS  healthy direct input, exhausted receiver, resumed launch and no redirect after name reuse")


def service_test(folder):
    for result in ("ready", "replaced", "missing", "revoked"):
        path = team(folder / f"service-{result}.sqlite")
        change(path, "UPDATE project SET ready=0")
        if result == "missing":
            change(path, "UPDATE project SET service=NULL")
        assert deliver(path, ada) == "receipt"
        if result == "missing":
            assert take(path, ada) == "missing declaration"
            assert read(path, "SELECT count(*) FROM runs") == (0,)
            continue
        assert take(path, ada) == "started"
        assert read(path, "SELECT name, state FROM runs") == ("t7", "waiting")
        assert read(path, "SELECT count(*) FROM work") == (0,)
        assert deliver(path, noor) == "receipt" and take(path, noor) == "taken name"
        if result == "replaced":
            change(path, "UPDATE project SET service='github-2'")
        if result == "revoked":
            change(path, "UPDATE access SET allowed=0 WHERE person='Ada'")
        change(path, "UPDATE project SET ready=1")
        race(lambda: recover_service(path), lambda: recover_service(path))
        state, count = {"ready": ("running", 1), "replaced": ("ended", 0), "revoked": ("waiting", 0)}[result]
        assert read(path, "SELECT state FROM runs") == (state,)
        assert read(path, "SELECT count(*) FROM work") == (count,)
    print("PASS  same service, permanent loss with replacement, missing declaration and revoked access")


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run without -O so assertions execute")
    with TemporaryDirectory(dir=Path(__file__).resolve().parent) as directory:
        for check in (issuer_test, contention_test, retry_test, rollback_test, independent_test, service_test):
            check(Path(directory))
