import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const OPTIONAL_RESOLVER = 'plugins { id("org.gradle.toolchains.foojay-resolver-convention").version("1.0.0") }';

export function withoutFoojayResolver(source) {
  const lines = source.split(/\r?\n/);
  const references = lines.filter((line) => line.includes('org.gradle.toolchains.foojay-resolver-convention'));
  // Fail closed if React Native changes its generated build input. Leave the app's other plugins untouched.
  if (references.length !== 1 || references[0].trim() !== OPTIONAL_RESOLVER)
    throw new Error('unexpected React Native Gradle settings; review the JDK-only CI preparation');
  return lines.filter((line) => line !== references[0]).join(source.includes('\r\n') ? '\r\n' : '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path = new URL('../node_modules/@react-native/gradle-plugin/settings.gradle.kts', import.meta.url);
  writeFileSync(path, withoutFoojayResolver(readFileSync(path, 'utf8')));
}
