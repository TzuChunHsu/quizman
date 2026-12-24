/**
 * 好友集結大作戰 (SOC-06..09, ADR 0033, docs/SOCIAL_SYSTEM.md): the referral activity page. Shown only while the
 * published release turns flags.referrals on. The server decides everything: whether a code may still be entered
 * (within the late-entry window after joining, once, never in a circle), who qualifies (linked account, enough games
 * on enough Taipei days) and what is rewarded (by mail, capped by the campaign). The page only reads and explains.
 *
 * Entering a code is two steps: the server names the inviter first, then the player confirms. Binding never makes the
 * two players friends and can never be changed afterwards, which the confirmation says plainly.
 */
import { CutPanel, LeanTag } from '../src/components/block';
import { useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { EmptyView, ErrorView, ProgressBar, SectionTitle, SkeletonRows } from '../src/components/campus';
import { Tag } from '../src/components/game';
import { Banner, Button, Screen } from '../src/components/ui';
import { shareFriendCode } from '../src/lib/social';
import { bindingStatusText, nextMilestone, progressText, taipeiDate } from '../src/lib/social.logic';
import { ResourceIcon } from '../src/components/icons';
import { TitlePlate } from '../src/components/title-plate';
import { ReferralEntry, referralError, useReferralStatus, type ReferralPrize } from '../src/components/referral-entry';
import { useDisplay } from '../src/state/display';
import { DISPLAY_FONT, font, makeThemedStyles, space } from '../src/theme';

const HERO = require('../assets/referral/hero.webp') as number;

function prizeText(
  p: ReferralPrize | null | undefined,
  names: { coins: string; play_credit: string; gems: string },
): string {
  if (!p) return '神秘獎勵';
  return [
    p.gems ? `${p.gems} ${names.gems}` : '',
    p.coins ? `${p.coins} ${names.coins}` : '',
    p.credits ? `${p.credits} ${names.play_credit}` : '',
    ...p.items.map((i) => i.name),
  ]
    .filter(Boolean)
    .join('、');
}

/** What one step pays, with the same pictures as everywhere else. */
function Prize({ prize }: { prize?: ReferralPrize | null }) {
  const styles = useStyles();
  if (!prize) return <Text style={styles.prizeText}>神秘獎勵</Text>;
  return (
    <View style={styles.prize}>
      {prize.gems ? (
        <View style={styles.loot}>
          <ResourceIcon kind="gems" size={28} />
          <Text style={styles.prizeText}>{prize.gems}</Text>
        </View>
      ) : null}
      {prize.coins ? (
        <View style={styles.loot}>
          <ResourceIcon kind="coins" size={28} />
          <Text style={styles.prizeText}>{prize.coins.toLocaleString('zh-TW')}</Text>
        </View>
      ) : null}
      {prize.credits ? (
        <View style={styles.loot}>
          <ResourceIcon kind="play_credit" size={28} />
          <Text style={styles.prizeText}>{prize.credits}</Text>
        </View>
      ) : null}
      {prize.items.map((i) =>
        i.type === 'title' ? (
          <TitlePlate key={i.itemId} assetId={i.itemId} name={i.name} height={24} />
        ) : (
          <Tag key={i.itemId} text={i.name} tone="gold" />
        ),
      )}
    </View>
  );
}

export default function ReferralScreen() {
  const styles = useStyles();
  const router = useRouter();
  const qc = useQueryClient();
  const { code: linkCode } = useLocalSearchParams<{ code?: string }>();
  const enabled = useDisplay((x) => x.display.referralsEnabled);
  const names = useDisplay((x) => x.display.resources.displayNames);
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
        <CutPanel gold cut={24} style={styles.hero}>
          <View style={styles.scene}>
            <Image
              source={HERO}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              contentPosition={{ right: 0, top: '78%' }}
              accessible={false}
            />
            <Text style={styles.heroTitle}>找朋友一起來{'\n'}兩邊都有獎</Text>
          </View>
          <LeanTag
            tone="gold"
            size={16}
            style={styles.until}
            text={
              c.status === 'PAUSED'
                ? '暫停中'
                : c.status === 'NOT_STARTED'
                  ? `${taipeiDate(c.startsAt)} 開始`
                  : `到 ${taipeiDate(c.endsAt)}`
            }
          />
          <View style={styles.rules}>
            {['填你的好友碼', '綁定帳號', `分 ${c.qualify.days} 天玩滿 ${c.qualify.games} 場`].map((text, i) => (
              <View key={text} style={styles.rule}>
                <LeanTag text={`${i + 1}`} tone="gold" size={17} />
                <Text style={styles.ruleText}>{text}</Text>
              </View>
            ))}
          </View>
          <Text style={styles.heroText}>
            朋友在 {c.qualify.windowDays} 天內做完這三件事才算成功，沒綁定帳號不計算。
          </Text>
        </CutPanel>
      ) : (
        <EmptyView text="目前沒有進行中的好友集結活動。你的好友碼仍然可以分享給朋友。" />
      )}

      <CutPanel tone="blue" style={styles.ticket}>
        <Text style={styles.ticketLabel}>我的好友碼</Text>
        <Text style={styles.code} selectable>
          {s.display}
        </Text>
        <View style={styles.keys}>
          <Button label="分享給朋友" style={{ flex: 1 }} onPress={() => void shareFriendCode(s.code)} />
          {friendsOn ? <Button label="好友名單" kind="quiet" onPress={() => router.push('/friends')} /> : null}
        </View>
      </CutPanel>

      {c ? (
        <>
          <SectionTitle right={<Tag text={`已成功 ${s.qualified} 位`} tone="gold" />}>集結獎勵</SectionTitle>
          <View style={{ gap: 8 }}>
            {c.milestones.map((m) => {
              const isNext = m.count === next;
              return (
                <CutPanel
                  key={m.count}
                  cut={14}
                  lip={5}
                  gold={isNext}
                  style={[styles.step, m.granted && { opacity: 0.62 }]}
                  label={`第 ${m.count} 位，${prizeText(m.prize, names)}，${m.granted ? '已寄到信箱' : m.reached ? '達成' : '未達成'}`}
                >
                  <Text style={[styles.countText, (isNext || m.reached) && { color: '#FFE27A' }]}>
                    {m.count}
                    <Text style={styles.countUnit}> 位</Text>
                  </Text>
                  <View style={{ flex: 1, gap: 6 }}>
                    <Prize prize={m.prize} />
                    {isNext ? (
                      <ProgressBar
                        fraction={Math.min(1, capped / m.count)}
                        label={`再 ${Math.max(0, m.count - capped)} 位`}
                      />
                    ) : null}
                  </View>
                  {m.granted ? <LeanTag text="已寄信箱" tone="green" size={14} /> : null}
                </CutPanel>
              );
            })}
          </View>
          {c.inviteePrize ? (
            <CutPanel cut={14} lip={5} tone="teal" style={styles.step}>
              <Text style={styles.friendGets}>朋友也拿</Text>
              <View style={{ flex: 1 }}>
                <Prize prize={c.inviteePrize} />
              </View>
            </CutPanel>
          ) : null}
        </>
      ) : null}

      {s.myInviter ? (
        <>
          <SectionTitle>邀請我的人</SectionTitle>
          <CutPanel cut={14} lip={5} style={styles.panel}>
            <View style={styles.item}>
              <Text style={styles.title}>
                {s.myInviter.nickname}　<Text style={styles.meta}>{bindingStatusText(s.myInviter.status)}</Text>
              </Text>
              {s.myInviter.rewarded ? <Text style={styles.meta}>你的新手獎勵已寄到官方信箱。</Text> : null}
              {progressText(s.myInviter.progress, c?.qualify ?? null) ? (
                <Text style={styles.meta}>{progressText(s.myInviter.progress, c?.qualify ?? null)}</Text>
              ) : null}
            </View>
          </CutPanel>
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
          <CutPanel cut={14} lip={5} style={styles.panel}>
            {s.records.map((r, i) => (
              <View key={`${r.nickname}-${r.boundAt}`} style={[styles.item, i > 0 && styles.itemRule]}>
                <Text style={styles.title}>
                  {r.nickname}　<Text style={styles.meta}>{bindingStatusText(r.status)}</Text>
                </Text>
                <Text style={styles.meta}>
                  {taipeiDate(r.boundAt)} 加入・已玩 {r.games} 場・{r.days} 天
                  {r.linked === false ? '・還沒綁定帳號' : ''}
                </Text>
              </View>
            ))}
          </CutPanel>
        </>
      )}
    </Screen>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    hero: { gap: 8, padding: 14 },
    // the painting keeps its left half calm for the title
    scene: {
      height: 178,
      marginBottom: 4,
      justifyContent: 'flex-end',
      padding: 14,
      borderRadius: 6,
      overflow: 'hidden',
    },
    until: { position: 'absolute', top: 22, left: 26 },
    heroTitle: {
      color: '#FFFFFF',
      fontFamily: DISPLAY_FONT,
      fontSize: 26,
      lineHeight: 35,
      textShadowColor: '#050B18',
      textShadowRadius: 8,
    },
    rules: { gap: 6 },
    rule: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    ruleText: { color: '#FFFFFF', fontSize: 20, lineHeight: 28, fontFamily: DISPLAY_FONT },
    heroText: { fontFamily: DISPLAY_FONT, color: '#E4ECFA', fontSize: 15, lineHeight: 22 },
    ticket: { gap: 6, alignItems: 'center' },
    ticketLabel: { color: '#D5E3FF', fontFamily: DISPLAY_FONT, fontSize: 14 },
    keys: { flexDirection: 'row', gap: 8, alignSelf: 'stretch' },
    step: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 10 },
    countText: {
      minWidth: 62,
      color: '#FFFFFF',
      fontFamily: DISPLAY_FONT,
      fontSize: 32,
      lineHeight: 42,
      textAlign: 'center',
    },
    countUnit: { fontSize: 16, fontFamily: DISPLAY_FONT },
    friendGets: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 17, lineHeight: 24 },
    prize: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
    loot: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    prizeText: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 18, lineHeight: 24 },
    panel: { paddingHorizontal: space.md },
    item: { paddingVertical: space.sm, gap: space.xs },
    itemRule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line },
    title: { color: palette.ink, fontSize: font.body, fontFamily: DISPLAY_FONT },
    meta: { fontFamily: DISPLAY_FONT, color: palette.inkSoft, fontSize: font.caption },
    code: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 30, lineHeight: 40, letterSpacing: 3 },
  }),
);
