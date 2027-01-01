// the bundler picks redeem-page.android.tsx for Android and the empty redeem-page.tsx for everything else (ADR 0052).
// A platform file here under app/ would not do: Expo Router puts those into every build.
export { default } from '../src/components/redeem-page';
