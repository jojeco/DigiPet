// game/quests.js
//
// Pure Daily Quests system, same no-mutation/same-reference-on-no-op
// convention as petState.js/achievements.js. Lives inside the existing
// state object as `state.quests = { day, ids, baseline, completed,
// bonusPaid }` — no new AsyncStorage key. `baseline` snapshots state.stats
// at roll time so progress only counts events after the roll. Imports only
// `awardPoints` from petState.js — not recordEvent from achievements.js,
// to avoid a cycle (achievements.js already imports petState.js).

import { awardPoints } from "./petState.js";

function clamp(value, min, max) {
  if (typeof value !== "number" || Number.isNaN(value)) return min;
  return Math.min(max, Math.max(min, value));
}

// Fixed catalogue; each target is against an existing lifetime stat counter.
export const QUEST_CATALOGUE = [
  { id: "pet_10", name: "Pet Pal", description: "Pet your DigiPet 10 times today.", kind: "pets", target: 10, reward: { points: 10 } },
  { id: "pet_25", name: "Pet Champion", description: "Pet your DigiPet 25 times today.", kind: "pets", target: 25, reward: { points: 20 } },
  { id: "play_3", name: "Playtime", description: "Play with your DigiPet 3 times today.", kind: "plays", target: 3, reward: { points: 10 } },
  { id: "play_6", name: "Big Playtime", description: "Play with your DigiPet 6 times today.", kind: "plays", target: 6, reward: { points: 20 } },
  { id: "use_2_items", name: "Dip Into The Bag", description: "Use 2 items from your inventory today.", kind: "itemsUsed", target: 2, reward: { points: 15 } },
  { id: "buy_1_item", name: "Shop Trip", description: "Buy 1 item from the Shop today.", kind: "purchases", target: 1, reward: { points: 10 } },
  { id: "toy_2", name: "Fetch Twice", description: "Use the Toy 2 times today.", kind: "toysUsed", target: 2, reward: { points: 15 } },
  { id: "use_4_items", name: "Well Supplied", description: "Use 4 items from your inventory today.", kind: "itemsUsed", target: 4, reward: { points: 25 } },
];

export const QUESTS_PER_DAY = 3;
export const ALL_DONE_BONUS = 20;

// Local-date "YYYY-MM-DD" string (not UTC), so "the day changes" matches
// the player's own clock/calendar.
export function dayKey(nowMs = Date.now()) {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// Deterministic string hash (no Math.random anywhere here), seeds which
// catalogue ids today's quests are.
function hashString(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h >>> 0;
}

// Deterministically picks QUESTS_PER_DAY distinct catalogue ids for `day` —
// same day string always yields the same ids.
export function pickQuestIds(day) {
  let seed = hashString(String(day));
  const pool = QUEST_CATALOGUE.map((q) => q.id);
  const chosen = [];
  while (chosen.length < QUESTS_PER_DAY && pool.length > 0) {
    // Math.imul() keeps this an exact 32-bit multiply (plain `*` would lose
    // precision past 2^53 and leave the low bits — and thus `% pool.length`
    // — almost constant). Index off the HIGH bits: an LCG's low bits have a
    // much shorter period than its high bits.
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    const idx = (seed >>> 16) % pool.length;
    chosen.push(pool[idx]);
    pool.splice(idx, 1);
  }
  return chosen;
}

// Rolls today's quests into state if missing, malformed, or stale (a
// different day). Same reference if today's quests already exist.
export function rollQuests(state, nowMs = Date.now()) {
  const day = dayKey(nowMs);
  const q = state.quests;
  const malformed = !q || typeof q !== "object" || typeof q.day !== "string" || !Array.isArray(q.ids);

  if (malformed || q.day !== day) {
    return {
      ...state,
      quests: {
        day,
        ids: pickQuestIds(day),
        baseline: { ...(state.stats || {}) },
        completed: {},
        bonusPaid: false,
      },
    };
  }

  return state;
}

// Read-only projection of today's quests for UI display. [] before the
// first rollQuests() call. Unknown ids (e.g. a future catalogue change) are
// silently skipped.
export function questProgress(state) {
  const q = state && state.quests;
  if (!q || !Array.isArray(q.ids)) return [];

  const stats = state.stats || {};
  const baseline = q.baseline || {};
  const completed = q.completed || {};

  const items = [];
  for (const id of q.ids) {
    const quest = QUEST_CATALOGUE.find((c) => c.id === id);
    if (!quest) continue; // unknown id — ignore safely

    const current = clamp((stats[quest.kind] || 0) - (baseline[quest.kind] || 0), 0, quest.target);
    items.push({
      id: quest.id,
      name: quest.name,
      description: quest.description,
      current,
      target: quest.target,
      done: completed[quest.id] != null,
      reward: quest.reward,
    });
  }
  return items;
}

// Completes any of today's quests that just hit target: pays its reward
// via awardPoints() and bumps stats.questsCompleted (recordEvent()-style
// one-liner, inlined to avoid a cycle with achievements.js). Pays
// ALL_DONE_BONUS once, with a `{ id: "daily_bonus", ... }` pseudo-entry,
// when every (known) quest is done. Idempotent: same `state` reference and
// `completed: []` when nothing new finishes. Unknown ids are skipped.
export function checkQuests(state, nowMs = Date.now()) {
  const q = state.quests;
  if (!q || !Array.isArray(q.ids)) return { state, completed: [] };

  const stats = state.stats || {};
  const baseline = q.baseline || {};
  const completedMap = { ...(q.completed || {}) };
  const completedList = [];
  let next = state;

  const knownIds = q.ids.filter((id) => QUEST_CATALOGUE.some((c) => c.id === id));

  for (const id of knownIds) {
    if (completedMap[id] != null) continue;
    const quest = QUEST_CATALOGUE.find((c) => c.id === id);

    const current = clamp((stats[quest.kind] || 0) - (baseline[quest.kind] || 0), 0, quest.target);
    if (current < quest.target) continue;

    completedMap[id] = nowMs;
    next = { ...next, quests: { ...next.quests, completed: { ...completedMap } } };
    if (quest.reward && typeof quest.reward.points === "number") {
      next = awardPoints(next, quest.reward.points);
    }
    // recordEvent()-style bump, inlined (see module header for why).
    const nextStats = next.stats || {};
    next = { ...next, stats: { ...nextStats, questsCompleted: (nextStats.questsCompleted || 0) + 1 } };
    completedList.push(quest);
  }

  const allDone = knownIds.length > 0 && knownIds.every((id) => completedMap[id] != null);
  if (allDone && !next.quests.bonusPaid) {
    next = { ...next, quests: { ...next.quests, bonusPaid: true } };
    next = awardPoints(next, ALL_DONE_BONUS);
    completedList.push({ id: "daily_bonus", name: "All daily quests" });
  }

  if (completedList.length === 0) return { state, completed: [] };
  return { state: next, completed: completedList };
}
