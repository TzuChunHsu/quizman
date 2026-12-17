import assert from 'node:assert/strict';
import { test } from 'node:test';
import { probeAndroidRepositories } from './probe-android-repositories.mjs';

test('logs every exact repository probe and continues after a failure', () => {
  const calls = [];
  const codes = ['200', '429', '000', '200'];
  const curl = (args) => {
    calls.push(args);
    return {
      status: args.at(-1).includes('annotations') ? 22 : args.at(-1).includes('bom') ? 28 : 0,
      stdout: codes[calls.length - 1],
    };
  };
  const lines = [];
  probeAndroidRepositories(curl, (line) => lines.push(line));
  assert.equal(calls.length, 4);
  assert.match(lines[0], /kotlin.jvm.gradle.plugin-2.2.0.pom.*http=200 curl=0/);
  assert.match(lines[1], /annotations-13.0.pom.*http=429 curl=22/);
  assert.match(lines[2], /kotlin-gradle-plugins-bom-2.2.0.pom.*http=000 curl=28/);
  assert.match(lines[3], /java-diff-utils-4.15.pom.*http=200 curl=0/);
  for (const args of calls) {
    assert.equal(args[0], '--disable');
    assert.deepEqual(args.slice(args.indexOf('--max-time'), args.indexOf('--max-time') + 2), ['--max-time', '10']);
    assert.ok(args.includes('/dev/null'));
    assert.equal(new URL(args.at(-1)).protocol, 'https:');
  }
});
