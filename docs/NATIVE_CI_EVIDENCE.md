# Native CI Evidence

The native workflow uses GitHub-hosted Ubuntu for Android and `macos-26` for iOS, with a `macos-15` fallback. The iOS smoke build
continues to use the existing generic Simulator destination and validates a produced app without signing.
It does not replace platform release validation or physical-device testing.

- [Successful iOS #20](https://github.com/TzuChunHsu/quizman/actions/runs/49841320244/job/153575429424)
  validated `8dddbab`. GitHub job metadata shows 10m03s queued and 37m35s on a runner, with 34m12s in Xcode
  and 2m31s in CocoaPods. The detailed signed-in compiler log could not be retrieved through the available
  connection, so neither dual-architecture compilation nor a savings estimate is confirmed.
- [Cancelled iOS #21](https://github.com/TzuChunHsu/quizman/actions/runs/49853198744/job/153617889052)
  targeted `6ced0e1`. GitHub reported that no hosted runner acquired the job, with a macOS arm64 capacity
  annotation. It never started Xcode. This is not evidence of a compilation failure.
- Allow up to 50 minutes for an assigned runner, rather than a 40-minute limit that the successful #20 nearly
  reached. This does not change the runner's queue or correct a capacity incident.
- The next successful iOS run prints Xcode timing and a count of architecture-specific C-family and Swift
  compile task headers. Its app executable slice summary is separate evidence, not a count of all dependency
  slices. No simulator architecture or cache is changed without that evidence.
- The workflow runs for mobile and native workflow changes and uses one concurrency group per ref. Do not
  send serial tiny updates to the same draft while a representative native build is running. Final acceptance
  requires the checks on the final exact SHA, including both native build jobs.

## Runner shortage fallback (2026-12-17)

PR #56 lost its iOS build four times on 2026-12-17. Two of those were our own doing: a re-run of a superseded commit
shared the per-ref concurrency group and cancelled the newer run. The other two were GitHub capacity: "The job was not
acquired by Runner of type hosted even after multiple attempts" on `macos-26` (arm64), with no build step started.

The build steps now live in the composite action `.github/actions/ios-simulator-build`, and the workflow runs them in
up to two places:

- `ios` on `macos-26`, as before.
- `ios-fallback` on `macos-15` (Apple silicon), only when `ios` ends cancelled without a result. It selects the newest
  stable Xcode 26 on that image (the last green primary build used Xcode 26.6) and fails with an error if the image has
  none. A compile failure on the primary is never retried. When no runner picks the primary up, GitHub reports its result to dependent jobs as `abandoned` rather than `cancelled`, so the fallback now starts on either result (the earlier `cancelled`-only guard skipped it on every runner shortage, seen on PR #73 on 2026-12-18). Its first step fails a run whose pull request head has moved on, so a superseded commit neither builds nor passes.
- `ios-build` reports one result. It passes only when one of the two jobs compiled the app, and fails otherwise, so a
  runner shortage is recorded as "not run", never as a pass.

Final acceptance still reads the `ios-build` result on the exact final SHA, plus the runner image and toolchain each
job writes to its summary. Do not re-run a superseded commit's native workflow on an open pull request: it cancels the
current one.
