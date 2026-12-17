import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

/** Count printed task headers, not compiler invocations, App slices, or unique source files. */
export async function countArchitectureTasks(input) {
  const counts = { CompileC: { arm64: 0, x86_64: 0 }, SwiftCompile: { arm64: 0, x86_64: 0 } };
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    const task = /^\s*(CompileC|SwiftCompile)\s+.*?\bnormal\s+(arm64|x86_64)(?:\s|$)/.exec(line);
    if (task) counts[task[1]][task[2]]++;
  }
  return counts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const counts = await countArchitectureTasks(createReadStream(process.argv[2]));
  console.log('| Xcode task headers | arm64 | x86_64 |');
  console.log('| --- | ---: | ---: |');
  for (const [task, arch] of Object.entries(counts)) console.log(`| ${task} | ${arch.arm64} | ${arch.x86_64} |`);
}
