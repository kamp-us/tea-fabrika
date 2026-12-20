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
const profiles = [
  { revision: 1, imports: ["from /bin use join"], currentLand: null },
  {
    revision: 2,
    imports: ["from /bin use join", "from /public/release use land"],
    currentLand: "from /public/release use land",
  },
  {
    revision: 3,
    imports: ["from ~/bin use land", "from /public/checks use check"],
    currentLand: wanted,
  },
].map((profile) => ({ ...profile, id: "profile-ada", path: "~/profile.fab" }));

const readGrant = {
  person: "person:a1",
  agent: "agent:s1",
  id: script.id,
  revision: script.revision,
  operation: "read",
};
const request = "Make land my usual workflow";
const pair = ["person:a1", "agent:s1"];
const suggest = { source: wanted, script: proposedLand };
const toScout = (body) => ({ from: "laptop", to: "Scout", body });
const toLaptop = (body) => ({ from: "Scout", to: "laptop", body });

function transcript(profile, kind, actors = pair, suppliedScript = script) {
  const messages = [toScout({ request, actors })];
  // An exact, narrow read is modeled as an already given decision. No other
  // file or revision is available, even to the same agent after a request.
  const allowed =
    readGrant.operation === "read" &&
    actors.length === 2 &&
    actors.includes(readGrant.person) &&
    actors.includes(readGrant.agent) &&
    suppliedScript.id === readGrant.id &&
    suppliedScript.revision === readGrant.revision;
  if (!allowed) return messages;
  messages.push(toScout({ script: suppliedScript }));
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
  const imports =
    profile.currentLand === null
      ? [...profile.imports, wanted]
      : profile.imports.map((line) => (line === profile.currentLand ? wanted : line));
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
assert.notDeepEqual(feedback[0], feedback[1]);
assert.notDeepEqual(feedback[1], feedback[2]);
assert.deepEqual(privateMessages[0], privateMessages[1]);
assert.deepEqual(privateMessages[1], privateMessages[2]);
assert.deepEqual(reviews[0].profile, ["from /bin use join", wanted]);
assert.deepEqual(reviews[1].sourceSwitch, { from: "from /public/release use land", to: wanted });
assert.deepEqual(reviews[2].profile, profiles[2].imports);
assert.notDeepEqual(reviews[1].base, reviews[2].base);
assert.equal(reviews[1].script, proposedLand);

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

console.log("Sending everything produces three different transcripts.");
console.log("Even reporting a conflict reveals that the source differs.");
console.log(
  "With private assembly all three mocked transcripts match. The private reviews differ.",
);
console.log(
  "A later revision, a replacement agent and Noor's request receive no script bytes. Approval grants no write.",
);
