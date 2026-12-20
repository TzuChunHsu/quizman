/**
 * Friend code link: https://<invite-domain>/f/<CODE> (SOC-07, ADR 0033). Nothing happens without the player's tap:
 * the page names the code and offers the two things it can mean, adding a friend (flags.friends) or, while the
 * player may still enter one, using it as the 推薦邀請碼 (flags.referrals). `?ref=1` comes from the welcome
 * screen's 推薦邀請碼（選填） field and opens the referral confirmation first.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { EmptyView, SectionTitle, SkeletonRows } from '../../src/components/campus';
import { Banner, Body, Button, Screen } from '../../src/components/ui';
import { formatFriendCode, normalizeFriendCode } from '../../src/lib/social.logic';
import { useDisplay } from '../../src/state/display';
import { DISPLAY_FONT, font, makeThemedStyles } from '../../src/theme';
import { ReferralEntry, useReferralStatus } from '../(tabs)/referral';

export default function FriendCodeLink() {
  const styles = useStyles();
  const router = useRouter();
  const qc = useQueryClient();
  const params = useLocalSearchParams<{ code?: string; ref?: string }>();
  const code = typeof params.code === 'string' ? normalizeFriendCode(params.code) : null;
  const friendsOn = useDisplay((x) => x.display.friendsEnabled);
  const referralsOn = useDisplay((x) => x.display.referralsEnabled);
  const referral = useReferralStatus(referralsOn && !!code);
  const [bound, setBound] = useState<string | null>(null);

  if (!code)
    return (
      <Screen>
        <EmptyView text="好友碼連結無效。" action={{ label: '回首頁', onPress: () => router.replace('/') }} />
      </Screen>
    );
  if (!friendsOn && !referralsOn)
    return (
      <Screen>
        <EmptyView
          text="好友功能還沒開放，請稍後再來。"
          action={{ label: '回首頁', onPress: () => router.replace('/') }}
        />
      </Screen>
    );
  const canBind = referral.data?.canBind.allowed && !referral.data.myInviter;
  const referralFirst = params.ref === '1';
  const entry =
    referralsOn && canBind && referral.data ? (
      <>
        <SectionTitle>推薦邀請碼</SectionTitle>
        <ReferralEntry
          initial={code}
          deadline={referral.data.canBind.deadline}
          onBound={(name) => {
            setBound(name);
            void qc.invalidateQueries({ queryKey: ['referral'] });
          }}
        />
      </>
    ) : null;
  return (
    <Screen>
      {bound && <Banner kind="success" text={`已綁定邀請人 ${bound}。`} />}
      <View style={styles.head}>
        <Body muted small>
          好友碼
        </Body>
        <Text style={styles.code} selectable>
          {formatFriendCode(code)}
        </Text>
      </View>
      {referralFirst ? entry : null}
      {friendsOn ? (
        <Button
          label="加為好友"
          icon="plus"
          kind={referralFirst && entry ? 'secondary' : 'primary'}
          onPress={() => router.replace(`/friends?add=${code}`)}
        />
      ) : null}
      {!referralFirst ? entry : null}
      {referralsOn && referral.isLoading ? <SkeletonRows rows={1} /> : null}
      <Button label="稍後再說" kind="quiet" onPress={() => router.replace('/')} />
    </Screen>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    head: { alignItems: 'center' },
    code: { color: palette.navy, fontFamily: DISPLAY_FONT, fontSize: font.hero, letterSpacing: 3 },
  }),
);
