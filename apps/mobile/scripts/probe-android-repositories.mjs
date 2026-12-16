// Failure-only evidence from the runner. This probes transport, not Gradle dependency resolution.
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const central = 'https://repo.maven.apache.org/maven2';
const artifacts = [
  'https://plugins.gradle.org/m2/org.jetbrains.kotlin.jvm/org.jetbrains.kotlin.jvm.gradle.plugin/2.2.0/org.jetbrains.kotlin.jvm.gradle.plugin-2.2.0.pom',
  central + '/org/jetbrains/annotations/13.0/annotations-13.0.pom',
  central + '/org/jetbrains/kotlin/kotlin-gradle-plugins-bom/2.2.0/kotlin-gradle-plugins-bom-2.2.0.pom',
  central + '/io/github/java-diff-utils/java-diff-utils/4.15/java-diff-utils-4.15.pom',
];

export function probeAndroidRepositories(
  curl = (args) => spawnSync('curl', args, { encoding: 'utf8', timeout: 12_000 }),
  log = console.log,
) {
  for (const url of artifacts) {
    const result = curl([
      '--disable',
      '--proto',
      '=https',
      '--proto-redir',
      '=https',
      '--fail',
      '--silent',
      '--location',
      '--max-redirs',
      '5',
      '--connect-timeout',
      '4',
      '--max-time',
      '10',
      '--output',
      '/dev/null',
      '--write-out',
      '%{http_code}',
      url,
    ]);
    const status = result.stdout?.trim() ?? '';
    // Do not log headers, redirect targets, response bodies, proxy settings, or curl stderr.
    log(`${url} http=${/^\d{3}$/.test(status) ? status : 'unknown'} curl=${result.status ?? 'unavailable'}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) probeAndroidRepositories();
