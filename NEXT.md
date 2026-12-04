# NEXT.md

## Daily Quests (this pass)

- ✅ **New Daily Quests system.** `game/quests.js` — pure, same
  no-mutation/same-reference-on-no-op convention as `petState.js`/
  `achievements.js`. An 8-entry `QUEST_CATALOGUE` (pet x10/x25, play x3/x6,
  use 2/4 items, buy 1 item, use the Toy x2); each local calendar day
  `rollQuests()` deterministically picks 3 of them (`pickQuestIds()`, a
  hashed-day seed, no `Math.random`) and snapshots `state.stats` as a
  `baseline` so only progress made *after* the roll counts. `checkQuests()`
  completes a quest the moment its target is hit, pays its reward via the
  existing `awardPoints()`, bumps a new `stats.questsCompleted` counter, and
  pays a one-time `ALL_DONE_BONUS` (20 pts) when all 3 are done. Everything
  lives inside the existing single state object under `state.quests` — no
  new AsyncStorage key, no `SCHEMA_VERSION` bump.
- New presentational `components/Quests.js` (progress bars, styled like
  `Achievements.js`), toggled by a "Daily Quests" button next to the
  Achievements toggle in `components/PetApp.js`. `PetApp.js` rolls quests on
  hydrate, on every tick (so midnight rollover works while the app stays
  open, no toast for it), and before each action (so the baseline is always
  fresh), then runs `checkQuests()` + a second `checkAchievements()` pass so
  the two new quest-themed achievements below can unlock in the same tap.
- `game/feedback.js`'s `buildFeedbackMessages()` gained an optional
  `questsCompleted` param, producing a `kind: "unlock"` toast ordered after
  any achievement-unlock message; omitting it leaves output unchanged.
- `game/achievements.js` gained 2 entries keyed on `questsCompleted`:
  "Quest Starter" (1 quest, 10 pts) and "Quest Hound" (15 quests, 40 pts).
- New `scripts/check-quests.mjs`, wired into `npm test`.

### Follow-ups for a future pass

1. **No quest streak.** Completing all 3 quests several days in a row
   doesn't track or reward a streak — would need one more counter
   (`state.quests.streak` or similar) plus deciding what resets it (a
   missed day? which timezone edge counts as "missed"?).
2. **No reroll button.** Today's 3 quests are fixed once rolled; a player
   stuck with 3 quests they dislike (e.g. all requiring the Shop) has no
   way to shuffle them without waiting for the next calendar day.
3. **Unverified on a real device.** Like several earlier passes' UI work,
   the new `Quests` panel/toggle button and the midnight tick-rollover path
   have only been exercised via the plain-Node check scripts — not on an
   actual phone/simulator (tap targets, scroll behavior, and the
   on-the-day-boundary tick have not been visually confirmed).

## Inventory grouping (this pass)

- ✅ **`components/Inventory.js` now groups by `item.id`** instead of
  rendering one button per array entry. Buying 3 Treats shows one
  "Use Treat (x3)" button (keyed `item.id`, stable) instead of three
  identical buttons keyed by a stale array index. Empty inventory now
  shows "No items" instead of a bare heading. `game/petState.js` and
  `components/PetApp.js` untouched — `useItem()` still looks up by
  `item.id` and removes one copy, so pressing a grouped button behaves
  exactly like pressing one of the old duplicate buttons.

### Follow-ups for a future pass

1. ✅ **No sort/priority for the grouped list** — done. New pure
   `groupInventory(inventory)` in `game/petState.js` orders groups by
   `SHOP_ITEMS` catalogue index, with the free Toy and any unknown ids
   after all catalogue items (first-seen order among themselves).
   `Inventory.js` now just calls it. Covered by new assertions in
   `scripts/check-petstate.mjs`.
2. **No per-item icon/art in Inventory.js.** Still text-only buttons;
   if `Shop.js` ever gets item icons, Inventory could reuse them next
   to the count.
3. ✅ **Grouping logic is local to `Inventory.js`** — done, lifted into
   `groupInventory()` in `game/petState.js` (see item 1).
4. **Shop and Inventory buttons now show each item's effects** (e.g.
   "Treat (10 pts) · Hunger -30") via new `formatEffects()` in
   `game/petState.js`. Shortcut: long titles (name + count + effects)
   haven't been checked on a real narrow-screen device and may wrap —
   not a bug to fix now, just unverified.

## What shipped in this pass

- `game/petState.js` — pure, dependency-free pet-state core: three stats
  (happiness/hunger/energy), `createInitialState()`, `clamp()`,
  `applyElapsed()` for capped offline decay, `pet()`/`play()`/`interact()`,
  `awardPoints()`/`addXp()` with a level curve, `useItem()`, `buyItem()`
  (against a `SHOP_ITEMS` catalogue), and `mood()`.
- `game/petStorage.js` — AsyncStorage persistence under a single versioned
  key (`digipet:state:v2`), with safe load/save and migration from the
  legacy `"happiness"` key.
- `components/PetApp.js` rewired onto the above: hydrate-then-catch-up-decay
  on mount, one tick interval instead of two (it now does elapsed-decay,
  free-toy regen, and persistence together), and the always-truthy
  `(happiness => 51)` bug fixed to a real `state.happiness >= 51` check
  against current (not stale-closure) state.
- `components/StatBar.js` — new presentational bar for happiness/hunger/energy.
- `components/Shop.js` — new catalogue UI (Treat/Ball/Bone/Nap Mat), wired to
  the pure `buyItem()`.
- Points are finally earnable (tap/long-press) and spendable (Shop).
- ✅ **Achievements/milestones system.** New `game/achievements.js` — a pure,
  import-free `ACHIEVEMENTS` catalogue (first pet, 50 pets, 10 plays, first
  purchase, 5 items used, level 5, level 10, 200 points banked, max
  happiness, 5 toy uses), `recordEvent()` to bump lifetime `state.stats`
  counters, `checkAchievements()` to unlock+pay out newly-qualifying ones
  (idempotent — an id in `state.achievements` is never re-tested or
  re-paid), and `achievementProgress()` for UI display. `createInitialState()`
  gained `stats: {}` / `achievements: {}`, and a new `normalizeState()`
  upgrades an old save to have both without touching any of its real
  progress — `game/petStorage.js`'s `loadState()` now routes every return
  path through it. `components/PetApp.js`'s `applyAction()` records the
  right event kind per action and runs `checkAchievements()` after, and any
  newly-unlocked achievement took over the existing `StatFeedback` toast
  slot for that action — **superseded, see item 12**: it's now queued
  alongside the stat delta instead of overwriting it. New presentational
  `components/Achievements.js`
  (locked/unlocked, progress, unlock date), toggled by a button next to Shop.
  Reward points are paid via the existing `awardPoints()` — no parallel
  points path. Covered by new `scripts/check-achievements.mjs`, wired into
  `npm test` alongside `check-petstate.mjs`.

## Follow-ups (not done, deliberately out of scope this pass)

1. **Move the game rules onto the unused `redux`/`react-redux` dependency.**
   `petState.js`'s pure reducer-shaped functions (`pet`, `play`, `useItem`,
   `buyItem`, `applyElapsed`) map cleanly onto Redux actions/reducers if the
   app ever needs cross-component state sharing beyond `PetApp.js`. Adding a
   store was explicitly out of scope for this pass (architectural change).
2. **Add Jest + unit tests for `game/petState.js`.** The module was written
   to be import-free specifically so it's trivially testable; today it's
   only verified by an ad-hoc `node -e` self-check. A real `jest` +
   `@testing-library/react-native` setup (not currently a dependency) would
   let this run in CI.
3. **Move the free-toy regen check into `game/petState.js`** as a pure
   helper (e.g. `maybeRegenToy(state)`) instead of living inline in
   `PetApp.js`'s tick handler — it's currently the one bit of game logic
   that isn't in the pure module, purely because it was a direct 1:1 bugfix
   of existing inline code.
4. ✅ **Per-stat feeding/animation feedback** — done. `components/PetApp.js`
   now routes tap, long-press, item-use, and Shop buys through a single
   `applyAction()` helper: the same `triggerHappyAnimation()`/bark/vibration
   fire for all four, a `<StatFeedback>` toast (new `components/StatFeedback.js`,
   driven by the new `describeChange()` in `game/petState.js`) shows the
   per-stat delta (e.g. "Hunger -30", colored by whether the change was
   good/bad), and no-op actions (item not held / can't afford) produce no
   feedback at all. Also fixed `saveState()` being called inside `setState`
   updaters (unsafe under StrictMode) and `handleUseItem`'s save being
   silently throttled — every action now force-saves exactly once, outside
   the updater.
5. **Pet evolution at level 5 (and beyond)** — swap `pixelPuppy.png` for an
   evolved sprite once `state.level` crosses a threshold, using the leveling
   system already in `petState.js`.
6. ✅ **Move the free-toy regen check into `game/petState.js`** — done. The
   toy now has a real cooldown (`TOY_REGEN_COOLDOWN_MS`, ~10 minutes) instead
   of the always-truthy `happiness >= 51` check, tracked via a
   `toyAvailableAt` timestamp stamped by `useItem()` and consumed by the new
   pure `maybeRegenToy()`. `PetApp.js`'s tick effect calls it instead of
   inlining the logic, and its `saveState()` call was moved outside the
   `setState` updater (mirroring `applyAction()`) for the same StrictMode
   reason. Also added `scripts/check-petstate.mjs` — the repo's first real
   automated check, wired to `npm test`.
7. **No real test framework yet, just the one plain script.**
   `scripts/check-petstate.mjs` is hand-rolled (no runner, no watch mode, no
   per-test isolation reporting) — it's a real improvement over the old
   ad-hoc `node -e` check but still just one big script with a shared
   assertion counter. A minimal test runner (even something dependency-free
   like Node's built-in `node:test`, which ships with Node 18+ and needs no
   npm install) would give per-assertion pass/fail output instead of
   stop-on-first-failure.
8. ✅ **Show the toy cooldown in the UI** — done. New presentational
   `components/ToyCooldown.js` renders "Toy back in m:ss" under the
   Inventory while the toy is on cooldown (and "Toy coming back…" in the
   brief gap before the tick restores it, never "0:00"). It keeps its own 1s
   clock only while there's something to count down, so `PetApp.js` gained no
   interval. Driven by the new pure `toyCooldownRemainingMs()` /
   `formatCooldown()` in `game/petState.js`, asserted in
   `scripts/check-petstate.mjs`. The component itself is not machine-tested
   (no RN test setup — see item 2).
9. **Make the toy cooldown length configurable.** `TOY_REGEN_COOLDOWN_MS` is
   still a hardcoded constant; a difficulty/settings option (or per-level
   scaling) would be a small change now that the countdown reads it live.
10. **Component-level tests for `ToyCooldown`.** Once Jest +
    `@testing-library/react-native` exist (item 2), add a fake-timers test
    that the interval starts only while counting and is cleared on unmount.
11. ✅ **Countdown feedback on toy return (toast only)** — done. New pure
    `toyJustReturned(prev, next)` in `game/petState.js` detects the exact
    missing->present inventory transition `maybeRegenToy()` produces.
    `components/PetApp.js`'s tick effect now captures `applyElapsed()`'s
    result as `afterDecay` before calling `maybeRegenToy()`, and when
    `toyJustReturned(afterDecay, next)` is true it APPENDS (not replaces) a
    `{ message: "Your Toy is back!", tone: "good", kind: "unlock" }` entry
    onto the same toast queue `applyAction()` uses, so it can't cut off an
    in-flight action toast. Deliberately toast-only, no bark/sound/
    vibration — those would fire from a background timer and surprise the
    player; sound/vibration for this stays open, see item 15.
12. ✅ **Achievement toast queueing** — done. New `game/feedback.js`
    (import-free, same convention as `game/petState.js`) exports
    `buildFeedbackMessages({ change, unlocked, fallbackLabel, fallbackTone })`,
    returning an ORDERED list of `{ message, tone }` entries — the stat-delta
    (or fallback) message first, then one combined unlock message — instead
    of the achievement unlock overwriting the stat delta the way it used to.
    `components/PetApp.js` now holds a `toastQueue` array (replaced wholesale
    per action, never appended, so rapid tapping can't build a backlog) and
    only ever renders `toastQueue[0]`. `components/StatFeedback.js` gained an
    `onDone` prop, invoked from the fade animation's own completion callback
    — guarded on `finished` so an interrupted/replaced toast (`finished:
    false`, e.g. a newer queue replacing this one mid-animation) never
    advances the queue early. `PetApp.js` shifts the queue in `onDone`,
    revealing the next message once the current one's full ~1050ms
    animation genuinely completes. Covered by new assertions appended to
    `scripts/check-achievements.mjs` (delta-only, unlock-only, delta+unlock,
    fallback+unlock, multi-unlock plural wording, empty case, and a
    realistic `createInitialState()` → `pet()` → `recordEvent("pets")` →
    `checkAchievements()` → `describeChange()` → `buildFeedbackMessages()`
    end-to-end case asserting "Happiness +2" then "Achievement unlocked:
    First Pet" in that order) — no `package.json` change needed since it
    reused the existing `check-achievements.mjs` entry in `npm test` rather
    than adding a new script. Item 11 (toy-return toast) can now push onto
    this same queue instead of fighting StatFeedback's single slot.
    Each entry is tagged `kind: "delta" | "unlock"`; when a new action
    replaces the queue, any unlock still waiting its turn (not yet shown) is
    carried forward after the new action's messages, so a fast double-tap
    on the action that earns "First Pet" can't silently lose the unlock
    toast. Stale stat deltas are still dropped, so no backlog builds up.
13. **Achievements screen is inline, not a dedicated screen/modal.**
    `showAchievements` just toggles `components/Achievements.js` in place
    under Shop — fine today, but will want a real modal or nav route once
    the screen has more going on than a scrollable list.
14. ✅ **Progress bars for achievements, not just "current / target" text** —
    done. Each row in `components/Achievements.js` now renders a thin
    filled-track bar under the "current / target" text, mirroring
    `StatBar.js`'s track/fill visual pattern (declared as local styles, not
    imported). Width is the clamped current/target percentage, guarded
    against a missing/zero target or NaN; unlocked rows always show a full
    bar in a distinct "done" colour.
15. ✅ **A toy-return-timed achievement** — done. `maybeRegenToy()` now
    stamps `toyReturnedAt` on the regen branch, and `game/petState.js`
    exports `TOY_QUICK_CATCH_MS` (60s) plus the pure `isQuickToyCatch(state,
    nowMs)` check. `game/achievements.js` gained `toy_quick_catch` ("Quick
    Paws", 15 points), and `components/PetApp.js`'s `handleUseItem` records
    a `quickToyCatches` event when the Toy is used within that window.
    Still open from item 11: bark/sound/vibration when the toy returns —
    left out on purpose since it fires from a background timer.
16. ✅ **Fresh saves no longer unlock "Pure Joy" on the very first tap** —
    done. `createInitialState()` used to start happiness at `STAT_MAX`
    itself, so a brand new pet's first action unlocked both `first_pet` and
    `max_happiness` together, making the latter meaningless. It now starts
    at a new `INITIAL_HAPPINESS` (80), exported next to `STAT_MAX` in
    `game/petState.js`, so `max_happiness` actually has to be earned. 80
    still lands on the "Happy" mood tier given a fresh pet's hunger (0) and
    energy (100). `scripts/check-petstate.mjs`'s decay/mutation assertions
    were updated to use the constant instead of a hardcoded 100, and
    `scripts/check-achievements.mjs` gained an assertion that a freshly
    created state never has `max_happiness` unlocked (plus
    `INITIAL_HAPPINESS < STAT_MAX`). Still open: the achievements list is
    capped at 240px and scrolls, but has not been checked on a real device.

## Fixed

- ✅ **`playSound()` leaked a native audio player on every tap/long-press.**
  `components/PetApp.js`'s `playSound()` called `Audio.Sound.createAsync(Bark,
  { shouldPlay: true })` (which already starts playback) and then also
  `await sound.playAsync()` (redundant, and risked restarting the clip), and
  only attached the `didJustFinish` → `unloadAsync()` callback via
  `setOnPlaybackStatusUpdate()` AFTER both awaits resolved — for a short
  clip, playback could finish before the callback was ever attached, so the
  unload never ran. Fixed by passing the status callback as `createAsync`'s
  third argument (attached before playback starts) and dropping the
  redundant `playAsync()` call; also added `.catch(() => {})` on the
  `unloadAsync()` call so a failed unload can't surface as an unhandled
  promise rejection. This was inferred from reading the `expo-av` API shape,
  not confirmed empirically — this sandbox has no RN test harness or real
  device to actually observe the leak before/after. Worth a real-device
  smoke test (tap repeatedly, check native audio session/player count)
  before fully trusting it fixed.
