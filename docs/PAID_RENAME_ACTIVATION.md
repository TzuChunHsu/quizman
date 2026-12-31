# Paid nickname changes: release gate

The rename sheet never chooses a price or enables paid changes locally. Both the quote and confirmation obtain the active, signed configuration from the Game API. The source defaults are two free changes, 30 gems, no discount, a 24-hour paid-change cooldown, and `flags.paidRename=false`. The displayed cost may therefore differ on a published release. Guests can use their free allowance but need to link an account before spending gems.

## Owner activation checklist

1. In a draft CMS configuration, set `user.nicknameChangeCurrency` to `gems` and review the existing `user.nicknameChangePrice`, `user.nicknameDiscountPct`, `user.freeNicknameChanges`, `user.nicknameChangeCooldownMs`, and `user.freeRenameUntil`. Leave a free campaign unset unless intended.
2. Set `flags.paidRename` to `true` in that candidate. Use a test environment first and confirm the paid path with a linked test account after its free allowance and cooldown. Check that the quote displays the right cost in gems and that a duplicate request debits only once.
3. Approve, sign, and activate the new configuration through the normal high-risk release process. A merge, API deployment, client update, or unpublished CMS edit does not change the active release or any player's balance. Never edit signed snapshots or issue a live test debit as a substitute for approval.

With the flag off, free introductory changes continue to work, but quotes refuse paid repeats. No migrations or wallet rules are changed by the mobile confirmation hardening.
