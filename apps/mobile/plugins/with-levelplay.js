const { withAppBuildGradle, withPodfile, withInfoPlist } = require('expo/config-plugins');

function add(contents, anchor, dependencies) {
  if (contents.includes('# QuizMan LevelPlay')) return contents;
  if (!anchor.test(contents)) throw new Error('LevelPlay prebuild anchor missing');
  return contents.replace(anchor, (match) => match + '\n' + dependencies);
}

module.exports = function withLevelPlay(config) {
  withInfoPlist(config, (c) => {
    const list = (c.modResults.SKAdNetworkItems ??= []);
    for (const id of ['su67r6k2v3.skadnetwork', '4dzt52r2t5.skadnetwork']) {
      if (!list.some((x) => x.SKAdNetworkIdentifier === id)) list.push({ SKAdNetworkIdentifier: id });
    }
    return c;
  });
  withPodfile(config, (c) => {
    c.modResults.contents = add(
      c.modResults.contents,
      /^target .+ do$/m,
      "  # QuizMan LevelPlay\n  pod 'IronSourceUnityAdsAdapter', '5.14.0.0'",
    );
    return c;
  });
  return withAppBuildGradle(config, (c) => {
    c.modResults.contents = add(
      c.modResults.contents,
      /^dependencies\s*\{/m,
      `    // # QuizMan LevelPlay
    implementation 'com.google.android.gms:play-services-ads-identifier:18.0.1'
    implementation 'com.google.android.gms:play-services-appset:16.0.2'
    implementation 'com.unity3d.ads-mediation:unityads-adapter:5.17.0'`,
    );
    return c;
  });
};
