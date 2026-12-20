// Throwaway: one laptop, two prompts, current file rows and private proposal rows.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const guide = readFileSync(".kalfa/guidelines/programs/fabsh.md", "utf8");
const standard = guide.split("```text\n")[1].split("```")[0];
const personal = standard
  .replace("inputs fix builder.fix", "inputs fix builder.fix\n       release merger.ready")
  .replace("approved -> @merger.ready", "approved -> ? -> @merger.ready");
const withLimit = (script, limit) =>
  script.replace("fix max 2", limit === "" ? "fix max" : "fix max " + limit);
const profile = "from ~/bin use land\n";
const [phase, dir] = process.argv.slice(2);
if (!phase) {
  const scratch = mkdtempSync(join(tmpdir(), "proposal-pair-"));
  try {
    for (const step of ["enter", "restart", "accept-without-reply", "lookup"]) {
      execFileSync(process.execPath, [process.argv[1], step, scratch], { stdio: "inherit" });
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
} else {
  const db = new DatabaseSync(join(dir, "home.sqlite"));
  db.exec(`
    CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, id TEXT, rev INTEGER, text TEXT);
    CREATE TABLE IF NOT EXISTS drafts (id TEXT PRIMARY KEY, rev INTEGER, state TEXT, base TEXT, script TEXT, profile TEXT);
    CREATE TABLE IF NOT EXISTS results (id TEXT PRIMARY KEY, choice TEXT, outcome TEXT);
  `);
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const files = () => db.prepare("SELECT * FROM files ORDER BY path").all();
  const owner = (actor) => assert.equal(actor, "Ada", "not the allowed responder");
  const draft = (actor, id) => (owner(actor), get("SELECT * FROM drafts WHERE id=?", id));
  const result = (actor, id) => (
    owner(actor),
    get("SELECT outcome FROM results WHERE id=?", id)?.outcome
  );
  function atomic(change) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const outcome = change();
      db.exec("COMMIT");
      return outcome;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  // This limited fixture checker models the limit error and import with the proposed script.
  // It is not the fabsh parser, dependency checker, or live permission service.
  function errorFor(d) {
    if (!/@reviewer: changes  -> @builder.fix max \d+\n/.test(d.script)) return "Add a limit";
    if (d.profile !== profile) return "Import must resolve to the proposed land.fab";
    return undefined;
  }
  const propose = (id, script) =>
    run(
      "INSERT INTO drafts VALUES (?,1,'open',?,?,?)",
      id,
      JSON.stringify(files()),
      script,
      profile,
    );
  const correct = (actor, view, script) =>
    atomic(() => {
      const d = draft(actor, view.id);
      if (!d || d.rev !== view.rev || d.state !== "open" || d.base !== JSON.stringify(files()))
        return false;
      run("UPDATE drafts SET rev=rev+1,script=? WHERE id=?", script, view.id);
      return true;
    });
  function accept(actor, request, view, fail = false) {
    owner(actor);
    // The id binds a specific proposal snapshot; its private contents are immutable at that revision.
    const choice = JSON.stringify([actor, view.id, view.rev]);
    return atomic(() => {
      const prior = get("SELECT * FROM results WHERE id=?", request);
      if (prior) {
        assert.equal(prior.choice, choice, "request id reused with different choice");
        return prior.outcome;
      }
      const d = draft(actor, view.id);
      let outcome = "stale draft";
      if (d?.rev === view.rev && d.state === "open") {
        if (d.base !== JSON.stringify(files())) {
          run("UPDATE drafts SET state='retired' WHERE id=?", d.id);
          outcome = "changed base";
        } else if (errorFor(d)) {
          outcome = "invalid correction";
        } else {
          run("UPDATE files SET rev=rev+1,text=? WHERE path='~/bin/land.fab'", d.script);
          if (fail) throw new Error("interrupted before profile write");
          run("UPDATE files SET rev=rev+1,text=? WHERE path='~/profile.fab'", d.profile);
          outcome = JSON.stringify(files().map(({ id, rev }) => ({ id, rev })));
          run("DELETE FROM drafts WHERE id=?", d.id);
        }
      }
      run("INSERT INTO results VALUES (?,?,?)", request, choice, outcome);
      return outcome;
    });
  }

  switch (phase) {
    case "enter": {
      run("INSERT INTO files VALUES ('~/bin/land.fab','land',1,?)", personal);
      run("INSERT INTO files VALUES ('~/profile.fab','profile',1,'')");
      propose("offer", withLimit(personal, "4"));
      const a = draft("Ada", "offer");
      const b = draft("Ada", "offer");
      assert.deepEqual(a, b);
      const before = files();
      assert(correct("Ada", a, withLimit(personal, "")));
      assert.equal(errorFor(draft("Ada", "offer")), "Add a limit");
      assert.equal(accept("Ada", "invalid-draft", draft("Ada", "offer")), "invalid correction");
      assert.equal(correct("Ada", b, withLimit(personal, "8")), false);
      assert.equal(accept("Ada", "stale-prompt", b), "stale draft");
      const unfinishedLine = withLimit(personal, "3");
      assert.notEqual(draft("Ada", "offer").script, unfinishedLine);
      assert.deepEqual(files(), before);
      console.log(
        "Enter kept invalid max; stale prompt refused; next typed limit stayed in memory.",
      );
      break;
    }
    case "restart": {
      const d = draft("Ada", "offer");
      assert.equal(d.script, withLimit(personal, ""));
      assert.equal(errorFor(d), "Add a limit");
      assert.throws(() => draft("Noor", "offer"));
      assert(correct("Ada", d, withLimit(personal, "3")));
      const repaired = draft("Ada", "offer");
      assert.equal(accept("Ada", "invalid-draft", d), "invalid correction");
      const before = files();
      assert.throws(() => accept("Ada", "pair-attempt", repaired, true), /interrupted/);
      assert.deepEqual(files(), before);
      assert.deepEqual(draft("Ada", "offer"), repaired);
      assert.equal(result("Ada", "pair-attempt"), undefined);
      run("UPDATE files SET text=?,rev=rev+1 WHERE path='~/bin/land.fab'", standard);
      const changed = files();
      assert.equal(correct("Ada", repaired, withLimit(personal, "9")), false);
      assert.equal(accept("Ada", "old-base", repaired), "changed base");
      assert.deepEqual(files(), changed);
      assert.equal(draft("Ada", "offer").state, "retired");
      // Review again: this fixture carries just the selected limit to today's script.
      // Ada sees both routing changes and her intended correction before making a fresh choice.
      atomic(() => {
        assert(repaired.script.includes("approved -> ? -> @merger.ready"));
        assert(changed[0].text.includes("approved -> @merger.ready"));
        propose("reviewed", withLimit(standard, "3"));
        run("DELETE FROM drafts WHERE id='offer'");
      });
      console.log(
        "Restart restored max, repaired to 3; half-write rolled back; changed base refused.",
      );
      console.log(
        "Review again: approval now goes direct to Delivery; correction changes 2 to 3; profile adds import.",
      );
      break;
    }
    case "accept-without-reply": {
      const fresh = draft("Ada", "reviewed");
      assert.equal(errorFor(fresh), undefined);
      accept("Ada", "save-7", fresh);
      // Commit succeeded. No return value reaches the next process.
      break;
    }
    case "lookup": {
      assert.deepEqual(
        files().map((row) => row.rev),
        [3, 2],
      );
      assert.equal(files()[0].text, withLimit(standard, "3"));
      assert.equal(files()[1].text, profile);
      run("UPDATE files SET text=?,rev=rev+1 WHERE path='~/bin/land.fab'", standard);
      const before = files();
      const count = () => get("SELECT total_changes() AS n").n;
      const writes = count();
      const original = JSON.stringify([
        { id: "land", rev: 3 },
        { id: "profile", rev: 2 },
      ]);
      assert.equal(result("Ada", "save-7"), original); // My requests, exact original id.
      assert.equal(count(), writes);
      assert.equal(accept("Ada", "save-7", { id: "reviewed", rev: 1 }), original);
      assert.throws(() => accept("Ada", "save-7", { id: "reviewed", rev: 2 }));
      assert.throws(() => result("Noor", "save-7"));
      assert.deepEqual(files(), before);
      assert.equal(count(), writes);
      assert.equal(get("SELECT count(*) AS n FROM drafts").n, 0);
      assert.equal(
        get("SELECT count(*) AS n FROM results WHERE choice LIKE '%max%' OR outcome LIKE '%max%'")
          .n,
        0,
      );
      console.log(
        "My requests found save-7 at original revisions after another save; zero writes, no retained draft rows.",
      );
      break;
    }
  }
  db.close();
}
