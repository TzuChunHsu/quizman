const { withEntitlementsPlist } = require('expo/config-plugins');

/**
 * expo-notifications always asks for the push entitlement, and a provisioning profile made before the Owner created the
 * Apple push key does not grant it, so the store build would fail to sign. Until QUIZMAN_IOS_PUSH=1 the entitlement is
 * taken out again (ADR 0049).
 */
module.exports = function withoutIosPush(config) {
  return withEntitlementsPlist(config, (c) => {
    delete c.modResults['aps-environment'];
    return c;
  });
};
