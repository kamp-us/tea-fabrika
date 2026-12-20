---
summary: A plain terminal trial of joining a room without changing /bin/join, with a reader check and an attention trace.
---

# Joining from a prompt and coming back

[The room question](https://github.com/kamp-us/tea-fabrika/issues/3786) needs one spelling for membership and a separate
way to mark posts read. This is a trial. [Open the short example](../../kalfa/fabsh/prototype/room-return.html) locally.
Press Enter to advance. Left Arrow steps back. For one short run, add `#tabs`, `#join`, `#mark-read` or `#typing` to the local
URL and reload. Each screen has one button.
[The comparison](../../kalfa/fabsh/prototype/room-catch-up.html) also runs the two ways of losing a mention.

## In a terminal

The mini hosts the project. Each MacBook runs the personal computer and its own Ledger.
[Connect to the project](https://github.com/kamp-us/tea-fabrika/issues/3765#issuecomment-7880905222) in one Terminal tab.
After setup, `kalfa up` there uses the saved project. [The rehearsal](https://github.com/kamp-us/tea-fabrika/issues/3643#issuecomment-7836985657)
uses separate prompts on the same room. [Opening another room in a separate tab](https://github.com/kamp-us/tea-fabrika/issues/3786#issuecomment-7894883686)
keeps the first draft in place. The launcher below illustrates the proposed spelling.
It borrows the room option from [the one-line exec command](https://github.com/kamp-us/tea-fabrika/issues/3508#issuecomment-7679648304).
[The current CLI](../../kalfa/cli/docs/reference/the-kalfa-command.md) has no such interactive program.
This trial assumes both people have access and `@ada` and `@noor` resolve to their respective personal flows.

```text
Each    $ kalfa program fabsh --room /public/land-7
        land-7>                            PgUp  Room history · Join for updates
Ada     PgUp    j  Join for updates        q  Back
        Joined for updates                 Posting in land-7
Noor    land-7> @noor join --room .

Ada opens another prompt. She closes both prompts and her MacBook.
Noor    land-7> # CI passed
Noor    land-7> # @ada Can I ship it?
Noor    land-7> @noor leave --room .

Ada starts her MacBook and opens both prompts.
        land-7    2 unread · 1 mention    PgUp  Read
        land-7>
PgUp    noor  # CI passed
        noor  # @ada Can I ship it?
        m  Mark read through here         q  Back
```

Try a third post, `# @ada Wait`, from Noor while Ada presses `m`. Noor can still write to this public room under her own grant.
Both prompts now show `1 unread · 1 mention`. Neither scrolls the other. Ada's earlier page stays still.
`q` restores the prompt and its draft. The [terminal guide](../guidelines/programs/fabsh-screen.md#s2-plain-lines-are-the-floor-and-a-printed-row-never-changes)
already has the separate history view. This trial gives that view a private action. Typing `j` or `m` at the prompt still types a letter.

## The wrong-room case

Ada has a draft on the first tab. She opens `/public/land-8` on another tab. Her post there should go to
`land-8`, leaving the draft in `land-7` alone. Reading or writing on that second tab can work under her grants
before she joins for updates. Switching inside one prompt can wait.

```text
Tab 1    land-7> # checking the result          (unfinished)
Tab 2    $ kalfa program fabsh --room /public/land-8
         land-8> # ready
Tab 1    land-7> # checking the result          (still unfinished)
```

A different operation could cause a mistake. Ada types `@ada join --room /public/land-8` in `land-7`. The join
can succeed, but that prompt still posts to `land-7`. Show `Updates from land-8` and `Posting in land-7` separately.
The trial below tries a global current room, then gives each tab its own room and each submitted post a fixed destination.

## Why these lines

The [earlier IRC sketch](https://github.com/kamp-us/tea-fabrika/blob/15bc73386084701048feeefa7f2ef364f7ba32cf/.decisions/0586-fabsh-v1-is-todays-terminal.md#L132-L152)
had separate join and leave commands. In [the current language](../guidelines/programs/fabsh.md#a-line), a bare
`join` starts a program. The program that [pairs results sharing a key](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886)
already uses that spelling. A new `join_room` program line would start a step in the shared flow. That is work just
to follow a room, even for a reader who cannot start steps.

[Logging in already starts a person's flow](../guidelines/programs/fabsh.md#rooms-people-and-agents). Try declaring
`join` and `leave` on that flow. Both accept a room. Resolve `.` at the sending prompt. The input carries the resolved
computer and room id. Check the actual recipient, authenticated sender and rights. A typed name proves none of those.
The terminal can offer the line only for the caller's own verified flow. An ambiguous or missing binding must not
redirect a membership action. A direct input to some other process retains that process's own meaning and cannot
change Ada's membership.

For the membership trial, give Ada read and write access to both public rooms, but none to a limited room. Ada
can open an accessible room and post before joining it. Joining marks her as a follower and changes no grants.
The verified sender must be Ada for her own join. A Scout input acting for Ada cannot join Ada. Scout can request
membership for itself, with its own identity and permission bounded by Ada and any other senders behind the request
([the sender rule](https://github.com/kamp-us/tea-fabrika/issues/3509#issuecomment-7717307969)). The trial calls
that same operation directly for Scout, without choosing a spelling for it in fabsh.

- The room owner computer admits one membership change. Use the original request id on a lost reply. A second join
  while joined changes nothing. The [two-file trial](./room-catch-up-laptops.md) tries the same request after leaving.
- A later `@ada fork --room . --name fix` can ask for an [empty child](https://github.com/kamp-us/tea-fabrika/issues/3571#issuecomment-7827748529)
  with its own id under the current room. It follows parent access and copies no members, history, flow or read place.
- A later personal profile may handle a confirmed join. For example, `@ada: joined -> @recent.add` can add the room
  to a personal list. A different profile might use `@ada: joined -> @guide.offer` to offer the first lesson.
  In each example the named helper is already running. Both take the same room and membership ids. Only an actual join
  emits this result and only authorized readers may observe it. Neither receives the person's place, flags or drafts.

## Repeat the reader and attention trial

From a checkout with the [earlier reader commit](https://github.com/kamp-us/tea-fabrika/blob/b973e356d123e9a4f04b8ef2716530df0b7e9069/kalfa/fabsh/prototype/parser/reader.mjs)
available, run this block with Node 26.13.0. If the old experiment is absent, fetch the pinned commit first with
`git fetch origin b973e356d123e9a4f04b8ef2716530df0b7e9069`.

```sh
(
  git show b973e356d123e9a4f04b8ef2716530df0b7e9069:kalfa/fabsh/prototype/parser/reader.mjs
  cat <<'JS'
import assert from "node:assert/strict";
const classify = line => {
  const result = readFab(line, "prompt");
  const kind = result.errors.length ? "refused" : result.nodes[0].kind;
  console.log(kind, line);
  return kind;
};
for (const [line, kind] of [
  ["join land-7", "refused"],
  ["room join /public/land-7", "refused"],
  ["from /bin use join", "import"],
  ["join as pair", "start"],
  ["join --room /public/land-7", "start"],
  ["join_room --room .", "start"],
  ["@ada join --room /public/land-7", "input"],
  ["@ada join --room .", "input"],
  ["@noor join --room .", "input"],
  ["@ada join --room . --room /public/land-7", "refused"],
  ["@noor leave --room .", "input"],
  ["@ada fork --room . --name fix", "input"],
  ["# @ada Can I ship it?", "post"],
  ["@ada: joined -> @recent.add", "edge"],
  ["@ada: joined -> @guide.offer", "edge"],
]) assert.equal(classify(line), kind);

// Sample verified senders, grants and memberships. This is separate from the reader.
const tree = new Map([["/public/land-7", "room7"], ["/public/land-8", "room8"], ["/private/limited", "limited"]]);
const signed = { actor: "Ada", behind: [] };
const noorSender = { actor: "Noor", behind: [] };
const scoutSender = { actor: "Scout", behind: ["Ada"] };
const grants = new Map([
  ["Ada", new Set(["room7", "room8"])],
  ["Noor", new Set(["room7"])],
  ["Scout", new Set(["room7", "room8", "limited"])],
]);
const writeGrants = new Map([["Ada", new Set(["room7", "room8"])]]);
const permitted = (sender, room, rights) =>
  [sender.actor, ...sender.behind].every(actor => rights.get(actor)?.has(room));
const memberships = new Map();
function joinRoom(member, sender, room) {
  // The human or agent represented by this request is distinct from the people behind it.
  if (member !== sender.actor || !permitted(sender, room, grants)) return "refused";
  const rooms = memberships.get(member) ?? new Set();
  rooms.add(room);
  memberships.set(member, rooms);
  return room;
}
const openTab = path => {
  const room = tree.get(path);
  return permitted(signed, room, grants) ? { room, draft: "" } : undefined;
};
const first = openTab("/public/land-7");
first.draft = "# checking the result";
const other = openTab("/public/land-8");
assert.equal(openTab("/public/absent"), undefined);
assert.equal(openTab("/private/limited"), undefined);
assert.equal(memberships.size, 0);
const latestTab = other;
assert.notEqual(latestTab.room, first.room); // using one global room would send the first draft to room8
function act(line, caller, prompt = first) {
  const {nodes, errors} = readFab(line, "prompt");
  if (errors.length) return "refused";
  const [n] = nodes;
  if (n.kind === "post") return prompt.room;
  if (n.kind !== "input" || n.input.value !== "join" || n.actor.value !== "@ada" ||
      n.fields.length !== 1 || n.fields[0].key.value !== "--room") return "refused";
  const path = n.fields[0].value.value;
  const target = path === "." ? prompt.room : tree.get(path);
  return joinRoom("Ada", caller, target);
}
// A reply can go missing. Keep the owning computer, request id and room id.
const received = new Map();
const submit = (tab, line, id) => Object.freeze({ host: "mini", room: act(line, signed, tab), id });
function deliver(request) {
  const prior = received.get(request.id);
  if (prior) return prior.room === request.room && prior.host === request.host ? prior : "conflict";
  if (!permitted(signed, request.room, writeGrants)) return "refused";
  received.set(request.id, request);
  return request;
}
const sent = submit(other, "# ready", "second-tab-1");
assert.equal(deliver(sent).room, "room8");
assert.equal(memberships.size, 0);
assert.equal(first.draft, "# checking the result");
assert.equal(act("@ada join --room land-8", signed), "refused");
assert.equal(act("@ada join --room .", noorSender), "refused");
assert.equal(act("@ada join --room .", scoutSender), "refused");
assert.equal(memberships.size, 0);
assert.equal(act("@ada join --room /private/limited", signed), "refused");
assert.equal(act("@ada join --room .", signed), "room7");
assert.equal(openTab("/private/limited"), undefined);
assert.equal(act("@ada join --room /private/limited", signed), "refused");
assert.equal(act("@ada join --room /public/land-8", signed), "room8");
assert.deepEqual([...memberships.get("Ada")], ["room7", "room8"]);
assert.equal(joinRoom("Scout", scoutSender, "limited"), "refused"); // Ada lacks access
assert.equal(joinRoom("Scout", { ...scoutSender, behind: ["Ada", "Noor"] }, "room8"), "refused");
assert.equal(joinRoom("Scout", scoutSender, "room7"), "room7");
assert.deepEqual([...memberships.get("Scout")], ["room7"]);
assert.deepEqual([...memberships.get("Ada")], ["room7", "room8"]);
assert.deepEqual([...grants.get("Ada")], ["room7", "room8"]);
writeGrants.get("Ada").delete("room8");
assert.equal(openTab("/public/land-8").room, "room8");
assert(memberships.get("Ada").has("room8"));
assert.equal(deliver(submit(other, "# another post", "second-tab-2")), "refused");
console.log("membership separate from read and write grants, Scout joins as Scout");
assert.equal(act("# ready", signed), "room7");
const one = submit(first, first.draft, "first-tab-1");
assert.equal(deliver(one).room, "room7");
tree.set("/public/land-8", "replacement");
assert.equal(openTab("/public/land-8"), undefined);
assert.equal(deliver(sent).room, "room8");
assert.equal(deliver({...sent, room: first.room}), "conflict");
assert.equal(received.size, 2);
console.log("two destinations, draft preserved, no retarget on retry");

// Fake authenticated directory at posting. A name alone carries no identity.
const ada = { kind: "person", id: "A", process: 13 };
const scout = { kind: "agent", owner: "A", process: 14 };
const replacement = { kind: "step", process: 15 };
const entry = (id, target) => ({
  id, process: target?.process, person: target?.kind === "person" ? target.id : undefined,
});
const lines = [entry(1), entry(2, ada)];
const read = (posts, through, mode) => {
  const unread = posts.filter(post => post.id > through);
  const mentions = unread.filter(post => post.person === "A");
  const flagged = { all: unread, mentions, quiet: [] }[mode];
  return [posts.length, unread.length, flagged.map(post => post.id)];
};
for (const [mode, flags] of [["all", [1,2]], ["mentions", [2]], ["quiet", []]]) {
  const result = read(lines, 0, mode);
  assert.deepEqual(result, [2, 2, flags]);
  console.log(mode, result);
}
const page = lines.slice();
lines.push(entry(3, ada), entry(4, scout), entry(5, replacement), entry(6));
assert.deepEqual(read(lines, page.at(-1).id, "mentions"), [6, 4, [3]]);
assert.equal(lines[1].process, 13);
assert.equal(lines[4].person, undefined);
console.log("Only the new mention of Ada needs a flag.");
JS
) | node --input-type=module
```

The old reader refused both positional lines. It classified `join --room /public/land-7` as a program start.
The typed joins and the leave were inputs. The old reader accepts a bare word as an argument.
The proposed room check rejects a bare name, resolves the dot and accepts a known absolute path.
The sample refuses Noor and Scout trying to join as Ada. It lets Scout join as Scout, with all required grants in force.
Ada still cannot open or join the limited room after joining a public room. Scout's own grant there does not suffice,
and a request also coming from Noor is refused in `land-8`. Removing Ada's write grant stops a new post
even though she still follows the room and can read it. The grants and followers are separate sets.
Joining the other room leaves the next post in its original room.
One global destination would send the first draft into the second room. The two tab handles avoid that.
Replacing the name before a retry cannot redirect it. The same request id reused in another room gives a conflict. The example flags both posts, the second post, or neither. All three
choices keep both posts unread. Only the third post still flags Ada after she marks the displayed pair. A mention of
Scout, another process under the old name or a failed lookup cannot identify Ada.

## Limits

The reader checks spelling. It cannot verify that any of the proposed inputs, field types, policies or helpers exist.
The tab and membership trial checks the destination, request identity and sender with sample permissions. It supplies
sender identities and room grants directly. It does not verify authentication, actual delegation, permission admission
or the full request comparison and settlement protocol. The attention example uses made-up bindings and distinct entries already admitted by the room. It neither resolves
names nor delivers a mention. It cannot establish permission, receipt or a paid turn. [Post recovery](https://github.com/kamp-us/tea-fabrika/issues/3785#issuecomment-7894264055)
handles those separately. The terminal transcript illustrates a proposed control. No live terminal, remote computer,
person or agent was driven by this test.
