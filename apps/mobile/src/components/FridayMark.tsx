import { Image } from "expo-image";

import { FRIDAY_BRAND_MARK_SOURCE } from "./brandAssets";

export function FridayMark({ size }: { readonly size: number }) {
  return (
    <Image
      source={FRIDAY_BRAND_MARK_SOURCE}
      accessibilityIgnoresInvertColors
      style={{ width: size, height: size, borderRadius: size / 4 }}
    />
  );
}
