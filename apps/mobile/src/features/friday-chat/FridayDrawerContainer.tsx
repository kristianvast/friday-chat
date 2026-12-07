import { useGT } from "gt-react-native";
import { createContext, use, useEffect, useMemo, type ReactNode } from "react";
import { Keyboard, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { KeyboardController } from "react-native-keyboard-controller";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from "react-native-reanimated";

import { FridayLivingBackdrop } from "./FridayLivingBackdrop";
import { FRIDAY_ISLAND_COLORS } from "./fridayIslandTheme";

const DrawerGestureExclusionContext = createContext<SharedValue<number> | null>(null);

export function DrawerHorizontalScrollGuard(props: { readonly children: ReactNode }) {
  const blocked = use(DrawerGestureExclusionContext);
  return (
    <View
      onTouchStart={() => {
        if (blocked) blocked.set(1);
      }}
      onTouchEnd={() => {
        if (blocked) blocked.set(0);
      }}
      onTouchCancel={() => {
        if (blocked) blocked.set(0);
      }}
    >
      {props.children}
    </View>
  );
}

const DRAWER_SPRING = {
  damping: 26,
  stiffness: 290,
  mass: 0.9,
  overshootClamping: true,
} as const;

export function FridayDrawerContainer(props: {
  readonly open: boolean;
  readonly onOpenChange: (next: boolean) => void;
  readonly gestureEnabled: boolean;
  readonly drawer: ReactNode;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const { width: screenWidth } = useWindowDimensions();
  const drawerWidth = Math.min(Math.round(screenWidth * 0.84), 330);
  const progress = useSharedValue(props.open ? 1 : 0);
  const startProgress = useSharedValue(0);
  const dragging = useSharedValue(0);
  const horizontalScrollBlocked = useSharedValue(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs imperative Reanimated spring progress and keyboard dismissal to the drawer open prop
  useEffect(() => {
    if (props.open) {
      Keyboard.dismiss();
      void KeyboardController.dismiss({ animated: true });
    }
    progress.set(withSpring(props.open ? 1 : 0, DRAWER_SPRING));
  }, [props.open, progress]);

  const { open, gestureEnabled, onOpenChange } = props;
  const panGesture = useMemo(() => {
    const commitOpen = (next: boolean) => {
      if (next) {
        Keyboard.dismiss();
        void KeyboardController.dismiss({ animated: true });
      }
      onOpenChange(next);
    };
    // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pan is a gesture factory, not a React component.
    return Gesture.Pan()
      .enabled(gestureEnabled)
      .activeOffsetX([-18, 18])
      .failOffsetY([-14, 14])
      .onStart((event) => {
        "worklet";
        if (!open && horizontalScrollBlocked.get() > 0) {
          dragging.set(0);
          return;
        }
        const wantsOpen = !open && event.translationX >= 0;
        const wantsClose = open && event.translationX <= 0;
        if (!wantsOpen && !wantsClose) {
          dragging.set(0);
          return;
        }
        dragging.set(1);
        startProgress.set(progress.get());
      })
      .onUpdate((event) => {
        "worklet";
        if (dragging.get() === 0) return;
        const next = startProgress.get() + event.translationX / drawerWidth;
        progress.set(Math.max(0, Math.min(1, next)));
      })
      .onEnd((event) => {
        "worklet";
        if (dragging.get() === 0) return;
        dragging.set(0);
        const projected = progress.get() + (event.velocityX * 0.14) / Math.max(drawerWidth, 1);
        const nextOpen = projected > 0.45;
        progress.set(withSpring(nextOpen ? 1 : 0, DRAWER_SPRING));
        runOnJS(commitOpen)(nextOpen);
      })
      .onFinalize(() => {
        "worklet";
        dragging.set(0);
        horizontalScrollBlocked.set(0);
      });
  }, [
    open,
    gestureEnabled,
    onOpenChange,
    drawerWidth,
    dragging,
    horizontalScrollBlocked,
    progress,
    startProgress,
  ]);

  const mainStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: progress.get() * drawerWidth }],
  }));

  const drawerStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: (progress.get() - 1) * drawerWidth }],
  }));

  const scrimStyle = useAnimatedStyle(() => ({
    opacity: progress.get() * 0.5,
  }));

  return (
    <DrawerGestureExclusionContext value={horizontalScrollBlocked}>
      <GestureDetector gesture={panGesture}>
        <View
          className="flex-1"
          style={{ backgroundColor: FRIDAY_ISLAND_COLORS.background, overflow: "hidden" }}
        >
          <Animated.View style={[StyleSheet.absoluteFill, mainStyle]}>
            {props.children}
            <Animated.View
              pointerEvents={props.open ? "auto" : "none"}
              style={[StyleSheet.absoluteFill, { backgroundColor: "#000000" }, scrimStyle]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Close drawer")}
                style={StyleSheet.absoluteFill}
                onPress={() => props.onOpenChange(false)}
              />
            </Animated.View>
          </Animated.View>

          <Animated.View
            pointerEvents={props.open ? "auto" : "none"}
            style={[
              {
                position: "absolute",
                top: 0,
                bottom: 0,
                left: 0,
                width: drawerWidth,
                borderRightWidth: StyleSheet.hairlineWidth,
                borderRightColor: FRIDAY_ISLAND_COLORS.hairline,
                shadowColor: "#000000",
                shadowOpacity: props.open ? 0.36 : 0,
                shadowRadius: 20,
                shadowOffset: { width: 4, height: 0 },
              },
              drawerStyle,
            ]}
          >
            <View className="flex-1" style={{ overflow: "hidden" }}>
              <FridayLivingBackdrop subtle width={drawerWidth} />
              <View className="flex-1">{props.drawer}</View>
            </View>
          </Animated.View>
        </View>
      </GestureDetector>
    </DrawerGestureExclusionContext>
  );
}
