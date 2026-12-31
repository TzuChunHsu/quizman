/**
 * 我的 (NEW-UI-03): the player's identity, wardrobe, stats and achievements, then the places a player
 * looks things up. Settings are linked from the player controls (app/settings.tsx); the
 * pencil on the card opens the rename sheet (V7 §9).
 */
import { CutPanel, LeanPoster } from '../../src/components/block';
import { rankedModeLabels } from '../../src/lib/remote-config.logic';
import { useRouter } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../src/lib/api';
import type { AwardsView, StatsView } from '../../src/lib/record.logic';
import { StageShare } from '../../src/components/ShareScore';
import { playerCardCopy } from '../../src/lib/stage.logic';
import { Image } from 'expo-image';
import { StyleSheet, Text, View } from 'react-native';
import { Banner, Button, Screen } from '../../src/components/ui';
import { LevelRewards } from '../../src/components/level-rewards';
import { MenuGroup, MenuRow, StudentId, Tag } from '../../src/components/game';
import { MatchLog } from '../../src/components/match-log';
import { PlayerRecord } from '../../src/components/PlayerRecord';
import { RenameSheet } from '../../src/components/RenameSheet';
import { useCosmeticEquipment } from '../../src/lib/cosmetics';
import { xpFraction } from '../../src/lib/campus.logic';

import { useExperience } from '../../src/lib/experience-query';
import { rankTierLabel } from '../../src/lib/leaderboard.logic';
import { RankBadge, LegendCrest } from '../../src/components/rank-badge';
import { shareFriendCode, useSocialMe } from '../../src/lib/social';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import { DISPLAY_FONT, makeThemedStyles, space } from '../../src/theme';
import { stageChrome as ink } from '../../src/lib/stage-chrome';
import { ARENA } from '../../src/lib/battle-art';
import { SceneBackdrop } from '../../src/components/cosmetic-scenes';
import { sceneUri } from '../../src/lib/cosmetic-scenes.logic';

export default function Profile() {
  const router = useRouter();
  const outfit = useCosmeticEquipment();
  const styles = useStyles();
  const profileBg = sceneUri('profile_background', outfit.data?.profile_background, outfit.data?.cdn);
  const me = useSession((x) => x.me);
  const baseLabels = useDisplay((x) => x.display.ui.answerModeLabels);
  const quizDuel = useDisplay((x) => x.display.quizDuel);
  // both places list ranked modes, where typed answers are played as 極限攻防
  const labels = rankedModeLabels(baseLabels, quizDuel);
  const [renaming, setRenaming] = useState(false);
  const exp = useExperience();
  const friendsOn = useDisplay((x) => x.display.friendsEnabled);
  const referralsOn = useDisplay((x) => x.display.referralsEnabled);
  const staleTime = useSession((s) => s.settings.lowDataMode) ? 120_000 : 30_000;
  const record = useQuery({
    staleTime,
    queryKey: ['me', 'stats'],
    enabled: !!me,
    queryFn: ({ signal }) => api<StatsView>('/v1/me/stats', { signal }),
    select: (data) => ({ all: data.scopes.find((s) => s.scope === 'ALL'), collection: data.collection }),
  });
  const achievements = useQuery({
    staleTime,
    queryKey: ['me', 'achievements', 'profile'],
    queryFn: ({ signal }) => api<AwardsView>('/v1/me/achievements?view=profile', { signal }),
    enabled: !!me && exp.shareCard?.fields.includes('achievements') === true,
    select: (data) => data.unlockedCount,
  });
  const social = useSocialMe(friendsOn || referralsOn);
  if (!me) return <Screen edges={[]}>{null}</Screen>;
  const best = me.ratings.filter((r) => r.games > 0).sort((a, b) => b.rating - a.rating)[0];
  const fields = exp.shareCard?.fields;
  const xpLabel =
    me.xp.toNext === null
      ? `Lv.${me.xp.level}・已達最高等級`
      : `Lv.${me.xp.level}・${me.xp.intoLevel} / ${me.xp.toNext} XP`;
  return (
    <Screen
      edges={[]}
      backdrop={<SceneBackdrop uri={profileBg ?? ARENA} scrim={profileBg ? 0.72 : 0.88} scrimColor={ink.shell} />}
    >
      <StudentId
        name={me.nickname}
        outfit={outfit.data}
        alias={me.isGuest ? '訪客（尚未綁定）' : undefined}
        level={me.xp.level}
        xpFraction={xpFraction(me.xp.intoLevel, me.xp.toNext)}
        xpLabel={xpLabel}
        onEdit={() => setRenaming(true)}
        tags={
          !best ? (
            <Tag text="本季尚未參加排位" tone="navy" />
          ) : (
            me.ratings
              .filter((r) => r.games > 0)
              .map((r) => (
                <View key={r.answerMode} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <RankBadge tier={r.tier} size={28} />
                  <Tag text={`${labels[r.answerMode]} ${r.rating}・${r.wins}勝${r.losses}敗`} tone="navy" />
                </View>
              ))
          )
        }
      />
      <LegendCrest season={me.legendSeason} />
      {me.isGuest && (
        <Banner
          kind="info"
          text="訪客進度存在這支手機。綁定 Google、Facebook 或 Apple 後，換手機也不會遺失，也才能參加排位和儲值。"
          action={{ label: '去綁定', onPress: () => router.push('/settings?section=account') }}
        />
      )}

      <RenameSheet visible={renaming} onClose={() => setRenaming(false)} />
      <View style={styles.doors}>
        <LeanPoster
          tone="purple"
          band={52}
          label="造型衣櫃，查看收藏並更換造型"
          onPress={() => router.push('/wardrobe')}
          style={styles.door}
          picture={
            <Image
              source={require('../../assets/stage/wardrobe-entry.webp')}
              style={styles.doorArt}
              contentFit="cover"
              contentPosition="right"
              accessible={false}
            />
          }
        >
          <Text style={styles.doorName}>衣櫃</Text>
        </LeanPoster>
        <LeanPoster
          tone="deep"
          band={52}
          label="設定，音樂音量、音效與帳號"
          onPress={() => router.push('/settings')}
          style={styles.door}
          picture={
            <Image
              source={require('../../assets/round2/studio-settings-console.webp')}
              style={styles.doorArt}
              contentFit="cover"
              contentPosition="right"
              accessible={false}
            />
          }
        >
          <Text style={styles.doorName}>設定</Text>
        </LeanPoster>
      </View>
      {(friendsOn || referralsOn) && social.data ? (
        <FriendCodeCard
          code={social.data.code}
          display={social.data.display}
          onOpen={friendsOn ? () => router.push('/friends') : undefined}
          incoming={social.data.counts.incoming}
          share={
            fields && !me.isGuest && friendsOn ? (
              <StageShare
                profile
                outfit={
                  outfit.data
                    ? {
                        cdn: outfit.data.cdn,
                        profile_background: fields.some((f) => f === 'avatar' || f === 'frame' || f === 'nameplate')
                          ? outfit.data.profile_background
                          : undefined,
                        avatar: fields.includes('avatar') ? outfit.data.avatar : undefined,
                        frame: fields.includes('frame') ? outfit.data.frame : undefined,
                      }
                    : undefined
                }
                copy={playerCardCopy(fields, {
                  nickname: me.nickname,
                  friendCode: social.data.display,
                  level: me.xp.level,
                  rank: best ? `${rankTierLabel(best.tier) ?? '排位'} · ${best.wins} 勝 ${best.losses} 敗` : undefined,
                  stats: record.data?.all,
                  achievements: achievements.data,
                  collection: record.data?.collection,
                  title: outfit.data?.title?.name,
                })}
              />
            ) : undefined
          }
        />
      ) : null}
      <LevelRewards track />
      <MatchLog />
      <PlayerRecord />

      <Text accessibilityRole="header" style={styles.consoleTitle}>
        玩家功能
      </Text>
      <View>
        <MenuGroup>
          <MenuRow first label="官方信箱" onPress={() => router.push('/mail')} />
          <MenuRow label="公告中心" onPress={() => router.push('/announcements')} />
          {friendsOn && !social.data ? <MenuRow label="好友" onPress={() => router.push('/friends')} /> : null}
          {referralsOn ? (
            <MenuRow label="好友集結大作戰" value="活動" onPress={() => router.push('/referral')} />
          ) : null}
          <MenuRow label="對局紀錄" onPress={() => router.push('/history')} />
          <MenuRow label="排行榜" onPress={() => router.push('/leaderboard')} />

          <MenuRow label="新手教學" value="免費練習" onPress={() => router.push('/tutorial')} />
        </MenuGroup>
      </View>
    </Screen>
  );
}

/** Share one player card or use the existing text-only fallback. The visible code stays selectable. */
function FriendCodeCard({
  code,
  display,
  incoming,
  onOpen,
  share,
}: {
  code: string;
  display: string;
  incoming: number;
  onOpen?: () => void;
  share?: ReactNode;
}) {
  const styles = useStyles();
  return (
    <CutPanel cut={14} lip={5} style={styles.card}>
      <View style={styles.codeRow}>
        <View style={styles.cardText}>
          <Text style={styles.label}>我的好友碼</Text>
          <Text style={styles.code} selectable numberOfLines={1} adjustsFontSizeToFit>
            {display}
          </Text>
        </View>
        {onOpen ? (
          <Button label={incoming ? `好友（${incoming}）` : '好友'} compact kind="secondary" onPress={onOpen} />
        ) : null}
      </View>
      {share ?? <Button label="分享好友碼" compact kind="quiet" onPress={() => void shareFriendCode(code)} />}
    </CutPanel>
  );
}

const useStyles = makeThemedStyles(() =>
  StyleSheet.create({
    doors: { flexDirection: 'row', gap: 4 },
    door: { flex: 1, height: 158 },
    doorArt: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 44 },
    doorName: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 24, lineHeight: 33 },
    codeRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    card: { gap: space.sm, padding: space.md },
    consoleTitle: { color: ink.ink, fontFamily: DISPLAY_FONT, fontSize: 24, lineHeight: 33 },
    cardText: { flex: 1, minWidth: 0, gap: 2 },
    label: { color: '#DCE6FF', fontSize: 15, fontFamily: DISPLAY_FONT },
    code: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 25, lineHeight: 34, letterSpacing: 2 },
  }),
);
