# Audio asset catalog

Every sound that ships in the QuizMan mobile app: what it is, which requirement it covers, where the file lives, how
it was made and what it weighs. Spec sections refer to the Owner's "QuizMan Final Production & Game Polish" brief of
2026-12-12 (section 5 Game Feedback System, section 7 original sound effects and music, section 23.8 Category Survival
effects). Source of truth for IDs, durations, sizes and hashes: `apps/mobile/assets/audio/manifest.json`.

## Summary

| Item                 | Value                                                                                                                                     |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Cues                 | 52: 46 short effects (25 required by section 7, 9 extra stage cues, 12 Category Survival) and 6 music loops                               |
| Location             | `apps/mobile/assets/audio/*.m4a`, manifest `apps/mobile/assets/audio/manifest.json`                                                       |
| Generator            | Effects: `tools/audio/synth.py` (numpy synthesis + ffmpeg AAC encoding), fixed seed 20261212. Music: cut by `tools/audio/import_music.py` |
| Effects format       | Mono AAC-LC in MP4 (`.m4a`), 24 kHz, 48 kbit/s target, peak normalised per cue to 0.6–0.89 (about -4.4 to -1 dBFS)                        |
| Music format         | Stereo AAC-LC in MP4 (`.m4a`), 44.1 kHz, 96 kbit/s target, -16 to -18 LUFS integrated before app gain                                     |
| Master               | 44.1 kHz 16-bit PCM WAV, rendered on demand to `tools/audio/out/` (not committed)                                                         |
| Total size           | Effects 259,823 bytes; music 3,740,853 bytes; all 4,000,676 bytes                                                                         |
| Rights               | Effects: original work made in this repository. Music: Kevin MacLeod (incompetech.com), CC BY 4.0, credited in the app                    |
| Requirement coverage | Section 7: 25 of 25 effects and 3 of 3 required music loops. Section 23.8: 12 of 12 effects                                               |

## How the sounds are made

`tools/audio/synth.py` builds every cue from first principles: sine and triangle oscillators, two-operator FM bells,
Karplus-Strong plucked strings, filtered white noise for percussion, ADSR and percussive envelopes, and a small
comb-filter reverb. No audio file is read as input. Randomness (noise, humanisation) comes from a seeded numpy
generator, so a run always produces the same waveforms.

The music is not synthesised. `tools/audio/import_music.py` takes the original MP3s, looks for a loop that is a whole
number of four-bar phrases, crossfades 45 ms across the join, matches the loudness and trims the loop to a whole number
of 1,024-sample AAC blocks so that no padding is heard at the wrap.

The three button cues (`ui_tap`, `lock`, `equip`) share one soft kalimba voice, chosen by the Owner on 2026-12-25 to
replace a shrill tap. They peak lower than the other effects (about 0.33 to 0.52) because they are heard most often.

### Regenerate or verify

```sh
python3 tools/audio/synth.py           # render masters to tools/audio/out and re-encode the app files
node apps/mobile/scripts/bundled-manifest.mjs # refresh the full app asset inventory after encoding
python3 tools/audio/synth.py --check   # re-render the effects and compare PCM hashes with the manifest
python3 tools/audio/import_music.py <folder with the six original MP3s>   # re-cut the music
```

Needs Python 3 with NumPy, and FFmpeg for encoding. The mobile asset test checks every packaged file's size and
SHA-256 prefix against the manifest. Encoded bytes can differ between FFmpeg versions; the PCM hash is the
reproducibility check.

## Catalog

Product labels are player-facing and stay in Traditional Chinese.

### Section 7 required effects (25)

| ID                 | Product label (zh-TW) | Spec item               | File                   | Duration (ms) | Size (bytes) | File SHA-256 (prefix) |
| ------------------ | --------------------- | ----------------------- | ---------------------- | ------------- | ------------ | --------------------- |
| `ui_tap`           | 按鈕                  | §7 Button               | `ui_tap.m4a`           | 160           | 2,251        | `39b9746eafcb5c31`    |
| `buzz_in`          | 搶答                  | §7 Buzz-in              | `buzz_in.m4a`          | 420           | 3,676        | `e74efa46576d1918`    |
| `lock`             | 鎖定                  | §7 Lock                 | `lock.m4a`             | 360           | 3,466        | `0bd545667010d132`    |
| `correct`          | 答對                  | §7 Correct              | `correct.m4a`          | 550           | 4,491        | `8344ec1022da6055`    |
| `wrong`            | 答錯                  | §7 Wrong                | `wrong.m4a`            | 450           | 3,959        | `618336e7a89a0653`    |
| `fast_correct`     | 快速答對              | §7 Fast correct         | `fast_correct.m4a`     | 550           | 4,574        | `05e5f6f00da72b3a`    |
| `combo_start`      | Combo 起始            | §7 Combo start          | `combo_start.m4a`      | 400           | 3,710        | `0a35904063ae8ff9`    |
| `combo_up`         | Combo 升級            | §7 Combo upgrade        | `combo_up.m4a`         | 450           | 4,010        | `cb50c0d6ee0014be`    |
| `fever_start`      | Fever 啟動            | §7 Fever start          | `fever_start.m4a`      | 900           | 6,893        | `905f647ce36c218a`    |
| `fever_end`        | Fever 結束            | §7 Fever end            | `fever_end.m4a`        | 600           | 4,880        | `e64e1e32c984aecd`    |
| `game_start`       | 開局                  | §7 Game start           | `game_start.m4a`       | 1000          | 7,222        | `bd3494894aa05059`    |
| `countdown_tick`   | 倒數                  | §7 Countdown            | `countdown_tick.m4a`   | 80            | 1,767        | `ac80cc0ad833bf43`    |
| `final_question`   | 最後一題              | §7 Final question       | `final_question.m4a`   | 900           | 6,658        | `b7000f5bfc3480f8`    |
| `victory`          | 勝利                  | §7 Victory              | `victory.m4a`          | 1600          | 11,037       | `a22b683b8e7549ba`    |
| `defeat`           | 落敗                  | §7 Defeat               | `defeat.m4a`           | 1100          | 7,987        | `80d21461415b9589`    |
| `draw`             | 平局                  | §7 Draw                 | `draw.m4a`             | 800           | 6,038        | `51218e96c5b2f7aa`    |
| `level_up`         | 升級                  | §7 Level up             | `level_up.m4a`         | 1100          | 7,910        | `9b88fcca51ac904a`    |
| `achievement`      | 解鎖成就              | §7 Achievement unlocked | `achievement.m4a`      | 1200          | 8,525        | `f8052594a37e0d83`    |
| `personal_best`    | 突破紀錄              | §7 Personal record      | `personal_best.m4a`    | 1000          | 7,528        | `99bcc5937918da9c`    |
| `coin_claim`       | 柯基幣領取            | §7 Corgi coin claim     | `coin_claim.m4a`       | 450           | 4,001        | `6a360ce0ef038b55`    |
| `gem_claim`        | 汪鑽領取              | §7 Gem claim            | `gem_claim.m4a`        | 700           | 5,561        | `43382a1a47b39365`    |
| `gift_open`        | 禮盒開啟              | §7 Gift box open        | `gift_open.m4a`        | 1000          | 7,491        | `70fbb8572f87c983`    |
| `purchase_success` | 購買成功              | §7 Purchase success     | `purchase_success.m4a` | 800           | 6,129        | `b800d754b7e1ff75`    |
| `rank_up`          | 排位晉升              | §7 Rank promotion       | `rank_up.m4a`          | 1500          | 10,356       | `320c87606ad3bfea`    |
| `match_found`      | 配對成功              | §7 Match found          | `match_found.m4a`      | 800           | 6,073        | `ad3525029dec153e`    |

### Extra stage effects (9)

| ID                   | Product label (zh-TW) | Spec item                                       | File                     | Duration (ms) | Size (bytes) | File SHA-256 (prefix) |
| -------------------- | --------------------- | ----------------------------------------------- | ------------------------ | ------------- | ------------ | --------------------- |
| `question_enter`     | 題卡進場              | Extra (§5 Question Enter)                       | `question_enter.m4a`     | 280           | 2,974        | `80a66bc652359249`    |
| `reveal`             | 公布答案              | Extra (§5 Answer Reveal)                        | `reveal.m4a`             | 400           | 3,746        | `18e8219891c06aad`    |
| `timeout`            | 時間到                | Extra (§5 Timeout)                              | `timeout.m4a`            | 500           | 3,925        | `41ec3aac9b1b224b`    |
| `equip`              | 裝備造型              | Extra (§5 Equip Cosmetic)                       | `equip.m4a`              | 440           | 3,935        | `99e951cea2b058be`    |
| `spark_gain`         | 獲得靈感              | Extra (§6 inspiration gained)                   | `spark_gain.m4a`         | 600           | 4,898        | `6065808c9c84537a`    |
| `opponent_overtaken` | 超越對手              | Extra (§5 Opponent Overtaken)                   | `opponent_overtaken.m4a` | 500           | 4,243        | `602525464b3e34f2`    |
| `heartbeat`          | 決勝心跳              | Extra (last three seconds of the last question) | `heartbeat.m4a`          | 420           | 3,685        | `e4eaf9bbe572c720`    |
| `comeback`           | 逆轉勝                | Extra (a win from behind)                       | `comeback.m4a`           | 1700          | 11,614       | `d3d1dede67df85ec`    |
| `streak_breaker`     | 連勝終結              | Extra (§5 Streak Breaker)                       | `streak_breaker.m4a`     | 700           | 5,579        | `01ef117249af07e7`    |

### Category Survival effects, section 23.8 (12)

| ID                   | Product label (zh-TW) | Spec item                | File                     | Duration (ms) | Size (bytes) | File SHA-256 (prefix) |
| -------------------- | --------------------- | ------------------------ | ------------------------ | ------------- | ------------ | --------------------- |
| `cs_category_reveal` | 逛三園：類別揭曉      | §23.8 Category Reveal    | `cs_category_reveal.m4a` | 1000          | 7,502        | `e35db0006187f810`    |
| `cs_your_turn`       | 逛三園：輪到你        | §23.8 Your Turn          | `cs_your_turn.m4a`       | 500           | 4,305        | `bfad0e727fe1d3ed`    |
| `cs_spotlight`       | 逛三園：聚光燈轉移    | §23.8 Spotlight Transfer | `cs_spotlight.m4a`       | 350           | 3,538        | `6491b7875f82a791`    |
| `cs_valid`           | 逛三園：有效答案      | §23.8 Valid Answer       | `cs_valid.m4a`           | 350           | 3,498        | `531655a9425081b2`    |
| `cs_duplicate`       | 逛三園：重複答案      | §23.8 Duplicate Answer   | `cs_duplicate.m4a`       | 350           | 3,141        | `9f810f5ad9c59e05`    |
| `cs_invalid`         | 逛三園：無效答案      | §23.8 Invalid Answer     | `cs_invalid.m4a`         | 250           | 2,682        | `b752271526c26cf4`    |
| `cs_last_three`      | 逛三園：最後三秒      | §23.8 Last Three Seconds | `cs_last_three.m4a`      | 250           | 2,016        | `ba56f90318d192ff`    |
| `cs_eliminated`      | 逛三園：淘汰          | §23.8 Player Eliminated  | `cs_eliminated.m4a`      | 900           | 6,585        | `b0b693d0b1e8b66d`    |
| `cs_final_duel`      | 逛三園：最終對決      | §23.8 Final Duel         | `cs_final_duel.m4a`      | 1400          | 9,803        | `8edf7fb30f5c2bf6`    |
| `cs_survivor`        | 逛三園：生存冠軍      | §23.8 Survivor Victory   | `cs_survivor.m4a`        | 1600          | 11,038       | `18cb4b20ef0f33a3`    |
| `cs_first_out`       | 逛三園：第一位淘汰    | §23.8 First Out          | `cs_first_out.m4a`       | 1000          | 7,472        | `d3c2d0b8f02c1f35`    |
| `cs_record`          | 逛三園：類別紀錄      | §23.8 Category Record    | `cs_record.m4a`          | 1000          | 7,451        | `6c05c8b5e4b2d61a`    |

### Music loops (6)

The Owner chose these tracks on 2026-12-23 to replace the synthesised loops: real instruments, no synthesiser feel. All
are by Kevin MacLeod (incompetech.com) under Creative Commons Attribution 4.0. The licence requires the credit shown in
設定 → 音訊 → 音樂授權; do not remove that screen while these tracks ship. The original MP3s are not committed.

The music player selects one scene, not simultaneous stems. Existing CMS allowlists still govern the three gameplay
loops under `bgm_stage`, so no config publish is required to recognize the new arrangements. Mode changes do not
reset the saved music/effects mixer levels; iOS silent mode, backgrounding and low-power suppression still apply.

| ID            | Product label (zh-TW) | Scene                     | Track            | ISRC         | Duration (ms) | Size (bytes) | File SHA-256 (prefix) |
| ------------- | --------------------- | ------------------------- | ---------------- | ------------ | ------------- | ------------ | --------------------- |
| `bgm_lobby`   | 大廳配樂（循環）      | Lobby                     | Feelin Good      | USUAN1100475 | 73,282        | 900,810      | `f0cb4d98111aae2e`    |
| `bgm_stage`   | 對戰配樂（循環）      | Every 1v1 and room battle | Hustle           | USUAN1100793 | 48,019        | 592,024      | `7f5a4f19edd45954`    |
| `bgm_final`   | 加倍題配樂（循環）    | Multiplied questions      | Professor Umlaut | USUAN1600020 | 60,000        | 743,346      | `4e2ddc8588d942cc`    |
| `bgm_solo`    | 單人挑戰配樂（循環）  | Solo runs                 | Kool Kats        | USUAN1100601 | 50,968        | 623,889      | `dc6f7ac629dd355f`    |
| `bgm_friends` | 好友對戰配樂（循環）  | Friend rooms, 逛三園      | Music to Delight | USUAN1200023 | 36,920        | 457,899      | `774d919f3b465f66`    |
| `bgm_results` | 結算配樂（循環）      | Results                   | Happy Alley      | USUAN1100482 | 34,435        | 422,885      | `9ef8995d120db90c`    |

## Feedback event mapping (section 5)

Suggested sound for each Game Feedback System event. Events marked "reuse" have no dedicated file; the suggested cue
is the closest existing one. Section 7 does not require dedicated sounds for these, so none were added.

| Feedback event          | Cue                                                            | Notes                                                                         |
| ----------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Game Start              | `game_start`                                                   |                                                                               |
| Countdown Start         | `countdown_tick`                                               | Also the per-second tick; Category Survival final seconds use `cs_last_three` |
| Question Enter          | `question_enter`                                               |                                                                               |
| Answer Select           | `ui_tap`                                                       |                                                                               |
| Answer Lock             | `lock`; `buzz_in` for the ranked buzzer                        |                                                                               |
| Answer Reveal           | `reveal`                                                       |                                                                               |
| Correct Answer          | `correct`                                                      |                                                                               |
| Wrong Answer            | `wrong`                                                        |                                                                               |
| Fast Correct            | `fast_correct`                                                 | Play instead of `correct`, not on top of it                                   |
| Timeout                 | `timeout`                                                      |                                                                               |
| Pass                    | reuse `ui_tap`                                                 | No dedicated file                                                             |
| Combo                   | `combo_start`, then `combo_up`                                 |                                                                               |
| Fever Start / End       | `fever_start` / `fever_end`                                    |                                                                               |
| Level Clear             | reuse `personal_best` or `level_up`                            | No dedicated file                                                             |
| Checkpoint              | reuse `combo_up`                                               | No dedicated file                                                             |
| Personal Best           | `personal_best`                                                |                                                                               |
| Streak Breaker          | `streak_breaker`                                               |                                                                               |
| Opponent Overtaken      | `opponent_overtaken`                                           |                                                                               |
| Final Question          | `final_question`                                               |                                                                               |
| Match Found             | `match_found`                                                  |                                                                               |
| VS Intro                | reuse `game_start`                                             | No dedicated file                                                             |
| Victory / Defeat / Draw | `victory` / `defeat` / `draw`                                  |                                                                               |
| Rank Progress           | `rank_up`                                                      |                                                                               |
| Level Up                | `level_up`                                                     |                                                                               |
| Achievement Unlock      | `achievement`                                                  |                                                                               |
| Reward Claim            | `coin_claim` (柯基幣), `gem_claim` (汪鑽), `spark_gain` (靈感) |                                                                               |
| Milestone Gift          | `gift_open`                                                    |                                                                               |
| Weekly Supply           | reuse `gift_open`                                              | No dedicated file                                                             |
| Daily Progress          | reuse `coin_claim`                                             | No dedicated file                                                             |
| Purchase Success        | `purchase_success`                                             |                                                                               |
| Equip Cosmetic          | `equip`                                                        |                                                                               |

## Integration notes

The app preloads the most frequent feedback cues, loads other effects on demand and releases music on background
or track changes. Background music remains opt-in and retains the existing 0.28 gain multiplier relative to
sound effects, leaving headroom for cues. The manifest lists the available library, including unused Category
Survival cues. Device playback remains unverified.

- Directus `presentation.soundAssetIds` accepts up to 20 enabled IDs (file stems). Empty mutes all audio. Missing or the exact original solfege default selects the built-in set. Haptics are independent. Background music is opt-in.
- Effects must never delay answer submission or the server deadline; playback errors stay silent, as `cue()` already
  does.
- Loops rely on the player's loop flag. The seam is musically smooth, but a player can still add a few
  milliseconds of silence when it restarts the file, which is more likely on iOS. Check on device during the native QA
  pass.

## Rights

The 44 effects and three Studio Stage scores were composed and synthesized in this repository with
`tools/audio/synth.py`. No samples, vocals, recordings, stock loops, sound packs, or other games' audio were used.
No third-party music license, royalty payment, or attribution is required to distribute these tracks with QuizMan
commercially. This provenance does not assert copyright exclusivity. See `docs/ASSET_RIGHTS.md` for the inventory.
