# Store builds from GitHub Actions

`.github/workflows/eas-build.yml` queues production builds on Expo's servers. It is started by hand, runs from `main`
only, and never submits to a store. `testflight` builds keep ads off; only `production` contains live LevelPlay.

## One-time setup (Owner)

1. On expo.dev, create an access token and save it as the GitHub repository secret `EXPO_TOKEN`
   (Settings → Secrets and variables → Actions). Never paste it in a chat, an issue or a file.
2. iOS signing: the Expo project needs a distribution certificate and an App Store provisioning profile for
   `org.codegi.quizman`. EAS CLI cannot create the certificate in non-interactive mode. An earlier EAS store build for
   the same bundle id already left both there.
3. Android signing: EAS creates the keystore on the first build. `ANDROID_PACKAGE` must be final before that build is
   uploaded to Google Play, because the package name can never change afterwards.

Push notifications are left out of a build until their credentials exist, see
[PUSH_NOTIFICATIONS.md](PUSH_NOTIFICATIONS.md).

## Run

Actions → EAS store build → Run workflow. Start with `check_only`: it validates the EAS variables and uses no build.
The job ends once the builds are queued. Follow them, and download the results, on expo.dev.

## A build for a phone

Choose `android-phone-test` as the platform. It makes an APK that can be opened on an Android phone, talks to the live
server and has no ads. The run waits for the build and prints its link. It is signed with the same key as the store
build and is never uploaded to a store.

## Version numbers

`appVersionSource` is `remote`: EAS stores the last build number and increments it. A local number would be lost with
the runner, and every build would reuse the same one. `app.json` starts both platforms at 100, above any number used
by an earlier manual build, so the first remote build is 101.
