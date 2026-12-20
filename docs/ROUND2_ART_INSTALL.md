# QuizMan round-two production artwork

Approved material comes from production/thumbnail subfolders in owner handoff folders 33 through 36. Bundled: 22 production WebPs (18 interface images and 4 topic covers) and 4 topic thumbnails. The 22 editable masters and the retired arena-v1 folder stay outside the app and repository. No remote CMS, pricing, releases, or runtime flags are changed.

| Area                   | Consumption                                                         |
| ---------------------- | ------------------------------------------------------------------- |
| Arena and ranked queue | Five illustrated cards, active/placement season art, waiting mascot |
| Fitting studio         | Identity/profiles, sticker desk, battle/VS rival                    |
| Studio chrome          | Sign-in, player scoreboard, daily plays, club pass, settings mixer  |
| Topic challenge        | Four offline covers/thumbs and two answer-mode illustrations        |

Use text-free images as decoration, never as the only label. These are already sRGB, and bytes are taken unchanged from Drive; the bundled manifest records exact SHA-256 and byte size. Asset caps are measured in KiB, as in the owner's reported sizes. Only the waiting mascot and fitting-room rival use alpha. Bundled topic covers replace known version-one asset keys, not custom CMS images; use matching local thumbnails on low-data paths. Runtime remote art keeps its existing signing policy.

Before release: smoke-test the layouts at 320/390/430 dp and confirm full cover/thumbnail presentation, safe zones, and dark mode on a phone. A successful Expo export does not replace those checks.
