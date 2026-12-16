# Native CI Evidence

The native workflow uses GitHub-hosted Ubuntu for Android and `macos-26` for iOS. The iOS smoke build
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
