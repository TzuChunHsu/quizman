# ADR 0011 — Expo development client

Status: proposed · Date: 2026-12-10 · Task: T01-02

## Decision

Pin `expo-dev-client` to Expo SDK 58's compatible version `58.0.22`. It provides a native development launcher
for the existing app, including native modules such as store purchases, and loads JavaScript from Metro. Use a local
Android debug build and define an internal EAS development profile for an Owner-authorized iPhone build.

Expo Go has a fixed set of native modules and cannot validate the app with its own native dependencies. A plain
React Native debug build can load Metro but lacks the Expo development launcher used by the app's start command
and EAS development profile.

Expo maintains the MIT-licensed package in its SDK monorepo. Review SDK compatibility and the lockfile scan when
upgrading Expo, then regenerate and rebuild the native development clients. See the
[dependency review](../DEPENDENCY_REVIEW.md) for scan results.
