# 0024 · Native rewards, appearance and score sharing

Proposed for LIVEOPS-06, 09 and 11. Owner sign-off pending.

Use the Google Mobile Ads bridge for opt-in rewarded inventory and UMP only. The server verifies signed callbacks, unit binding and ownership. No real unit or provider is enabled by default. A client-only completion would make awards forgeable. A custom bridge would require separate Android and iOS maintenance. No banners, interstitials or app-open placements.

Use Expo System UI for Android appearance support. Capture a dedicated, local results view with react-native-view-shot and hand the PNG to expo-sharing. The fallback is plain text. This avoids photo-library permissions, renderer services and uploading player data.

Pin versions and licences in [dependency review](../DEPENDENCY_REVIEW.md). On Expo or native SDK changes, review transitive Android/iOS SDKs, consent and privacy disclosures, rebuild both native clients, then exercise test devices and the signed callback before enabling ads. The web preview excludes the native ad bridge.
