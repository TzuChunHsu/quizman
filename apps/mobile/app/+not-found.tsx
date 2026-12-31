import { Redirect } from 'expo-router';

/** A link to a page that does not exist (an old or mistyped one) opens the home page. */
export default function NotFound() {
  return <Redirect href="/" />;
}
