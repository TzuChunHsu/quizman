import { Redirect } from 'expo-router';

/**
 * Codes are typed in the Android app (redeem-page.android.tsx) or on the website, never in the iPhone app (Owner decision
 * 2027-01-01, ADR 0052). Expo Router needs a page for the other platforms; it holds nothing and leads home.
 */
export default function NoRedeemPage() {
  return <Redirect href="/" />;
}
