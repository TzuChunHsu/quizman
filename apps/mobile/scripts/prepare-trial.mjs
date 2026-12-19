// Only the explicit internal TestFlight build gets answer keys. Production always resets the data.
import { readFileSync, writeFileSync } from 'node:fs';
const enabled = process.env.EAS_BUILD_PROFILE === 'testflight' && process.env.EAS_BUILD_PLATFORM === 'ios';
const read = (name) => JSON.parse(readFileSync(new URL('./trial/' + name + '.json', import.meta.url), 'utf8'));
const data = enabled
  ? { questions: read('questions'), categories: read('categories') }
  : { questions: [], categories: [] };
writeFileSync(new URL('../src/lib/trial-data.json', import.meta.url), JSON.stringify(data));
