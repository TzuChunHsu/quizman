# Competition mobile polish

Scope: screenshot follow-up for the mobile client. Use the stage presentation and existing round-two assets. Ranking, matchmaking authority, settlement, store eligibility, prices, and player entitlements remain server-owned and unchanged.

| Area                     | Acceptance                                                                                                                                                                                                                                                 |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shop and pass            | Show separate coin and gem balances and filters, stable catalog order, readable price and ownership states, usable frame previews, and a pass title that does not compete with its duration.                                                               |
| Records and settings     | Align all score figures and table columns; use a toothed gear and a four-section settings console without dropping audio, appearance, account, or privacy controls.                                                                                        |
| Competitive rooms        | Explicitly choosing a mode on Home starts at most one queue request after mode availability is verified. Battle retains its manual choice, seasonal ranked boards retain both modes, and the classic board is no longer exposed in the app.                |
| Topic reveal             | Keep the meter and next action fixed; show a single verdict, real answer, and explanation. Only unusually long copy scrolls inside the explanation area. Settled final answers remain reviewable. The temporary score overlay never takes up layout space. |
| Results and achievements | Give replay priority, separate share/navigation actions, and allow unlocked vs. locked filtering in each category. Long lists render a bounded first page or window.                                                                                       |
| Music                    | Use distinct competition, practice, and friends tracks and retain the configured music channel, volume, and low-power behavior.                                                                                                                            |

## Optional animation art

The progress runner uses the existing running pose with lightweight native translation and gait motion. For real leg articulation supply **8 distinct side-on, right-facing frames**. Deliver an **sRGB transparent WebP sprite sheet, 384×192 px, 4 columns × 2 rows in reading order**, with **96×96 px cells** and a **45 KiB target maximum**. Use a 16-frame-per-second seamless sequence, feet on y=82, consistent center and scale, no text, and transparent gutters. Include a matching **96×96 still, at most 8 KiB**, for reduced-motion and low-power modes. The sprite must be decodable once and use frame offsets without rebuilding views per frame.
