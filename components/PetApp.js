// Importing necessary modules and components from React, React Native,
// gesture handlers for interactive animations, and sound management from expo-av.
import React, { useState, useEffect, useRef } from "react";
import { View, Text, Button, StyleSheet, Image, Animated, Vibration } from "react-native"; // Corrected import
import {
  TapGestureHandler,
  LongPressGestureHandler,
  State,
  GestureHandlerRootView,
} from "react-native-gesture-handler";
import Inventory from "./Inventory"; // Custom component for managing inventory items
import Points from "./Points"; // Custom component for displaying points
import StatBar from "./StatBar"; // Presentational stat bars (happiness/hunger/energy)
import ToyCooldown from "./ToyCooldown"; // Countdown until the free toy is back (display only, owns its own 1s clock)
import Shop from "./Shop"; // Buyable items, spends points
import StatFeedback from "./StatFeedback"; // Floating toast for stat changes from item use / shop buys
import Achievements from "./Achievements"; // Presentational achievements list
import Quests from "./Quests"; // Presentational daily-quests list
import Bark from "../assets/dogBarking.mp3"; // Sound assets for pet interactions
import { Audio } from 'expo-av'; // Module for handling audio playback
import {
  pet as petAction,
  play as playAction,
  useItem as applyItem,
  buyItem,
  applyElapsed,
  maybeRegenToy,
  toyJustReturned,
  isQuickToyCatch,
  mood,
  describeChange,
} from "../game/petState"; // Pure game rules — see game/petState.js
import { recordEvent, checkAchievements, achievementProgress } from "../game/achievements"; // Milestones system, built on the same pure-state convention
import { rollQuests, checkQuests, questProgress } from "../game/quests"; // Daily Quests system, built on the same pure-state convention
import { buildFeedbackMessages } from "../game/feedback"; // Orders stat-delta + achievement-unlock + quest-complete messages into a queue instead of one overwriting the other
import { loadState, saveState } from "../game/petStorage"; // AsyncStorage persistence

// How often the "time passes" tick runs while the app is open. This is the
// single interval that replaces the old happiness-decay + toy-regen
// intervals: it applies elapsed-time decay via applyElapsed() and persists.
const TICK_INTERVAL_MS = 7000;

const PetApp = () => {
  // Single source of truth for the whole pet: stats, points, xp, level,
  // inventory, lastSeen. `null` until loadState()+applyElapsed() resolve on
  // mount, so we don't render undefined.happiness.
  const [state, setState] = useState(null);

  // useRef hook to manage the animation scale for the pet image.
  const scaleAnim = useRef(new Animated.Value(1)).current;
  // Keep the latest state in a ref too, so the unmount cleanup can save the
  // most recent value without needing state in its dependency array, and so
  // applyAction() (below) can read the current state from outside setState.
  const stateRef = useRef(null);
  // Guards setState/setToast calls that could otherwise fire after unmount
  // (e.g. if a gesture handler resolves its async playSound() late).
  const isMountedRef = useRef(true);
  // Monotonic counter used as StatFeedback's `nonce` so an identical toast
  // message (e.g. using the same item twice) still re-triggers the fade.
  const toastNonceRef = useRef(0);

  // Floating toast queue for item-use / shop-buy / achievement feedback. A
  // single action can produce more than one message (e.g. a stat delta AND
  // an achievement unlock) — see game/feedback.js's buildFeedbackMessages().
  // Only toastQueue[0] is ever rendered; StatFeedback's onDone shifts it off
  // once that message's animation genuinely finishes, revealing the next
  // one. A new action REPLACES the queue (see applyAction() below), keeping
  // only not-yet-shown achievement unlocks, so rapid tapping can't build a
  // stale backlog of stat deltas but never silently loses an unlock. Each
  // entry carries its own `nonce` (from toastNonceRef) so StatFeedback
  // re-animates even when two entries in a row have identical text.
  const [toastQueue, setToastQueue] = useState([]);

  // Whether the achievements list is currently shown. Toggled by a button
  // rendered alongside Shop — see the JSX below.
  const [showAchievements, setShowAchievements] = useState(false);

  // Whether the Daily Quests panel is currently shown. Same toggle pattern
  // as showAchievements, rendered next to it.
  const [showQuests, setShowQuests] = useState(false);

  // Function to trigger device vibration as feedback.
  const triggerVibrationFeedback = () => {
    Vibration.vibrate(100); // Vibrate for 100 milliseconds
  };

  // Function to trigger a happy animation for the pet image.
  const triggerHappyAnimation = () => {
    Animated.sequence([
      Animated.timing(scaleAnim, {
        toValue: 1.2,
        duration: 200,
        useNativeDriver: true,
      }),
      Animated.timing(scaleAnim, {
        toValue: 1,
        duration: 200,
        useNativeDriver: true,
      }),
    ]).start();
  };


  // On mount: hydrate from storage, apply decay for time spent away, then
  // start a single tick interval that keeps applying elapsed-time decay and
  // persisting while the app is open. On unmount: persist one last time and
  // clear the interval.
  useEffect(() => {
    let tickId;
    let cancelled = false;
    // Re-arm on every effect run, not just at useRef() init: React 18's
    // StrictMode mounts, tears down, then re-mounts effects in dev, so a ref
    // that is only ever set to false in the cleanup would stay false for the
    // rest of the session and silently block every later setState below.
    isMountedRef.current = true;

    const hydrate = async () => {
      const loaded = await loadState();
      const now = Date.now();
      const caughtUp = applyElapsed(loaded, now);
      // Rolls in today's Daily Quests if there are none yet, or if the saved
      // ones are from a previous day (app was closed across midnight) — see
      // game/quests.js's rollQuests(). No-ops (same reference) otherwise.
      const withQuests = rollQuests(caughtUp, now);
      if (cancelled) return;
      stateRef.current = withQuests;
      setState(withQuests);
      await saveState(withQuests, { force: true });

      tickId = setInterval(() => {
        // Read from stateRef (not a setState updater) so saveState() below
        // can run OUTSIDE the updater — same StrictMode-safety reasoning as
        // applyAction() above: React may invoke an updater more than once,
        // which would duplicate the AsyncStorage write.
        const prev = stateRef.current;
        if (!prev) return;
        const now = Date.now();
        const afterDecay = applyElapsed(prev, now);
        // Re-add the free Toy once its cooldown (set by useItem() when it
        // was last consumed) has elapsed — see maybeRegenToy() in
        // game/petState.js. No-ops (returns the same reference) when a
        // regen isn't due yet.
        const regenned = maybeRegenToy(afterDecay, now);
        // Rolls over to a new day's Daily Quests while the app is open, so
        // a long-running session still gets fresh quests at midnight
        // instead of only on the next cold start. No toast for this —
        // same reasoning as the toy-regen tick: a background timer firing
        // this shouldn't interrupt the player. No-ops most ticks (same
        // reference) since the day hasn't changed.
        const next = rollQuests(regenned, now);

        stateRef.current = next;
        if (isMountedRef.current) setState(next);
        saveState(next, { force: true }); // always persist on the decay tick

        // The toy came back on this tick (item 11 in NEXT.md) — append a
        // toast so the player notices without opening Inventory. Appended
        // (not replacing the queue) so this can't cut off an in-flight
        // action toast; deliberately no bark/sound/vibration — this fires
        // from a background timer and would be surprising (sound stays
        // open, see NEXT.md item 11/15).
        if (toyJustReturned(afterDecay, next) && isMountedRef.current) {
          setToastQueue((q) => [
            ...q,
            {
              message: "Your Toy is back!",
              tone: "good",
              kind: "unlock",
              nonce: toastNonceRef.current++,
            },
          ]);
        }
      }, TICK_INTERVAL_MS); // Apply elapsed-time decay + toy regen + persist every ~7s
    };

    hydrate();

    // Clear interval and do a final save on unmount.
    return () => {
      cancelled = true;
      isMountedRef.current = false;
      if (tickId) clearInterval(tickId);
      if (stateRef.current) {
        saveState(stateRef.current, { force: true });
      }
    };
  }, []);

  // Function to play the pet interaction sound.
  const playSound = async () => {
    let sound;
    ({ sound } = await Audio.Sound.createAsync(
      Bark,
      { shouldPlay: true },
      async (status) => {
        if (status.didJustFinish) {
          await sound.unloadAsync().catch(() => {});
        }
      }
    ));
  };

  // Single entry point for every user action that mutates pet state (tap,
  // long-press, use-item, shop-buy). Reads the current state from
  // stateRef (not from a setState updater, since saveState() must run
  // OUTSIDE the updater — calling it inside is unsafe: React may invoke an
  // updater more than once under StrictMode/concurrent mode, which would
  // duplicate the AsyncStorage write). `fn` is one of the pure petState.js
  // functions; per that module's convention, a no-op action (e.g. using an
  // item you don't hold, or buying something you can't afford) returns the
  // SAME object back, which we detect via reference equality and bail out
  // of early — no state update, no save, no animation/sound/vibration/toast.
  // `fallbackLabel` covers actions that are real but move none of the three
  // stats describeChange() watches (a Shop purchase only spends points and
  // grows the inventory), so they still get a toast.
  // `kinds` lists which lifetime achievements/achievements.js stat counters
  // this action should bump (e.g. ["pets"], ["purchases"]) — see
  // game/achievements.js's recordEvent(). After bumping, checkAchievements()
  // runs against the resulting state; any newly-unlocked achievements are
  // QUEUED alongside the stat-delta/fallback message for this action (via
  // game/feedback.js's buildFeedbackMessages()), not swapped in over it —
  // both play, stat delta first, then the unlock.
  const applyAction = async (fn, options = {}) => {
    const { animate = true, fallbackLabel = "", fallbackTone = "good", kinds = [] } = options;
    const prev = stateRef.current;
    if (!prev) return;

    const now = Date.now();
    // Roll BEFORE the action, so if today's quests don't exist yet (or are
    // stale), this action's own stat bump lands against the fresh
    // baseline — never counted as "already progress" from before the roll.
    const rolled = rollQuests(prev, now);

    let next = fn(rolled);
    if (next === rolled) {
      // The action itself was a no-op (fn didn't change anything), but the
      // quest roll above might still have changed `rolled` vs `prev` (a
      // new day) — persist that silently, with no toast, so it isn't lost.
      if (rolled !== prev) {
        stateRef.current = rolled;
        if (isMountedRef.current) setState(rolled);
        saveState(rolled, { force: true });
      }
      return; // no-op action — nothing changed, nothing to feed back
    }

    for (const kind of kinds) {
      next = recordEvent(next, kind);
    }
    let { state: withAchievements, unlocked } = checkAchievements(next, now);
    next = withAchievements;

    // Complete any of today's quests this action just finished, then check
    // achievements once more so a questsCompleted-based achievement (Quest
    // Starter/Quest Hound) can unlock in the very same action.
    const { state: withQuests, completed: questsCompleted } = checkQuests(next, now);
    next = withQuests;
    const { state: withAchievements2, unlocked: unlockedAgain } = checkAchievements(next, now);
    next = withAchievements2;
    unlocked = unlocked.concat(unlockedAgain);

    stateRef.current = next;
    if (isMountedRef.current) setState(next);
    saveState(next, { force: true }); // force-save exactly once, outside the updater

    const change = describeChange(prev, next);
    const messages = buildFeedbackMessages({ change, unlocked, fallbackLabel, fallbackTone, questsCompleted });
    if (messages.length > 0 && isMountedRef.current) {
      // Give each message in this action's result its own nonce (keeping
      // the existing per-action counter pattern) so StatFeedback re-animates
      // between them even if two entries happen to share identical text.
      // This REPLACES the queue rather than appending, so rapid tapping
      // never builds a stale backlog of stat deltas — but any achievement
      // unlock still WAITING its turn (index 1+, i.e. not yet shown) is
      // carried forward after this action's messages so it can't be lost.
      const queued = messages.map((m) => ({ ...m, nonce: toastNonceRef.current++ }));
      setToastQueue((q) => [...queued, ...q.slice(1).filter((m) => m.kind === "unlock")]);
    }

    if (animate) {
      triggerHappyAnimation(); // Trigger animation
      // A failed bark must not reject this handler: Inventory/Shop buttons
      // now route through here and don't await the promise, so a rejection
      // would surface as an unhandled one and skip the vibration below.
      try {
        await playSound(); // Play sound
      } catch (err) {
        console.warn("playSound failed", err);
      }
      triggerVibrationFeedback(); // Vibrate
    }
  };

  // Event handlers for tap and long press gestures on the pet image.
  const handleTap = async ({ nativeEvent }) => {
    if (nativeEvent.state === State.END) {
      console.log("Pet tapped!");
      await applyAction(petAction, { kinds: ["pets"] }); // +2 happiness, small energy cost, points/xp
    }
  };

  // Function to handle long press gesture on the pet image.
  const handleLongPress = async ({ nativeEvent }) => {
    if (nativeEvent.state === State.ACTIVE) {
      console.log("Pet long-pressed!");
      await applyAction(playAction, { kinds: ["plays"] }); // +15 happiness, bigger energy cost, points/xp
    }
  };

  const handleUseItem = async (item) => {
    // fallbackLabel covers a no-op *stat* change (e.g. using the toy at
    // 100 happiness already) — describeChange() would report "no change"
    // even though the item really was consumed. Every real item use counts
    // toward "itemsUsed"; the free Toy specifically also counts toward
    // "toysUsed" (a separate lifetime counter, unrelated to its cooldown).
    const kinds = ["itemsUsed"];
    if (item.id === "toy") {
      kinds.push("toysUsed");
      if (isQuickToyCatch(stateRef.current, Date.now())) kinds.push("quickToyCatches");
    }
    await applyAction((prev) => applyItem(prev, item.id), {
      fallbackLabel: `Used ${item.name}`,
      kinds,
    }); // no-op entirely if item isn't actually held
  };

  const handleBuy = async (item) => {
    // A purchase moves points/inventory, not happiness/hunger/energy, so it
    // needs an explicit label — describeChange() would report "no change".
    await applyAction((prev) => buyItem(prev, item.id), {
      fallbackLabel: `Bought ${item.name}`,
      kinds: ["purchases"],
    }); // no-op if points < item.cost
  };

  if (!state) {
    return (
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View style={styles.topContainer}>
          <Text style={styles.text}>Loading…</Text>
        </View>
      </GestureHandlerRootView>
    );
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <View style={styles.topContainer}>
        <Text style={styles.text}>{mood(state)} · Level {state.level}</Text>
        <StatBar label="Happiness" value={state.happiness} color="#4CAF50" />
        <StatBar label="Hunger" value={state.hunger} color="#E57373" />
        <StatBar label="Energy" value={state.energy} color="#64B5F6" />
        <Points points={state.points} />
        <Inventory inventory={state.inventory} onUseItem={handleUseItem} />
        <ToyCooldown
          toyAvailableAt={state.toyAvailableAt}
          hasToy={state.inventory.some((i) => i.id === "toy")}
        />
        <Shop points={state.points} onBuy={handleBuy} />
        <Button
          title={showAchievements ? "Hide Achievements" : "Achievements"}
          onPress={() => setShowAchievements((prevShown) => !prevShown)}
        />
        {showAchievements ? <Achievements items={achievementProgress(state)} /> : null}
        <Button
          title={showQuests ? "Hide Quests" : "Daily Quests"}
          onPress={() => setShowQuests((prevShown) => !prevShown)}
        />
        {showQuests ? <Quests items={questProgress(state)} /> : null}
      </View>

      <TapGestureHandler onHandlerStateChange={handleTap}>
        <LongPressGestureHandler
          onHandlerStateChange={handleLongPress}
          minDurationMs={800}
        >
          <View style={styles.petContainer}>
          {toastQueue.length > 0 ? (
            <StatFeedback
              message={toastQueue[0].message}
              tone={toastQueue[0].tone}
              nonce={toastQueue[0].nonce}
              onDone={() => isMountedRef.current && setToastQueue((q) => q.slice(1))}
            />
          ) : null}
          <Animated.View style={{ transform: [{ scale: scaleAnim }] }}>

            <Image
              source={require("../assets/pixelPuppy.png")}
              style={styles.petImage}
            />
            </Animated.View>
          </View>
        </LongPressGestureHandler>
      </TapGestureHandler>
    </GestureHandlerRootView>
  );
};

const styles = StyleSheet.create({
  topContainer: {
    // Takes necessary space only, allowing petContainer to be at the bottom
    justifyContent: "flex-start",
    alignItems: "center",

  },
  container: {
    flex: 1,
    justifyContent: "space-between", // This separates top content and pet container
  },
  text: {
    marginTop: 20, // Adjust as necessary for your layout
    fontSize: 18,
  },
  petContainer: {
    flex: 1, // Take up all available space
    justifyContent: 'flex-end', // Align children (the pet image) to the bottom
    alignItems: 'center', // Center children horizontally
    marginBottom: 50, // If you want some space from the bottom edge
  },
  petImage: {
    width: 200,
    height: 200,
  },
});


export default PetApp;
