# Asset rights ledger

Every image, icon, sound, font and illustration that ships in the app, the invite site or the CMS needs a row here
before release (NEW-UI-01, E06, G05). "Owner to confirm" blocks store submission (T09-02, I10).

| ID    | Asset                                           | Files                                                | Source                                              | Licence / rights                  | Commercial use          | Status            |
| ----- | ----------------------------------------------- | ---------------------------------------------------- | --------------------------------------------------- | --------------------------------- | ----------------------- | ----------------- |
| BR-01 | QuizMan app icon (corgi with red buzzer)        | `apps/mobile/assets/brand/quizman-icon-source.jpg`   | Supplied by the Owner in chat on 2026-12-11         | Owner to confirm author and terms | Owner to confirm        | Owner to confirm  |
| BR-02 | Derived icon, adaptive, monochrome, splash, web | `apps/mobile/assets/brand/*.png`                     | Generated from BR-01 by `tools/brand/make-icons.py` | Same as BR-01                     | Same as BR-01           | Follows BR-01     |
| UI-01 | In-app icons and illustrations                  | none yet (screens use text labels and colour shapes) | To be drawn as original vectors under NEW-UI-01     | Project code                      | Yes                     | Not started       |
| SND   | Sound effects                                   | none bundled                                         | —                                                   | —                                 | —                       | Not started (E06) |
| FONT  | Fonts                                           | system fonts only (PingFang TC / Noto Sans CJK TC)   | Platform fonts, not bundled                         | Platform                          | Yes (not redistributed) | OK                |

## Regenerating the brand sizes

```sh
python3 tools/brand/make-icons.py apps/mobile/assets/brand/quizman-icon-source.jpg apps/mobile/assets/brand
```

The script needs Pillow (`python3 -m pip install pillow`). It only resizes, masks and thresholds the Owner's file.
