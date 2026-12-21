import { expect, it } from 'vitest';
import { compareSemver } from './semver';

it('orders versions by major, minor and patch', () => {
  expect(compareSemver('1.2.0', '1.1.9')).toBe(1);
  expect(compareSemver('1.0.0', '1.0.0')).toBe(0);
  expect(compareSemver('0.9.5', '1.0.0')).toBe(-1);
});
