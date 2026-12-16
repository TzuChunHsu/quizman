import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withoutFoojayResolver } from './use-runner-jdk.mjs';

const block = 'plugins { id("org.gradle.toolchains.foojay-resolver-convention").version("1.0.0") }';

test('removes only the optional standalone toolchain-download plugin on a clean npm installation', () => {
  const before = 'pluginManagement { repositories { mavenCentral() } }\n';
  const after = '\ninclude(":react-native-gradle-plugin")\n';
  assert.equal(withoutFoojayResolver(before + block + after), before + after.slice(1));
});

test('fails closed if upstream changes the version, adds another plugin to the line, or duplicates it', () => {
  for (const invalid of [
    block.replace('1.0.0', '1.0.1'),
    block.replace(' }', '; id("a.required.plugin") }'),
    block + '\n' + block,
    'include(":react-native-gradle-plugin")',
  ])
    assert.throws(() => withoutFoojayResolver(invalid), /unexpected React Native/);
});
