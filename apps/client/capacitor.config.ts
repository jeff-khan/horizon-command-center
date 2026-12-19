import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "io.github.jeffkhan.horizon",
  appName: "Horizon",
  webDir: "dist",
  android: {
    // Keep the WebView running timers while the app is in the background.
    allowMixedContent: false,
  },
  plugins: {
    LocalNotifications: {
      smallIcon: "ic_stat_horizon",
      iconColor: "#B5432A",
    },
  },
};

export default config;
