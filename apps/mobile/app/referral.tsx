/**
 * 好友集結大作戰 (SOC-06..09, ADR 0033, docs/SOCIAL_SYSTEM.md): the referral activity page. Shown only while the
 * published release turns flags.referrals on. The server decides everything: whether a code may still be entered
 * (within the late-entry window after joining, once, never in a circle), who qualifies (linked account, enough games
 * on enough Taipei days) and what is rewarded (by mail, capped by the campaign). The page only reads and explains.
 *
 * Entering a code is two steps: the server names the inviter first, then the player confirms. Binding never makes the
 * two players friends and can never be changed afterwards, which the confirmation says plainly.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { EmptyView, ErrorView, ProgressBar, SectionTitle, SkeletonRows } from '../src/components/campus';
import { Dialog, Tag } from '../src/components/game';
import { Banner, Body, Button, Screen } from '../src/components/ui';
import { api, ApiError, errorText, newKey } from '../src/lib/api';
import { shareFriendCode } from '../src/lib/social';
import {
  bindingStatusText,
  friendCodeInput,
  nextMilestone,
  normalizeFriendCode,
  progressText,
  socialErrorText,
  taipeiDate,
} from '../src/lib/social.logic';
import { ReferralEntry, referralError, useReferralStatus } from '../src/components/referral-entry';
import { useDisplay } from '../src/state/display';
import { useSession } from '../src/state/session';
import { DISPLAY_FONT, font, lip, makeThemedStyles, radius, space, usePalette } from '../src/theme';

export default function ReferralScreen() {
  const styles = useStyles();
  const router = useRouter();
  const qc = useQueryClient();
  const { code: linkCode } = useLocalSearchParams<{ code?: string }>();
  const enabled = useDisplay((x) => x.display.referralsEnabled);
  const friendsOn = useDisplay((x) => x.display.friendsEnabled);
  const status = useReferralStatus(enabled);
  const [bound, setBound] = useState<string | null>(null);

  if (!enabled)
    return (
      <Screen>
        <EmptyView text="好友集結大作戰目前沒有舉辦，敬請期待。" />
      </Screen>
    );
  if (status.isLoading)
    return (
      <Screen>
        <SkeletonRows rows={4} />
      </Screen>
    );
  if (status.error || !status.data)
    return (
      <Screen>
        <ErrorView text={referralError(status.error)} onRetry={() => void status.refetch()} />
      </Screen>
    );
  const s = status.data;
  const c = s.campaign;
  const next = c ? nextMilestone(c.milestones) : null;
  const capped = c ? Math.min(s.qualified, c.maxRewardedInvites) : 0;

  return (
    <Screen>
      {bound && <Banner kind="success" text={`已綁定邀請人 ${bound}。完成條件後，獎勵會寄到官方信箱。`} />}
      {c ? (
        <View style={styles.hero}>
          <Text style={styles.heroTitle}>{c.title}</Text>
          <Text style={styles.meta}>
            {taipeiDate(c.startsAt)} – {taipeiDate(c.endsAt)}
            {c.status === 'PAUSED' ? '　暫停中' : c.status === 'NOT_STARTED' ? '　尚未開始' : ''}
          </Text>
          <Body small>{c.rulesText}</Body>
          <Body muted small>
            好友綁定帳號後 {c.qualify.windowDays} 天內玩滿 {c.qualify.games} 場、在 {c.qualify.days}{' '}
            個不同的日子上線遊玩，就算邀請成功。最多計算 {c.maxRewardedInvites} 位。
          </Body>
        </View>
      ) : (
        <EmptyView text="目前沒有進行中的好友集結活動。你的好友碼仍然可以分享給朋友。" />
      )}

      <SectionTitle>我的好友碼</SectionTitle>
      <View style={styles.panel}>
        <View style={[styles.item, styles.center]}>
          <Text style={styles.code} selectable>
            {s.display}
          </Text>
          <Button label="分享給朋友" compact kind="secondary" onPress={() => void shareFriendCode(s.code)} />
          {friendsOn ? <Button label="好友名單" compact kind="quiet" onPress={() => router.push('/friends')} /> : null}
        </View>
      </View>

      {c ? (
        <>
          <SectionTitle right={<Tag text={`${s.qualified} / ${c.maxRewardedInvites}`} tone="gold" />}>
            邀請進度
          </SectionTitle>
          <View style={styles.panel}>
            <View style={styles.item}>
              <Text style={styles.title}>
                已邀請 {s.invited} 位，成功 {s.qualified} 位
              </Text>
              {next ? (
                <>
                  <ProgressBar
                    fraction={Math.min(1, capped / next)}
                    label={`再成功邀請 ${Math.max(0, next - capped)} 位就能拿到下一份獎勵`}
                    tone="corgi"
                  />
                </>
              ) : c.milestones.length > 0 ? (
                <Text style={styles.meta}>所有階段獎勵都達成了！</Text>
              ) : null}
              <View style={styles.tags}>
                {c.milestones.map((m) => (
                  <Tag
                    key={m.count}
                    text={`${m.count} 位${m.granted ? '・已寄出' : m.reached ? '・達成' : ''}`}
                    tone={m.granted ? 'green' : m.reached ? 'gold' : 'navy'}
                  />
                ))}
              </View>
            </View>
          </View>
        </>
      ) : null}

      {s.myInviter ? (
        <>
          <SectionTitle>邀請我的人</SectionTitle>
          <View style={styles.panel}>
            <View style={styles.item}>
              <Text style={styles.title}>
                {s.myInviter.nickname}　<Text style={styles.meta}>{bindingStatusText(s.myInviter.status)}</Text>
              </Text>
              {s.myInviter.rewarded ? <Text style={styles.meta}>你的新手獎勵已寄到官方信箱。</Text> : null}
              {progressText(s.myInviter.progress, c?.qualify ?? null) ? (
                <Text style={styles.meta}>{progressText(s.myInviter.progress, c?.qualify ?? null)}</Text>
              ) : null}
            </View>
          </View>
        </>
      ) : s.canBind.allowed ? (
        <>
          <SectionTitle>有朋友邀請你嗎？</SectionTitle>
          <ReferralEntry
            initial={linkCode}
            deadline={s.canBind.deadline}
            onBound={(name) => {
              setBound(name);
              void qc.invalidateQueries({ queryKey: ['referral'] });
            }}
          />
        </>
      ) : null}
      {!s.linked && (
        <Banner
          kind="info"
          text="綁定 Google、Facebook 或 Apple 帳號後，邀請和被邀請的進度才會開始計算。"
          action={{ label: '去綁定', onPress: () => router.push('/settings?section=account') }}
        />
      )}

      {s.records.length > 0 && (
        <>
          <SectionTitle>邀請紀錄</SectionTitle>
          <View style={styles.panel}>
            {s.records.map((r, i) => (
              <View key={`${r.nickname}-${r.boundAt}`} style={[styles.item, i > 0 && styles.itemRule]}>
                <Text style={styles.title}>
                  {r.nickname}　<Text style={styles.meta}>{bindingStatusText(r.status)}</Text>
                </Text>
                <Text style={styles.meta}>
                  {taipeiDate(r.boundAt)} 加入・已玩 {r.games} 場・{r.days} 天
                </Text>
              </View>
            ))}
          </View>
        </>
      )}
    </Screen>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    hero: {
      backgroundColor: palette.navySoft,
      borderRadius: radius.tile,
      borderWidth: 2,
      borderColor: palette.navy,
      borderBottomWidth: 2 + lip.sm,
      padding: space.md,
      gap: space.xs,
    },
    heroTitle: { color: palette.navy, fontFamily: DISPLAY_FONT, fontSize: font.title },
    panel: {
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.sm,
      paddingHorizontal: space.md,
    },
    item: { paddingVertical: space.sm, gap: space.xs },
    center: { alignItems: 'center' },
    itemRule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line },
    tags: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
    title: { color: palette.ink, fontSize: font.body, fontWeight: '700' },
    meta: { color: palette.inkSoft, fontSize: font.caption, fontWeight: '400' },
    code: { color: palette.navy, fontFamily: DISPLAY_FONT, fontSize: font.title, letterSpacing: 3 },
    readBack: { color: palette.navy, fontSize: font.title, fontWeight: '700', textAlign: 'center' },
    input: {
      minHeight: 56,
      borderWidth: 2,
      borderColor: palette.navy,
      borderBottomWidth: 2 + lip.sm,
      borderRadius: radius.md,
      paddingHorizontal: space.md,
      backgroundColor: palette.plaster,
      color: palette.navy,
      fontSize: font.lead,
    },
    inputFilled: { fontFamily: DISPLAY_FONT, letterSpacing: 2 },
  }),
);
