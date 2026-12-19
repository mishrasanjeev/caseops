import type { ReactNode } from "react";
import { Image, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { styles } from "./theme";

export function WelcomeFrame({
  testID,
  children,
}: {
  testID: string;
  children: ReactNode;
}) {
  return (
    <SafeAreaView testID={testID} style={styles.fill}>
      <ScrollView contentContainerStyle={[styles.content, frame.content]}>
        <View style={[styles.card, frame.card]}>
          <View style={[styles.divider, frame.masthead]}>
            <Image
              source={require("../../assets/app-icon.png")}
              style={frame.mark}
              resizeMethod="resize"
              fadeDuration={0}
              accessible={false}
              accessibilityElementsHidden
              importantForAccessibility="no"
            />
            <Text style={styles.heading}>CaseOps</Text>
          </View>
          {children}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const frame = StyleSheet.create({
  content: {
    flexGrow: 1,
    justifyContent: "center",
    maxWidth: 520,
    paddingHorizontal: 20,
    paddingVertical: 24,
  },
  card: {
    padding: 22,
    gap: 24,
  },
  masthead: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    paddingBottom: 16,
    gap: 12,
  },
  mark: { width: 44, height: 44, borderRadius: 11 },
});
