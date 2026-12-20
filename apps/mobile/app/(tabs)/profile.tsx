/**
 * 我的 (NEW-UI-03): the player's identity, wardrobe, stats and achievements, then the places a player
 * looks things up. Settings are linked from both the header and player controls (app/settings.tsx); the
 * pencil on the card opens the rename sheet (V7 §9).
 */
import { useRouter } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../src/lib/api';
import type { AwardsView, StatsView } from '../../src/lib/record.logic';
import { StageShare } from '../../src/components/ShareScore';
import { Icon } from '../../src/components/icons';
import { playerCardCopy } from '../../src/lib/stage.logic';
import { Image } from 'expo-image';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Banner, Button, Screen } from '../../src/components/ui';
import { MenuGroup, MenuRow, StudentId, Tag } from '../../src/components/game';
import { PlayerRecord } from '../../src/components/PlayerRecord';
import { RenameSheet } from '../../src/components/RenameSheet';
import { useCosmeticEquipment } from '../../src/lib/cosmetics';
import { xpFraction } from '../../src/lib/campus.logic';

import { useExperience } from '../../src/lib/experience-query';
import { rankTierLabel } from '../../src/lib/leaderboard.logic';
import { RankBadge } from '../../src/components/rank-badge';
import { shareFriendCode, useSocialMe } from '../../src/lib/social';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import { DISPLAY_FONT, font, lip, makeThemedStyles, radius, space } from '../../src/theme';
import { stageChrome as ink } from '../../src/lib/stage-chrome';
import { ARENA_MAIN } from '../../src/lib/battle-art';
import { SceneBackdrop } from '../../src/components/cosmetic-scenes';
import { sceneUri } from '../../src/lib/cosmetic-scenes.logic';

export default function Profile() {
  const router = useRouter();
  const outfit = useCosmeticEquipment();
  const styles = useStyles();
  const profileBg = sceneUri('profile_background', outfit.data?.profile_background, outfit.data?.cdn);
  const me = useSession((x) => x.me);
  const labels = useDisplay((x) => x.display.ui.answerModeLabels);
  const [renaming, setRenaming] = useState(false);
  const exp = useExperience();
  const friendsOn = useDisplay((x) => x.display.friendsEnabled);
  const referralsOn = useDisplay((x) => x.display.referralsEnabled);
  const record = useQuery({
    queryKey: ['me', 'stats'],
    enabled: !!me,
    queryFn: ({ signal }) => api<StatsView>('/v1/me/stats', { signal }),
    select: (data) => ({ all: data.scopes.find((s) => s.scope === 'ALL'), collection: data.collection }),
  });
  const achievements = useQuery({
    queryKey: ['me', 'achievements'],
    queryFn: ({ signal }) => api<AwardsView>('/v1/me/achievements', { signal }),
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
      backdrop={<SceneBackdrop uri={profileBg ?? ARENA_MAIN} scrim={profileBg ? 0.72 : 0.88} scrimColor={ink.shell} />}
    >
      <StudentId
        name={me.nickname}
        outfit={outfit.data}
        alias={me.isGuest ? '訪客（尚未綁定）' : me.publicAlias}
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
      {me.isGuest && (
        <Banner
          kind="info"
          text="訪客進度存在這支手機。綁定 Google、Facebook 或 Apple 後，換手機也不會遺失，也才能參加排位和儲值。"
          action={{ label: '去綁定', onPress: () => router.push('/settings') }}
        />
      )}

      <RenameSheet visible={renaming} onClose={() => setRenaming(false)} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="設定，音樂音量、音效與帳號"
        onPress={() => router.push('/settings')}
        style={({ pressed }) => [styles.controlConsole, pressed && styles.pressed]}
      >
        <View style={styles.consoleIcon}>
          <Icon name="gear" size={24} color={ink.gold} />
        </View>
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={styles.consoleTitle}>設定</Text>
          <Text style={styles.consoleNote}>音樂音量・音效・帳號</Text>
        </View>
        <Icon name="chevron" size={20} color={ink.ice} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="造型衣櫃，查看收藏並更換造型"
        onPress={() => router.push('/wardrobe')}
        style={({ pressed }) => [styles.wardrobe, pressed && styles.pressed]}
      >
        <Image
          source={require('../../assets/stage/wardrobe-entry.webp')}
          style={StyleSheet.absoluteFill}
          contentPosition="right"
          accessible={false}
        />
        <View style={styles.wardrobeCopy}>
          <View style={styles.wardrobeTitleRow}>
            <Icon name="hanger" size={24} color="#FFE6A6" />
            <Text numberOfLines={1} adjustsFontSizeToFit style={styles.wardrobeTitle}>
              造型衣櫃
            </Text>
          </View>
          <Text numberOfLines={1} adjustsFontSizeToFit style={styles.wardrobeNote}>
            收藏、試穿與搭配
          </Text>
        </View>
      </Pressable>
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
      <PlayerRecord />

      <Text accessibilityRole="header" style={styles.consoleTitle}>
        玩家功能
      </Text>
      <View>
        <MenuGroup>
          <MenuRow first icon="mail" label="官方信箱" onPress={() => router.push('/mail')} />
          {friendsOn && !social.data ? (
            <MenuRow icon="users" label="好友" onPress={() => router.push('/friends')} />
          ) : null}
          {referralsOn ? (
            <MenuRow icon="gift" label="好友集結大作戰" value="活動" onPress={() => router.push('/referral')} />
          ) : null}
          <MenuRow icon="history" label="對局紀錄" onPress={() => router.push('/history')} />
          <MenuRow icon="trophy" label="排行榜" onPress={() => router.push('/leaderboard')} />

          <MenuRow icon="play" label="新手教學" value="免費練習" onPress={() => router.push('/tutorial')} />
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
    <View style={styles.card}>
      <View style={styles.codeRow}>
        <View style={styles.cardText}>
          <Text style={styles.label}>我的好友碼</Text>
          <Text style={styles.code} selectable numberOfLines={1} adjustsFontSizeToFit>
            {display}
          </Text>
        </View>
        {onOpen ? (
          <Button
            label={incoming ? `好友（${incoming}）` : '好友'}
            icon="users"
            compact
            kind="secondary"
            onPress={onOpen}
          />
        ) : null}
      </View>
      {share ?? (
        <Button label="分享好友碼" icon="share" compact kind="quiet" onPress={() => void shareFriendCode(code)} />
      )}
    </View>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    wardrobe: {
      width: '100%',
      aspectRatio: 3,
      minHeight: 92,
      backgroundColor: '#10233F',
      justifyContent: 'center',
      padding: space.lg,
      overflow: 'hidden',
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: '#886942',
    },
    pressed: { opacity: 0.82 },
    wardrobeCopy: { width: '56%', gap: space.xs },
    wardrobeTitleRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
    wardrobeTitle: { flexShrink: 1, fontSize: font.title, color: '#FFE6A6', fontWeight: '900' },
    wardrobeNote: { color: '#FDF8EB', fontSize: font.small },
    codeRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    card: {
      gap: space.sm,
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.sm,
      padding: space.md,
    },
    controlConsole: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      minHeight: 64,
      padding: space.sm,
      paddingHorizontal: space.md,
      backgroundColor: ink.panel,
      borderColor: ink.seam,
      borderWidth: 1,
      borderBottomWidth: 4,
      borderRadius: radius.md,
    },
    consoleIcon: {
      width: 42,
      height: 42,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: ink.panelInset,
    },
    consoleTitle: { color: ink.ink, fontFamily: DISPLAY_FONT, fontSize: font.lead },
    consoleNote: { color: ink.soft, fontSize: font.small },
    cardText: { flex: 1, minWidth: 0, gap: 2 },
    label: { color: palette.inkSoft, fontSize: font.caption, fontWeight: '700' },
    code: { color: palette.navy, fontFamily: DISPLAY_FONT, fontSize: font.lead, letterSpacing: 2 },
  }),
);
