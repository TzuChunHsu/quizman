# Gameplay feedback validation

The mobile duel, solo runs, Category Survival and reward cards use the bundled QuizMan art and audio. The ten files in `apps/mobile/assets/feedback` are byte-for-byte Metro copies of the corresponding derivatives in `art/output`. The art manifest remains the source for their provenance. The audio allowlist and player settings still govern playback.

The game server supplies the rules pinned to the game, the selected options, the bonus and the points. The added room fields are optional and exposed at reveal, apart from the non-secret scoring thresholds used by the timer. Solo exposes star thresholds, checkpoint spacing and reward outcomes from its existing rules and writes. No database migration or new production binding is required. Older responses can omit the added fields.

The host's replay action creates and shares a fresh invite with the previous room settings through the normal room API. Invitees join the new room and the normal entry confirmation still applies. Ranked replay opens the existing queue for the same mode. The Category Survival personal record is local to the device, scoped to the player, category, round length and elimination rule.

## Local viewport evidence

The Expo web fixture used the shipping question, score, progress and result components in headless Chromium, at default text scale, with an 84 CSS-pixel header and 20-pixel bottom inset. The table records the bottom edge of the lowest option relative to the viewport. All scenarios fit above the inset, kept at least 48 CSS pixels per touch target and accepted selection of the third option. Each case ran with normal motion, the QuizMan setting enabled, and browser-level reduced motion enabled.

| Viewport  | Four-line duel | 16:9 image duel | Four lines and image in a duel | Four lines and image in solo |
| --------- | -------------: | --------------: | -----------------------------: | ---------------------------: |
| 320 × 568 |            466 |             520 |                            540 |                          537 |
| 390 × 844 |            602 |             654 |                            772 |                          725 |

The duel panel measured 80 CSS pixels. The portrait image-question area reached 164 CSS pixels and used containment. With both four lines and an image at 320 × 568 it measured 70 CSS pixels in a duel, with two columns for the four choices. The result score immediately displayed its final formatted value after a tap, and the goal marker rendered in all three motion modes. The reveal fixture displayed both players' option markers, the actual points, the speed label and the sticker tray. The live timer continued to decrement with normal and reduced motion. Longer answer labels, enlarged text and expanded explanations can use the screen's scroll layout.

## Regression and deployment coverage

- Mobile unit cases cover server-awarded speed bonuses, lead changes, reconnect streaks, climax segments, star targets and the media budget.
- Realtime replay covers the pinned thresholds, hidden pre-reveal answers, actual points and the prior streak once revealed.
- The database suite includes the schema 0026 compatibility test. The application uses existing mobile and Worker deployment entry points.
- Expo export checks asset resolution for iOS, Android and web. Physical-device layout, audio, haptics and frame pacing require native evidence.
