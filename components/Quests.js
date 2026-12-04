// components/Quests.js
//
// Presentational list of today's Daily Quests — name, progress bar,
// current/target, and reward per quest. Takes the output of
// game/quests.js's questProgress(state) as `items`. Holds no game logic
// and no timers of its own — same convention as components/Achievements.js,
// styling copied from it for consistency.
import React from "react";
import { View, Text, ScrollView, StyleSheet } from "react-native";

const Quests = ({ items }) => {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Daily Quests</Text>
      {!items || items.length === 0 ? (
        <Text style={styles.description}>No quests today</Text>
      ) : (
        <ScrollView style={styles.list} nestedScrollEnabled>
          {items.map((item) => {
            const rawPct = item.target ? (item.current / item.target) * 100 : 0;
            const pct = item.done ? 100 : Math.max(0, Math.min(100, Number.isFinite(rawPct) ? rawPct : 0));
            const rewardPoints = item.reward && typeof item.reward.points === "number" ? item.reward.points : 0;

            return (
              <View key={item.id} style={[styles.row, item.done && styles.rowDone]}>
                <Text style={styles.name}>
                  {item.done ? "✓ " : "• "}
                  {item.name}
                </Text>
                <Text style={styles.description}>{item.description}</Text>
                <Text style={styles.progress}>
                  {Math.min(item.current, item.target)} / {item.target} · {rewardPoints} pts
                </Text>
                <View style={styles.progressTrack}>
                  <View
                    style={[styles.progressFill, { width: `${pct}%` }, item.done && styles.progressFillDone]}
                  />
                </View>
              </View>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: "90%",
    marginVertical: 10,
  },
  title: {
    fontSize: 18,
    fontWeight: "600",
    marginBottom: 6,
  },
  list: {
    maxHeight: 240,
  },
  row: {
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#ccc",
    opacity: 0.6,
  },
  rowDone: {
    opacity: 1,
  },
  name: {
    fontSize: 15,
    fontWeight: "600",
  },
  description: {
    fontSize: 12,
    color: "#666",
  },
  progress: {
    fontSize: 12,
    color: "#333",
  },
  progressTrack: {
    height: 5,
    width: "100%",
    backgroundColor: "#ddd",
    borderRadius: 3,
    overflow: "hidden",
    marginTop: 2,
  },
  progressFill: {
    height: "100%",
    borderRadius: 3,
    backgroundColor: "#4CAF50",
  },
  progressFillDone: {
    backgroundColor: "#2e7d32",
  },
});

export default Quests;
