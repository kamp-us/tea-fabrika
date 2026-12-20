// Throwaway offline trial. Run: node kalfa/permissions/prototype/onboarding/room.mjs
// Can a learner's own permissions and the practice room's permissions both
// hold before an operation runs? Does following welcome membership keep practice private?
import { Model, Permission, Relation } from "@kalfa/permissions";
import * as Memory from "@kalfa/permissions/memory";
import { Effect } from "effect";

const model = Model.make("onboarding")
  .type("person", {})
  .type("room", {
    relations: {
      owner: Relation.one(["person"]),
      member: Relation.many(["person"]),
    },
    permissions: { enter: (r) => r.union("member") },
  })
  .type("operation", {
    relations: { permitted: Relation.many(["person", "room"]) },
    permissions: { run: (r) => r.union("permitted") },
  });

class Enter extends Permission()("onboarding/Enter", { model, on: "room", permission: "enter" }) {}
class Run extends Permission()("onboarding/Run", { model, on: "operation", permission: "run" }) {}

const ada = "person:ada";
const noor = "person:noor";
const sam = "person:sam";
const welcome = "room:welcome";
const project = "room:project";
const adaPractice = "room:adaPractice";
const noorPractice = "room:noorPractice";
const sampleAda = "operation:sampleAda";
const sampleNoor = "operation:sampleNoor";
const livePush = "operation:livePush";
const member = (subject, object) => ({ subject, relation: "member", object });
const permitted = (subject, object) => ({ subject, relation: "permitted", object });

const operations = [
  permitted(ada, livePush),
  permitted(project, livePush),
  permitted(ada, sampleAda),
  permitted(noor, sampleNoor),
  permitted(adaPractice, sampleAda),
  permitted(noorPractice, sampleNoor),
];

function snapshot(welcomeMembers, follow) {
  // Following is a host projection. The package has no arrow or live inheritance.
  // All membership and operation facts come from the host, not from a learner or agent.
  return Memory.layer(model, [
    ...welcomeMembers.map((person) => member(person, welcome)),
    member(ada, project),
    { subject: ada, relation: "owner", object: adaPractice },
    { subject: noor, relation: "owner", object: noorPractice },
    ...(follow ? welcomeMembers : [ada]).map((person) => member(person, adaPractice)),
    ...(follow ? welcomeMembers : [noor]).map((person) => member(person, noorPractice)),
    ...operations,
  ]);
}

async function answer(store, check) {
  return Effect.runPromise(
    check.pipe(
      Effect.as("allowed"),
      Effect.catchTag("Denied", () => Effect.succeed("denied")),
      Effect.provide(store),
    ),
  );
}

async function operation(store, person, origin, target) {
  // The host identifies the origin from the room that received the request.
  // The model cannot take an origin alongside person and target in one check.
  // Compose its public checks against one in-memory snapshot instead.
  return answer(
    store,
    Effect.gen(function* () {
      yield* Enter.check(person, origin);
      yield* Run.check(person, target);
      yield* Run.check(origin, target);
    }),
  );
}

for (const follow of [true, false]) {
  console.log(`\n${follow ? "Following welcome membership" : "Own access from room creation"}`);
  for (const welcomeMembers of [
    [ada, noor],
    [ada, noor, sam],
    [noor, sam],
  ]) {
    const store = snapshot(welcomeMembers, follow);
    console.log(`\nWelcome: ${welcomeMembers.join(", ")}`);
    for (const [person, origin] of [
      [ada, adaPractice],
      [noor, noorPractice],
      [noor, adaPractice],
      [sam, adaPractice],
    ]) {
      console.log(`${person} enter ${origin}: ${await answer(store, Enter.check(person, origin))}`);
    }
    for (const [person, origin, target] of [
      [ada, adaPractice, sampleAda],
      [noor, noorPractice, sampleNoor],
      [ada, project, livePush],
      [ada, adaPractice, livePush],
      [ada, adaPractice, sampleNoor],
      [noor, adaPractice, sampleNoor],
    ]) {
      console.log(
        `${person} from ${origin} use ${target}: ${await operation(store, person, origin, target)}`,
      );
    }
  }
}

const store = snapshot([ada, noor, sam], false);
console.log(
  `\nAda allowed live push in her own right: ${await answer(store, Run.check(ada, livePush))}`,
);
console.log(
  `Ada practice room allowed live push: ${await answer(store, Run.check(adaPractice, livePush))}`,
);
console.log(
  "\nLimit: the public model supports union only; it cannot express the combined check or following membership itself.",
);
console.log(
  "The simulated operation is only a decision. The host must bind the real origin and enforce the sampled operation boundary.",
);
