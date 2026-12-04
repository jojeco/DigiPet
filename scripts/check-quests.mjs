// scripts/check-quests.mjs
//
// Plain-Node, zero-dependency self-check for the new Daily Quests system
// (game/quests.js) and its hooks into game/feedback.js and
// game/achievements.js. Same style/convention as check-petstate.mjs and
// check-achievements.mjs: fixed BASE_NOW, explicit assert(), exit 1 on the
// first failure, exit 0 with a summary on success. Wired into `npm test`.

import { createInitialState } from "../game/petState.js";
import { recordEvent, checkAchievements, ACHIEVEMENTS } from "../game/achievements.js";
import { buildFeedbackMessages } from "../game/feedback.js";
import {
  QUEST_CATALOGUE,
  QUESTS_PER_DAY,
  ALL_DONE_BONUS,
  dayKey,
  pickQuestIds,
  rollQuests,
  questProgress,
  checkQuests,
} from "../game/quests.js";

let passCount = 0;

function assert(condition, message) {
  if (!condition) {
    console.error(`FAIL: ${message}`);
    process.exit(1);
  }
  passCount += 1;
}

const BASE_NOW = 1_700_000_000_000; // fixed arbitrary epoch ms, never real Date.now()
const ONE_DAY_MS = 86400000;

// --- pickQuestIds(): deterministic, 3 distinct valid catalogue ids ---
{
  const day = dayKey(BASE_NOW);
  const idsA = pickQuestIds(day);
  const idsB = pickQuestIds(day);
  assert(idsA.length === QUESTS_PER_DAY, `pickQuestIds() should return ${QUESTS_PER_DAY} ids, got ${idsA.length}`);
  assert(JSON.stringify(idsA) === JSON.stringify(idsB), "pickQuestIds() must be deterministic for the same day");
  assert(new Set(idsA).size === idsA.length, "pickQuestIds() must return distinct ids");
  for (const id of idsA) {
    assert(QUEST_CATALOGUE.some((q) => q.id === id), `pickQuestIds() returned an id not in QUEST_CATALOGUE: ${id}`);
  }

  // Not just "deterministic" — must actually vary across days, not collapse
  // onto the same first pick every time (regression: an earlier version's
  // hash/LCG left the index's low bits nearly constant).
  const firstPicks = new Set();
  for (let i = 0; i < 30; i++) firstPicks.add(pickQuestIds(dayKey(BASE_NOW + i * ONE_DAY_MS))[0]);
  assert(firstPicks.size > 1, `pickQuestIds() should vary across days, not always pick the same first id, got ${JSON.stringify([...firstPicks])}`);
}

// --- dayKey(): comparisons must never hardcode a date string ---
{
  const today = dayKey(BASE_NOW);
  const twoDaysLater = dayKey(BASE_NOW + 2 * ONE_DAY_MS);
  assert(today !== twoDaysLater, "dayKey() should differ 2 days apart");
  assert(dayKey(BASE_NOW) === today, "dayKey() should be stable for the same nowMs");
}

// --- rollQuests(): same reference on the same day; creates when missing ---
{
  const fresh = createInitialState(BASE_NOW);
  assert(fresh.quests === undefined, "a fresh state should have no quests until rollQuests() runs");

  const rolled = rollQuests(fresh, BASE_NOW);
  assert(rolled !== fresh, "rollQuests() should create quests when missing");
  assert(rolled.quests.day === dayKey(BASE_NOW), "rollQuests() should stamp today's dayKey()");
  assert(rolled.quests.ids.length === QUESTS_PER_DAY, "rollQuests() should pick QUESTS_PER_DAY ids");
  assert(rolled.quests.bonusPaid === false, "rollQuests() should start bonusPaid false");
  assert(JSON.stringify(rolled.quests.completed) === "{}", "rollQuests() should start with no completed quests");

  const rolledAgain = rollQuests(rolled, BASE_NOW + 1000); // same day, different ms
  assert(rolledAgain === rolled, "rollQuests() should return the SAME reference on the same day");
}

// --- rollQuests(): rolls over on a new day, baseline = current stats ---
{
  let state = createInitialState(BASE_NOW);
  state = recordEvent(state, "pets", 7);
  const rolled = rollQuests(state, BASE_NOW);
  assert(rolled.quests.baseline.pets === 7, "rollQuests() baseline should snapshot current stats at roll time");

  const nextDay = BASE_NOW + 2 * ONE_DAY_MS;
  let later = recordEvent(rolled, "pets", 3); // more pets, still "yesterday"'s quests until rolled
  const rolledOver = rollQuests(later, nextDay);
  assert(rolledOver !== later, "rollQuests() should reroll on a new day");
  assert(rolledOver.quests.day === dayKey(nextDay), "rollQuests() should stamp the new day's dayKey()");
  assert(rolledOver.quests.baseline.pets === 10, "a new day's baseline should snapshot the CURRENT stats, not reset them");
  assert(JSON.stringify(rolledOver.quests.completed) === "{}", "a new day's quests should start fresh, uncompleted");
}

// --- rollQuests(): tolerates garbage state.quests values, never crashes ---
{
  for (const garbage of [null, "nonsense", { day: dayKey(BASE_NOW) }, { day: dayKey(BASE_NOW), ids: "nope" }, { day: 123, ids: ["pet_10"] }]) {
    const state = { ...createInitialState(BASE_NOW), quests: garbage };
    let rolled;
    try {
      rolled = rollQuests(state, BASE_NOW);
    } catch (err) {
      console.error(`FAIL: rollQuests() crashed on garbage quests ${JSON.stringify(garbage)}: ${err}`);
      process.exit(1);
    }
    assert(Array.isArray(rolled.quests.ids) && rolled.quests.ids.length === QUESTS_PER_DAY, `rollQuests() should reroll past garbage ${JSON.stringify(garbage)}`);
  }
}

// --- questProgress(): only counts events AFTER the baseline ---
{
  let state = createInitialState(BASE_NOW);
  state = recordEvent(state, "pets", 5); // lifetime pets BEFORE the roll
  const rolled = rollQuests(state, BASE_NOW);

  // Force a known quest into today's list so this assertion doesn't depend
  // on which 3 ids pickQuestIds() happened to choose.
  const forced = { ...rolled, quests: { ...rolled.quests, ids: ["pet_10"] } };
  const progressBefore = questProgress(forced);
  assert(progressBefore.length === 1 && progressBefore[0].id === "pet_10", "questProgress() should list the forced quest");
  assert(progressBefore[0].current === 0, "pets from before the roll must not count toward today's quest");

  const afterTwoMore = recordEvent(forced, "pets", 2);
  const progressAfter = questProgress(afterTwoMore);
  assert(progressAfter[0].current === 2, `only post-baseline pets should count, got ${progressAfter[0].current}`);
  assert(progressAfter[0].target === 10, "progress target should match the catalogue entry");
  assert(progressAfter[0].done === false, "2/10 should not be done yet");
}

// --- questProgress(): [] when there are no quests yet ---
{
  const fresh = createInitialState(BASE_NOW);
  assert(Array.isArray(questProgress(fresh)) && questProgress(fresh).length === 0, "questProgress() should return [] before any rollQuests() call");
}

// --- checkQuests(): completes at target, pays exactly the reward once, idempotent, bumps questsCompleted ---
{
  let state = createInitialState(BASE_NOW);
  const rolled = rollQuests(state, BASE_NOW);
  const forced = { ...rolled, quests: { ...rolled.quests, ids: ["pet_10", "play_3", "buy_1_item"] } };
  const withProgress = recordEvent(forced, "pets", 10); // hits pet_10's target exactly
  const pointsBefore = withProgress.points;

  const { state: afterCheck, completed } = checkQuests(withProgress, BASE_NOW);
  assert(completed.length === 1 && completed[0].id === "pet_10", `exactly 'pet_10' should complete, got ${JSON.stringify(completed.map((c) => c.id))}`);
  const petQuest = QUEST_CATALOGUE.find((q) => q.id === "pet_10");
  assert(afterCheck.points === pointsBefore + petQuest.reward.points, `reward should be paid exactly once: expected ${pointsBefore + petQuest.reward.points}, got ${afterCheck.points}`);
  assert(afterCheck.quests.completed.pet_10 === BASE_NOW, "completing a quest should stamp it with nowMs");
  assert(afterCheck.stats.questsCompleted === 1, "completing a quest should bump stats.questsCompleted");

  // Idempotent: checking again with no new progress must not re-pay or re-complete.
  const { state: again, completed: completedAgain } = checkQuests(afterCheck, BASE_NOW + 1);
  assert(again === afterCheck, "checkQuests() should return the SAME reference when nothing new completes");
  assert(completedAgain.length === 0, "checkQuests() should report no new completions on the idempotent call");
}

// --- checkQuests(): all-done bonus paid exactly once ---
{
  let state = createInitialState(BASE_NOW);
  const rolled = rollQuests(state, BASE_NOW);
  const forcedIds = ["pet_10", "play_3", "buy_1_item"];
  let forced = { ...rolled, quests: { ...rolled.quests, ids: forcedIds } };
  forced = recordEvent(forced, "pets", 10);
  forced = recordEvent(forced, "plays", 3);
  forced = recordEvent(forced, "purchases", 1);

  const { state: afterAll, completed } = checkQuests(forced, BASE_NOW);
  assert(completed.length === forcedIds.length + 1, `all 3 quests + the bonus pseudo-entry should complete at once, got ${completed.length}`);
  assert(completed.some((c) => c.id === "daily_bonus"), "the all-done bonus pseudo-entry 'daily_bonus' should be in completed");
  assert(afterAll.quests.bonusPaid === true, "bonusPaid should flip to true");

  const expectedPoints = forcedIds.reduce((sum, id) => sum + QUEST_CATALOGUE.find((q) => q.id === id).reward.points, 0) + ALL_DONE_BONUS;
  assert(afterAll.points === expectedPoints, `total points should include every quest reward + ALL_DONE_BONUS, expected ${expectedPoints}, got ${afterAll.points}`);

  // Idempotent: a second call must not re-pay the bonus.
  const { state: again, completed: completedAgain } = checkQuests(afterAll, BASE_NOW + 1);
  assert(again === afterAll, "checkQuests() should be idempotent after the bonus is paid");
  assert(completedAgain.length === 0, "the all-done bonus must not be paid twice");
}

// --- checkQuests(): an unknown id in ids is skipped, not crashed on ---
{
  let state = createInitialState(BASE_NOW);
  const rolled = rollQuests(state, BASE_NOW);
  // A 3rd, still-incomplete known quest keeps this test from also tripping
  // the all-done bonus path — that's covered separately above.
  const forced = { ...rolled, quests: { ...rolled.quests, ids: ["pet_10", "not_a_real_quest_id", "play_3"] } };
  const withProgress = recordEvent(forced, "pets", 10);

  let result;
  try {
    result = checkQuests(withProgress, BASE_NOW);
  } catch (err) {
    console.error(`FAIL: checkQuests() crashed on an unknown quest id: ${err}`);
    process.exit(1);
  }
  assert(result.completed.length === 1 && result.completed[0].id === "pet_10", "the unknown id should be skipped while the real quest still completes");

  const unknownProgress = questProgress(forced);
  assert(unknownProgress.length === 2 && unknownProgress.some((p) => p.id === "pet_10"), "questProgress() should also skip an unknown id, not crash");
}

// --- buildFeedbackMessages() with questsCompleted ---
{
  const change = { changed: false, deltas: [], label: "" };
  const questsCompleted = [{ id: "pet_10", name: "Pet Pal" }];
  const messages = buildFeedbackMessages({ change, unlocked: [], fallbackLabel: "", fallbackTone: "good", questsCompleted });
  assert(messages.length === 1, `questsCompleted alone should produce exactly 1 message, got ${messages.length}`);
  assert(messages[0].message === "Quest complete: Pet Pal", `wording should match, got "${messages[0].message}"`);
  assert(messages[0].kind === "unlock", "the quest-complete message must be tagged kind 'unlock' for carry-forward");

  // Multiple completions -> plural wording.
  const multi = buildFeedbackMessages({ change, unlocked: [], fallbackLabel: "", fallbackTone: "good", questsCompleted: [{ id: "a", name: "A" }, { id: "b", name: "B" }] });
  assert(multi[0].message === "Quests complete: A, B", `plural wording should match, got "${multi[0].message}"`);

  // Ordering: delta, then achievement unlock, then quest.
  const deltaChange = { changed: true, deltas: [{ stat: "happiness", delta: 2, good: true }], label: "Happiness +2", tone: "good" };
  const unlocked = [{ id: "first_pet", name: "First Pet" }];
  const ordered = buildFeedbackMessages({ change: deltaChange, unlocked, fallbackLabel: "", fallbackTone: "good", questsCompleted });
  assert(ordered.length === 3, `delta+unlock+quest should produce exactly 3 messages, got ${ordered.length}`);
  assert(ordered[0].message === "Happiness +2" && ordered[1].message === "Achievement unlocked: First Pet" && ordered[2].message === "Quest complete: Pet Pal", "order must be delta, then achievement unlock, then quest");
}

// --- buildFeedbackMessages() without questsCompleted: byte-identical to before ---
{
  const change = { changed: true, deltas: [{ stat: "happiness", delta: 2, good: true }], label: "Happiness +2", tone: "good" };
  const unlocked = [{ id: "first_pet", name: "First Pet" }];
  const withoutParam = buildFeedbackMessages({ change, unlocked, fallbackLabel: "", fallbackTone: "good" });
  const expected = [
    { message: "Happiness +2", tone: "good", kind: "delta" },
    { message: "Achievement unlocked: First Pet", tone: "good", kind: "unlock" },
  ];
  assert(JSON.stringify(withoutParam) === JSON.stringify(expected), `omitting questsCompleted must leave output byte-identical to before, got ${JSON.stringify(withoutParam)}`);
}

// --- new achievements unlock from questsCompleted ---
{
  let state = { ...createInitialState(BASE_NOW), happiness: 50 };
  state = recordEvent(state, "questsCompleted", 1);
  const { unlocked } = checkAchievements(state, BASE_NOW);
  assert(unlocked.some((a) => a.id === "quest_starter"), "1 completed quest should unlock 'quest_starter'");
  assert(!unlocked.some((a) => a.id === "quest_hound"), "1 completed quest alone must not also unlock 'quest_hound'");

  const hound = checkAchievements({ ...createInitialState(BASE_NOW), stats: { questsCompleted: 15 } }, BASE_NOW);
  assert(hound.unlocked.some((a) => a.id === "quest_hound"), "15 completed quests should unlock 'quest_hound'");
  assert(ACHIEVEMENTS.some((a) => a.id === "quest_starter") && ACHIEVEMENTS.some((a) => a.id === "quest_hound"), "both new achievements should be in the catalogue");
}

console.log(`PASS: all ${passCount} assertions passed in scripts/check-quests.mjs`);
process.exit(0);
