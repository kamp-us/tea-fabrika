// From repository root: node kalfa/permissions/prototype/laptop/disclosure.mjs
// An information-flow experiment using invented files and messages. The profile
// lines and their meanings are fixture data; there is no parser or grant system.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const guide = readFileSync(
  new URL("../../../../.kalfa/guidelines/programs/fabsh.md", import.meta.url),
  "utf8",
);
const land = guide.split("## The land script")[1].split("```text\n")[1].split("\n```")[0];
const proposedLand = land.replace("@builder.fix max 2", "@builder.fix max 4");
assert.notEqual(proposedLand, land);

const script = { path: "~/bin/land.fab", id: "land-ada", revision: 7, text: land };
const wanted = "from ~/bin use land";
// These groups are already understood fixture data, much like the normalized
// parser output. Rendering a group uses the existing fabsh import spelling.
const group = (room, ...names) => ({ room, names });
const render = ({ room, names }) => `from ${room} use ${names.join(", ")}`;
const profiles = [
  { revision: 1, groups: [group("/bin", "join")] },
  { revision: 2, groups: [group("/bin", "join"), group("/public/release", "land")] },
  { revision: 3, groups: [group("~/bin", "land"), group("/public/checks", "check")] },
  { revision: 4, groups: [group("/public/release", "land", "try_once")] },
].map((profile) => {
  const selected = profile.groups.find(({ names }) => names.includes("land"));
  return {
    ...profile,
    id: "profile-ada",
    path: "~/profile.fab",
    imports: profile.groups.map(render),
    currentLand: selected ? render(group(selected.room, "land")) : null,
  };
});

// Identity is assumed to have already verified these stable IDs on the laptop.
// This fixture represents a decision to disclose only once for a single request.
const request = {
  id: "request:r1",
  speaker: "person:a1",
  text: "Make land my usual workflow",
};
const readGrant = {
  person: request.speaker,
  agent: "agent:s1",
  request: request.id,
  text: request.text,
  id: script.id,
  revision: script.revision,
  operation: "read",
};
const pair = [readGrant.person, readGrant.agent];
const suggest = { source: wanted, script: proposedLand };
const toScout = (body) => ({ from: "laptop", to: "Scout", body });
const toLaptop = (body) => ({ from: "Scout", to: "laptop", body });

// The local record stands for one committed logical delivery, including the
// receipt retained after reply loss. It does not implement real delivery or
// atomic persistence; a transport would need to resolve that uncertainty.
function shareOnce(state, request, actors, suppliedScript) {
  const allowed =
    readGrant.operation === "read" &&
    request.speaker === readGrant.person &&
    request.id === readGrant.request &&
    request.text === readGrant.text &&
    actors.length === 2 &&
    actors.includes(readGrant.person) &&
    actors.includes(readGrant.agent) &&
    suppliedScript.id === readGrant.id &&
    suppliedScript.revision === readGrant.revision;
  if (!allowed) return { status: "refused" };
  if (state.delivery) return { status: "already delivered", delivery: state.delivery };
  state.delivery = "delivery:d1";
  return { status: "delivered", delivery: state.delivery, script: suppliedScript };
}

function transcript(profile, kind, actors = pair, suppliedScript = script) {
  const messages = [toScout({ request, actors })];
  const share = shareOnce({}, request, actors, suppliedScript);
  if (share.status !== "delivered") return messages;
  messages.push(toScout({ delivery: share.delivery, script: share.script }));
  if (kind === "eager") messages.push(toScout({ profile }));
  messages.push(toLaptop({ suggest }));
  if (kind === "conflict feedback") {
    messages.push(
      toScout({ conflict: profile.currentLand !== null && profile.currentLand !== wanted }),
    );
  }
  return messages;
}

// This private result is intentionally absent from the transcript. A real
// checker would produce it on the laptop, without contacting the agent.
function review(profile) {
  const groups = profile.groups.flatMap(({ room, names }) => {
    const index = names.indexOf("land");
    if (index === -1 || room === "~/bin") return [group(room, ...names)];
    // Preserve the other names in their original order and source. Only the
    // selected name moves; the underlying parser is outside this experiment.
    return [
      group(room, ...names.slice(0, index)),
      group("~/bin", "land"),
      group(room, ...names.slice(index + 1)),
    ].filter(({ names }) => names.length > 0);
  });
  if (profile.currentLand === null) groups.push(group("~/bin", "land"));
  const imports = groups.map(render);
  return {
    base: [script.id, script.revision, profile.id, profile.revision],
    script: proposedLand,
    profile: imports,
    sourceSwitch:
      profile.currentLand !== null && profile.currentLand !== wanted
        ? { from: profile.currentLand, to: wanted }
        : null,
  };
}

const eager = profiles.map((profile) => transcript(profile, "eager"));
const feedback = profiles.map((profile) => transcript(profile, "conflict feedback"));
const privateMessages = profiles.map((profile) => transcript(profile, "private"));
const reviews = profiles.map(review);
assert.notDeepEqual(eager[0], eager[1]);
assert.notDeepEqual(eager[1], eager[2]);
assert.notDeepEqual(eager[1], eager[3]);
assert.deepEqual(feedback[1], feedback[3]);
assert.notDeepEqual(feedback[0], feedback[1]);
assert.notDeepEqual(feedback[1], feedback[2]);
assert.deepEqual(privateMessages[0], privateMessages[1]);
assert.deepEqual(privateMessages[1], privateMessages[2]);
assert.deepEqual(privateMessages[2], privateMessages[3]);
assert.deepEqual(reviews[0].profile, ["from /bin use join", wanted]);
assert.deepEqual(reviews[1].sourceSwitch, { from: "from /public/release use land", to: wanted });
assert.deepEqual(reviews[2].profile, profiles[2].imports);
assert.notDeepEqual(reviews[1].base, reviews[2].base);
assert.equal(reviews[1].script, proposedLand);
const grouped = profiles[3];
const wrongRoom = grouped.imports.map((line) => line.replace("/public/release", "~/bin"));
const wrongLine = grouped.imports.map(() => wanted);
assert.deepEqual(wrongRoom, ["from ~/bin use land, try_once"]);
assert.deepEqual(wrongLine, [wanted]);
assert.deepEqual(reviews[3].profile, [wanted, "from /public/release use try_once"]);
assert.deepEqual(reviews[3].sourceSwitch, reviews[1].sourceSwitch);

// New request id even with identical text, changed text under the same id,
// replaced actor/speaker and changed content revision do not reuse a decision.
const deliveryState = {};
const first = shareOnce(deliveryState, request, pair, script);
assert.equal(first.status, "delivered");
assert.equal(first.script.text, land);
const retry = shareOnce(deliveryState, request, pair, script);
assert.deepEqual(retry, { status: "already delivered", delivery: first.delivery });
for (const other of [
  { ...request, id: "request:r2" },
  { ...request, speaker: "person:n1" },
  { ...request, text: "Change a different file" },
]) {
  assert.deepEqual(shareOnce({}, other, pair, script), { status: "refused" });
  assert.deepEqual(shareOnce(deliveryState, other, pair, script), { status: "refused" });
}

// Noor's instruction cannot expand Ada's Scout's narrow permission. Nor can a
// changed revision at the same path borrow a previously granted read.
const newScript = { ...script, revision: 8, text: proposedLand };
for (const profile of profiles) {
  for (const actors of [
    ["person:n1", ...pair],
    ["person:a1", "agent:s2"],
  ]) {
    assert.deepEqual(transcript(profile, "private", actors), [toScout({ request, actors })]);
  }
  assert.deepEqual(transcript(profile, "private", pair, newScript), [
    toScout({ request, actors: pair }),
  ]);
}

// The only mocked permission decision for Scout is read of the exact original
// script. A request or approval is an input, so neither changes that decision.
// Hold all other checks fixed. Vary the decision, write check and profile base.
const save = (answer, base, canWriteBoth) => {
  if (!answer.accepted) return "awaiting choice";
  if (!canWriteBoth) return "no write permission";
  return JSON.stringify(answer.exactPair) === JSON.stringify(base) ? "ready" : "stale";
};
const approved = { request, accepted: true, exactPair: reviews[1].base };
assert.equal(save({ ...approved, accepted: false }, reviews[1].base, true), "awaiting choice");
assert.equal(
  save(approved, reviews[1].base, readGrant.operation === "write"),
  "no write permission",
);
assert.equal(save(approved, reviews[1].base, true), "ready");
assert.equal(save(approved, reviews[2].base, true), "stale");

console.log("Sending everything produces different transcripts.");
console.log("Even reporting a conflict reveals that the source differs.");
console.log("With private assembly all four mocked transcripts match. The private reviews differ.");
console.log(
  "A lost-reply retry returns the original delivery receipt, without sending script bytes again. A new same-text request cannot reuse the decision.",
);
console.log(
  "Changing the room moves try_once too. Replacing the line drops it. Splitting the import keeps its source.",
);
console.log(
  "A later revision, a replacement agent and Noor's request receive no script bytes. Approval grants no write.",
);
