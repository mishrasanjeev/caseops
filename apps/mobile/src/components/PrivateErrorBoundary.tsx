import React from "react";
import { ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { NativeButton } from "./NativeControls";
import { colors, styles } from "./theme";

type Props = {
  resetKey: string;
  resetLabel?: string;
  onReset: () => void;
  onSignOut: () => void;
  children: React.ReactNode;
};

type State = {
  hasError: boolean;
};

// Fail-closed error boundary: never reflects exception messages or private
// record fields into the fallback UI, and offers explicit recovery controls.
export class PrivateErrorBoundary extends React.Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: unknown) {
    console.warn(
      JSON.stringify({
        event: "private_screen_render_error",
        error: error instanceof Error ? error.name : typeof error,
      }),
    );
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    const resetLabel = this.props.resetLabel ?? "Return to Today";
    return (
      <SafeAreaView
        testID="private-screen-error-boundary"
        style={{ flex: 1, backgroundColor: colors.paper }}
      >
        <ScrollView
          contentContainerStyle={[
            styles.content,
            { flexGrow: 1, justifyContent: "center" },
          ]}
        >
          <View style={{ gap: 14 }}>
            <Text accessibilityRole="alert" style={styles.heading}>
              This view could not be displayed
            </Text>
            <Text style={styles.body}>
              An unexpected display error occurred. {resetLabel} or sign out to
              continue safely.
            </Text>
            <NativeButton
              testID="error-boundary-reset"
              label={resetLabel}
              onPress={() => {
                this.setState({ hasError: false });
                this.props.onReset();
              }}
            />
            <NativeButton
              testID="error-boundary-sign-out"
              label="Sign out"
              secondary
              onPress={() => {
                this.props.onSignOut();
              }}
            />
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }
}
