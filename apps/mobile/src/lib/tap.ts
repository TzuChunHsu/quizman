import { cue, lightHaptic } from './feedback';

/** Every key in the game answers a press the same way: a soft click and a tick of haptics. */
export function tapFeedback() {
  cue('ui_tap');
  lightHaptic();
}
