// LevelPlay 9.5.0 imports an unused legacy image header removed from React Native 0.88.
// CocoaPods compiles this view even in builds with ads disabled. Reassess on the next SDK bump.
import { readFileSync, writeFileSync } from 'node:fs';

const sdk = new URL('../node_modules/unity-levelplay-mediation/', import.meta.url);
const { version } = JSON.parse(readFileSync(new URL('package.json', sdk), 'utf8'));
if (version !== '9.5.0') throw new Error('Review the LevelPlay iOS compatibility fix before upgrading the SDK');

const header = new URL('ios/LevelPlayNativeAdView.h', sdk);
const original = readFileSync(header, 'utf8');
const updated = original.replace(/^#import <React\/RCTImageView\.h>\r?\n/m, '');
if (
  updated.includes('RCTImageView') ||
  readFileSync(new URL('ios/LevelPlayNativeAdView.mm', sdk), 'utf8').includes('RCTImageView')
) {
  throw new Error('LevelPlay now uses RCTImageView. Review the iOS compatibility fix.');
}
if (updated !== original) writeFileSync(header, updated);
