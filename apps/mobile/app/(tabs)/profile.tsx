/**
 * 我的 (NEW-UI-03): the player's student ID card, report card, badges and milestones, then the places a player
 * looks things up. Settings and account actions open from the gear in the header only (app/settings.tsx); the
 * pencil on the card opens the rename sheet (V7 §9) and the avatar opens the wardrobe (V7 §10).
 */
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../src/lib/api';
import type { AwardsView, StatsView } from '../../src/lib/record.logic';
import { StageShare } from '../../src/components/ShareScore';
import { Image } from 'expo-image';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Banner, Button, Screen, raisedPanel } from '../../src/components/ui';
import { Icon, type IconName } from '../../src/components/icons';
import { ACHIEVEMENT_BADGE } from '../../src/lib/brand-art';
import { StudentId, Tag } from '../../src/components/game';
import { SectionTitle } from '../../src/components/campus';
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
import { DISPLAY_FONT, font, lip, makeThemedStyles, radius, space, usePalette } from '../../src/theme';
import { ARENA_MAIN } from '../../src/lib/battle-art';
import { SceneBackdrop } from '../../src/components/cosmetic-scenes';
import { sceneUri } from '../../src/lib/cosmetic-scenes.logic';

export default function Profile() {
  const router = useRouter();
  const outfit = useCosmeticEquipment();
  const palette = usePalette();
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
    select: (data) => data.scopes.find((s) => s.scope === 'ALL'),
  });
  const social = useSocialMe(friendsOn || referralsOn);
  const awards = useQuery({
    queryKey: ['me', 'achievements'],
    enabled: !!me,
    staleTime: 60000,
    queryFn: () => api<AwardsView>('/v1/me/achievements'),
  });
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
      backdrop={
        <SceneBackdrop uri={profileBg ?? ARENA_MAIN} scrim={profileBg ? 0.78 : 0.9} scrimColor={palette.floor} />
      }
    >
      <StudentId
        name={me.nickname}
        outfit={outfit.data}
        alias={me.isGuest ? '訪客（尚未綁定）' : me.publicAlias}
        level={me.xp.level}
        xpFraction={xpFraction(me.xp.intoLevel, me.xp.toNext)}
        xpLabel={xpLabel}
        onEdit={() => setRenaming(true)}
        onAvatarPress={() => router.push('/wardrobe')}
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
        onPress={() => router.push('/wardrobe')}
        style={({ pressed }) => ({
          width: '100%',
          aspectRatio: 3,
          minHeight: 104,
          backgroundColor: '#10233F',
          justifyContent: 'center',
          padding: 18,
          overflow: 'hidden',
          borderRadius: 20,
          opacity: pressed ? 0.82 : 1,
        })}
      >
        <Image
          source={require('../../assets/stage/wardrobe-entry.webp')}
          style={StyleSheet.absoluteFill}
          contentPosition="right"
          accessible={false}
        />
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          style={{ width: '54%', fontSize: 24, color: '#FFE6A6', fontWeight: '900' }}
        >
          造型衣櫃 ›
        </Text>
        <Text numberOfLines={1} adjustsFontSizeToFit style={{ width: '54%', color: 'white', marginTop: 6 }}>
          收藏 · 試穿 · 搭配
        </Text>
      </Pressable>
      {fields && !me.isGuest && friendsOn && social.data?.display && (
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
          copy={{
            title: fields.includes('nickname') ? me.nickname : '玩家名片',
            value: social.data.display,
            unit: '好友碼',
            detail: [
              fields.includes('level') ? `Lv.${me.xp.level}` : '',
              fields.includes('rank') && !best && record.data
                ? `答對 ${record.data.correct} 題 · 最高連對 ${record.data.bestStreak}`
                : fields.includes('rank') && best
                  ? `${rankTierLabel(best.tier) ?? '排位'} · ${best.wins} 勝 ${best.losses} 敗`
                  : '',
            ]
              .filter(Boolean)
              .join('  ·  '),
          }}
        />
      )}
      <PlayerRecord />

      {(friendsOn || referralsOn) && social.data ? (
        <FriendCodeCard
          code={fields && !me.isGuest && friendsOn ? undefined : social.data.code}
          display={social.data.display}
          onOpen={() => router.push(friendsOn ? '/friends' : '/referral')}
        />
      ) : null}

      <SectionTitle>玩家功能</SectionTitle>
      <View style={tileStyles.grid}>
        <HubTile
          art={ACHIEVEMENT_BADGE.CLASSIC}
          title="成就徽章"
          caption={awards.data ? `已解鎖 ${awards.data.unlockedCount}` : '收集與展示'}
          onPress={() => router.push('/achievements')}
        />
        {friendsOn ? (
          <HubTile
            icon="users"
            title="好友"
            caption={social.data?.counts.incoming ? `${social.data.counts.incoming} 則新申請` : '查看好友資料'}
            badge={!!social.data?.counts.incoming}
            onPress={() => router.push('/friends')}
          />
        ) : null}
        <HubTile icon="mail" title="官方信箱" caption="獎勵與通知" onPress={() => router.push('/mail')} />
        <HubTile icon="history" title="對局紀錄" caption="回顧每一場" onPress={() => router.push('/history')} />
        {referralsOn ? (
          <HubTile icon="gift" title="好友集結" caption="邀請拿獎勵" onPress={() => router.push('/referral')} />
        ) : null}
        <HubTile icon="play" title="新手教學" caption="免費練習" onPress={() => router.push('/tutorial')} />
      </View>
    </Screen>
  );
}

/** A raised square on the player hub: art or an icon, a title and one line under it. */
function HubTile({
  icon,
  art,
  title,
  caption,
  badge,
  onPress,
}: {
  icon?: IconName;
  art?: number;
  title: string;
  caption: string;
  badge?: boolean;
  onPress: () => void;
}) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}，${caption}`}
      onPress={onPress}
      style={({ pressed }) => [
        raisedPanel(palette),
        tileStyles.tile,
        pressed && { transform: [{ translateY: 2 }], opacity: 0.9 },
      ]}
    >
      <View style={[tileStyles.disc, { backgroundColor: palette.navyFill }]}>
        {art ? (
          <Image source={art} style={{ width: 40, height: 40 }} contentFit="contain" accessible={false} />
        ) : (
          <Icon name={icon ?? 'star'} size={26} color={palette.chalk} />
        )}
        {badge ? <View style={tileStyles.dot} /> : null}
      </View>
      <Text style={[tileStyles.title, { color: palette.ink }]} numberOfLines={1}>
        {title}
      </Text>
      <Text style={[tileStyles.caption, { color: palette.inkSoft }]} numberOfLines={1} adjustsFontSizeToFit>
        {caption}
      </Text>
    </Pressable>
  );
}

const tileStyles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { flexBasis: '30%', flexGrow: 1, alignItems: 'center', paddingVertical: 14, paddingHorizontal: 6, gap: 4 },
  disc: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  dot: {
    position: 'absolute',
    top: 2,
    right: 2,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#E5482B',
    borderWidth: 2,
    borderColor: '#0A1430',
  },
  title: { fontFamily: DISPLAY_FONT, fontSize: font.body },
  caption: { fontSize: font.caption, fontWeight: '700' },
});

/** 我的好友碼 (SOC-03): the permanent code, shared through the system sheet, which also offers 複製. */
function FriendCodeCard({ code, display, onOpen }: { code: string | undefined; display: string; onOpen: () => void }) {
  const styles = useStyles();
  return (
    <View style={styles.card}>
      <View style={styles.cardText}>
        <Text style={styles.label}>我的好友碼</Text>
        <Text style={styles.code} selectable onPress={onOpen}>
          {display}
        </Text>
      </View>
      {code ? (
        <Button label="分享" icon="share" compact kind="secondary" onPress={() => void shareFriendCode(code)} />
      ) : (
        <Button label="好友" icon="users" compact kind="secondary" onPress={onOpen} />
      )}
    </View>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    card: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.sm,
      padding: space.md,
    },
    cardText: { flex: 1, gap: 2 },
    label: { color: palette.inkSoft, fontSize: font.caption, fontWeight: '700' },
    code: { color: palette.navy, fontFamily: DISPLAY_FONT, fontSize: font.lead, letterSpacing: 2 },
  }),
);
