/**
 * Profile record (handoff D, NEW-PROF-01..04): server statistics, achievements and milestones, drawn as a broadcast
 * scoreboard, a badge board and progress rulers. Presentation only: every number comes from
 * GET /v1/me/stats and GET /v1/me/achievements.
 */
import { useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { memo, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { api, errorText } from '../lib/api';
import {
  RARITY_LABEL,
  milestoneText,
  orderedScopes,
  pctText,
  scopeLabel,
  sortAchievements,
  type AchievementView,
  type AwardsView,
  type StatScopeView,
  type StatsView,
} from '../lib/record.logic';
import { showcaseItems } from '../lib/achievements.logic';
import { legendBadges } from '../lib/legend-badges';
import { ACHIEVEMENT_BADGE, ACHIEVEMENT_BADGE_LOCKED } from '../lib/brand-art';
import { useDisplay } from '../state/display';
import { useSession } from '../state/session';
import { DISPLAY_FONT, font, lip, usePalette, makeThemedStyles, radius, space } from '../theme';
import { EmptyView, ErrorView, ProgressBar, SkeletonRows } from './campus';
import { stageChrome as ink } from '../lib/stage-chrome';
import { Icon, type IconName } from './icons';
import { Body } from './ui';

/** The profile shows the first few (unlocked newest first, then closest to done); the rest are on /achievements. */
const PREVIEW_COUNT = 4;

const count = (n: number) => n.toLocaleString('zh-TW');

function BadgePreview({ items }: { items: AchievementView[] }) {
  const { width, fontScale } = useWindowDimensions();
  const styles = useStyles();
  const columns = width < 350 || fontScale > 1.1 ? 2 : 4;
  return (
    <View style={{ gap: 12 }}>
      {[0, columns]
        .filter((start) => start < items.length)
        .map((start) => (
          <View key={start} style={styles.badges}>
            {items.slice(start, start + columns).map((a) => (
              <Badge key={a.id} a={a} />
            ))}
          </View>
        ))}
    </View>
  );
}

export function PlayerRecord() {
  const palette = usePalette();
  const styles = useStyles();
  const labels = useDisplay((x) => x.display.ui.answerModeLabels);
  const staleTime = useSession((s) => s.settings.lowDataMode) ? 120_000 : 30_000;
  const [showAll, setShowAll] = useState(false);
  const router = useRouter();
  const stats = useQuery({
    queryKey: ['me', 'stats'],
    staleTime,
    queryFn: ({ signal }) => api<StatsView>('/v1/me/stats', { signal }),
  });
  const awards = useQuery({
    queryKey: ['me', 'achievements'],
    staleTime,
    queryFn: ({ signal }) => api<AwardsView>('/v1/me/achievements', { signal }),
  });

  const scopes = useMemo(() => (stats.data ? orderedScopes(stats.data.scopes) : []), [stats.data]);
  const showcase = useMemo(() => showcaseItems(awards.data?.achievements ?? [], awards.data?.showcase), [awards.data]);
  const preview = useMemo(
    () => sortAchievements(awards.data?.achievements ?? []).slice(0, PREVIEW_COUNT),
    [awards.data],
  );
  const all = scopes.find((s) => s.scope === 'ALL');
  const rows = scopes.filter((s) => s.scope !== 'ALL' && (showAll || !s.scope.includes(':')));

  return (
    <>
      <View style={styles.section}>
        <Icon name="flag" size={22} color={ink.gold} />
        <Text accessibilityRole="header" style={styles.sectionTitle}>
          戰績
        </Text>
      </View>
      {stats.isLoading ? (
        <SkeletonRows rows={3} />
      ) : stats.error ? (
        <ErrorView text={errorText(stats.error)} onRetry={() => void stats.refetch()} />
      ) : !stats.data || stats.data.scopes.length === 0 ? (
        <EmptyView text="完成第一場挑戰後，就能在這裡看戰績。" />
      ) : (
        <View style={styles.report}>
          {all && (
            <>
              <View style={styles.scoreboard} accessible accessibilityLabel={`對局場次 ${count(all.games)}`}>
                <Image
                  source={require('../../assets/round2/studio-player-scoreboard.webp')}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                  contentPosition="left"
                  accessible={false}
                />
                <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#090F1B52' }]} />
                <View style={styles.scoreboardText}>
                  <Text style={styles.footText}>對局場次</Text>
                  <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.scoreValue, { color: ink.gold }]}>
                    {count(all.games)}
                  </Text>
                </View>
              </View>
              <View style={styles.tiles}>
                <ScoreCell value={count(all.correct)} label="答對題數" color={ink.ice} icon="check" />
                <ScoreCell
                  value={pctText(all.accuracyPct)}
                  label="正確率"
                  color={ink.ice}
                  icon="sparkle"
                  accuracy={all.accuracyPct}
                />
                <ScoreCell
                  value={all.bestStreak ? count(all.bestStreak) : '—'}
                  label="最高連對"
                  color={ink.flame}
                  icon="medal"
                />
              </View>
            </>
          )}
          <View style={styles.table} accessibilityLabel="各模式戰績">
            <View style={[styles.tr, styles.th]}>
              <Text style={[styles.thText, styles.cName]}>模式</Text>
              <Text style={[styles.thText, styles.cNum]}>場次</Text>
              <Text style={[styles.thText, styles.cNum]}>正確率</Text>
              <Text style={[styles.thText, styles.cBest]}>最佳</Text>
            </View>
            {rows.map((s) => (
              <ScopeRow key={s.scope} s={s} label={scopeLabel(s.scope, labels)} sub={s.scope.includes(':')} />
            ))}
          </View>
          <View style={styles.reportFoot}>
            <Text style={styles.footText}>主題三星 {stats.data.threeStarTiers} 個難度</Text>
          </View>
          {scopes.some((scope) => scope.scope.includes(':')) && (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: showAll }}
              onPress={() => setShowAll((value) => !value)}
              style={styles.splitButton}
            >
              <Text style={styles.splitText}>{showAll ? '收起作答方式' : '查看各作答方式'}</Text>
              <Icon name="chevron" size={17} color={ink.gold} />
            </Pressable>
          )}
        </View>
      )}

      <View style={styles.section}>
        <Icon name="medal" size={22} color={ink.gold} />
        <Text accessibilityRole="header" style={[styles.sectionTitle, { flex: 1 }]}>
          成就徽章
        </Text>
        {awards.data ? (
          <Text style={styles.count}>
            {awards.data.unlockedCount} / {awards.data.total}
          </Text>
        ) : null}
      </View>
      {awards.isLoading ? (
        <SkeletonRows rows={2} />
      ) : awards.error ? (
        <ErrorView text={errorText(awards.error)} onRetry={() => void awards.refetch()} />
      ) : awards.data ? (
        <>
          <Pressable
            onPress={() => router.push('/achievements')}
            accessibilityRole="button"
            accessibilityLabel={`查看全部成就，已解鎖 ${awards.data.unlockedCount} 個，共 ${awards.data.total} 個`}
            style={({ pressed }) => [styles.badgeBoard, pressed && { opacity: 0.85 }]}
          >
            <Showcase items={showcase} />
            {showcase.length > 0 && (
              <Text style={styles.boardNote}>
                展示中：
                {showcase.map((a) => a.title).join('、')}
              </Text>
            )}
            <BadgePreview items={preview} />
            <View style={styles.boardLink}>
              <Text style={styles.boardLinkText}>全部成就與展示</Text>
              <Icon name="chevron" size={16} color={palette.navy} />
            </View>
          </Pressable>

          <Text accessibilityRole="header" style={styles.sectionTitle}>
            里程碑
          </Text>
          <View style={styles.report}>
            {awards.data.milestones.map((m) => (
              <View key={m.id} style={{ gap: 6 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.sm }}>
                  <Text style={styles.msTitle}>{m.title}</Text>
                  <Text style={styles.msValue}>
                    {m.next ? `${count(m.value)} / ${count(m.next.target)}` : `${count(m.value)}・全數達成`}
                  </Text>
                </View>
                <ProgressBar
                  fraction={m.next ? Math.min(1, m.value / m.next.target) : 1}
                  label={milestoneText(m)}
                  tone={m.next ? 'corgi' : 'correct'}
                />
              </View>
            ))}
          </View>
        </>
      ) : null}
    </>
  );
}

function ScoreCell({
  value,
  label,
  color,
  icon,
  accuracy,
}: {
  value: string;
  label: string;
  color: string;
  icon: IconName;
  accuracy?: number | null;
}) {
  const styles = useStyles();
  return (
    <View style={styles.scoreCell} accessible accessibilityLabel={`${label} ${value}`}>
      <View style={styles.scoreLabel}>
        <Icon name={icon} size={15} color={color} />
        <Text style={styles.footText}>{label}</Text>
      </View>
      <Text style={[styles.scoreValue, { color }]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <View style={[styles.accuracyTrack, typeof accuracy !== 'number' && styles.accuracyHidden]}>
        {typeof accuracy === 'number' && (
          <View style={[styles.accuracyFill, { width: `${Math.max(0, Math.min(100, accuracy))}%` }]} />
        )}
      </View>
    </View>
  );
}

function ScopeRow({ s, label, sub }: { s: StatScopeView; label: string; sub: boolean }) {
  const styles = useStyles();
  const best =
    s.wins !== undefined
      ? `${s.wins} 勝 ${s.losses ?? 0} 敗`
      : s.bestLevels !== null
        ? `${s.bestLevels} 關${s.bestScore !== null ? `・${count(s.bestScore)}` : ''}`
        : s.bestStreak
          ? `連對 ${s.bestStreak}`
          : '—';
  return (
    <View
      style={styles.tr}
      accessible
      accessibilityLabel={`${label}，${s.games} 場，正確率 ${pctText(s.accuracyPct)}，最佳 ${best}`}
    >
      <Text style={[styles.td, styles.cName, sub && styles.tdSub]} numberOfLines={1}>
        {label}
      </Text>
      <Text style={[styles.tdNum, styles.cNum]} numberOfLines={1} adjustsFontSizeToFit>
        {count(s.games)}
      </Text>
      <Text style={[styles.tdNum, styles.cNum]} numberOfLines={1} adjustsFontSizeToFit>
        {pctText(s.accuracyPct)}
      </Text>
      <Text style={[styles.td, styles.cBest]} numberOfLines={1}>
        {best}
      </Text>
    </View>
  );
}

// Center each emblem on the corresponding plinth in the 900 × 450 stage art.
const PLINTH_CENTERS = [194 / 900, 450 / 900, 706 / 900];

export function Showcase({ items, slots = 3 }: { items: AchievementView[]; slots?: number }) {
  const [width, setWidth] = useState(0);
  const size = width * 0.18;
  return (
    <View
      style={{ width: '100%', aspectRatio: 2, overflow: 'hidden', borderRadius: 12, backgroundColor: '#10243D' }}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
    >
      <Image
        source={require('../../assets/p0/profile-achievement-showcase.webp')}
        style={StyleSheet.absoluteFill}
        contentFit="fill"
        accessible={false}
      />
      {width > 0 &&
        Array.from({ length: slots }, (_, i) => {
          const x = slots === 3 ? PLINTH_CENTERS[i]! : (i + 0.5) / slots;
          const item = items[i];
          return (
            <View
              key={i}
              accessible
              accessibilityLabel={item?.title ?? `展示位 ${i + 1}，空的`}
              style={{
                position: 'absolute',
                left: width * x - size / 2,
                top: width * 0.255 - size / 2,
                width: size,
                height: size,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {item ? (
                <Badge a={item} size={size} bare />
              ) : (
                <Text style={{ fontSize: 22, color: '#FFFFFF90' }}>＋</Text>
              )}
            </View>
          );
        })}
    </View>
  );
}

export const Badge = memo(function Badge({
  a,
  size = 56,
  bare,
}: {
  a: AchievementView;
  size?: number;
  bare?: boolean;
}) {
  const palette = usePalette();
  const styles = useStyles();
  const on = a.state === 'UNLOCKED';
  const RARITY_COLOR: Record<AchievementView['rarity'], string> = {
    common: palette.navy,
    rare: '#2563A6',
    epic: '#A13E6C',
    legendary: palette.gold,
  };
  const legend = legendBadges[a.id];
  const rim = RARITY_COLOR[a.rarity];
  const title = a.hidden && !on ? '隱藏成就' : a.title;
  const progress = a.progress && !on ? `${a.progress.value}/${a.progress.target}` : null;
  return (
    <View
      style={[styles.badge, bare && { flex: 0, width: size, height: size, alignSelf: 'center' }]}
      accessible={!bare}
      accessibilityLabel={`${title}，${RARITY_LABEL[a.rarity]}，${on ? '已解鎖' : progress ? `進度 ${progress}` : '未解鎖'}`}
    >
      <View
        style={[
          styles.badgeDisc,
          { width: size, height: size, borderRadius: size / 2, borderColor: on ? rim : palette.line },
          on ? { backgroundColor: 'transparent', borderWidth: 0 } : styles.badgeOff,
        ]}
      >
        {a.hidden && !on ? (
          <Icon name="sparkle" size={size * 0.46} color={palette.inkSoft} />
        ) : legend ? (
          <Image
            source={on ? legend.on : legend.off}
            contentFit="contain"
            accessible={false}
            style={{ width: size, height: size, opacity: on ? 1 : 0.5 }}
          />
        ) : ACHIEVEMENT_BADGE[a.category] ? (
          // one badge per category; a locked achievement shows the same badge in grayscale
          <Image
            source={
              on
                ? ACHIEVEMENT_BADGE[a.category]
                : (ACHIEVEMENT_BADGE_LOCKED[a.category] ?? ACHIEVEMENT_BADGE[a.category])
            }
            style={[{ width: size * 0.86, height: size * 0.86 }, !on && styles.badgeArtLocked]}
            contentFit="contain"
            accessible={false}
          />
        ) : (
          <Icon name={on ? 'medal' : 'lock'} size={size * 0.46} color={on ? rim : palette.inkSoft} />
        )}
      </View>
      {bare ? null : (
        <Text style={[styles.badgeTitle, !on && { color: palette.inkSoft }]} numberOfLines={2}>
          {title}
        </Text>
      )}
      {progress && !bare ? <Text style={styles.badgeProgress}>{progress}</Text> : null}
    </View>
  );
});

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    report: {
      backgroundColor: ink.panel,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: ink.seam,
      borderBottomWidth: 1 + lip.sm,
      padding: space.md,
      gap: space.md,
    },
    section: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: 3 },
    sectionTitle: { color: ink.ink, fontSize: font.title, fontFamily: DISPLAY_FONT },
    scoreboard: {
      minHeight: 94,
      aspectRatio: 1440 / 540,
      width: '100%',
      justifyContent: 'center',
      paddingHorizontal: 15,
      backgroundColor: ink.panelInset,
      borderRadius: radius.md,
      overflow: 'hidden',
    },
    scoreboardText: { maxWidth: '62%', paddingHorizontal: space.sm, gap: 3 },
    tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    scoreCell: {
      flexBasis: '29%',
      flexGrow: 1,
      minWidth: 75,
      minHeight: 89,
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 5,
      backgroundColor: ink.panelInset,
      borderRadius: radius.md,
      padding: space.sm,
      borderWidth: 1,
      borderColor: ink.seam,
    },
    scoreLabel: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 4 },
    scoreValue: {
      fontSize: 27,
      lineHeight: 33,
      includeFontPadding: false,
      fontFamily: DISPLAY_FONT,
      fontVariant: ['tabular-nums'],
    },
    accuracyHidden: { opacity: 0 },
    accuracyTrack: { alignSelf: 'stretch', height: 4, backgroundColor: ink.seam, borderRadius: 3, overflow: 'hidden' },
    accuracyFill: { height: '100%', backgroundColor: ink.ice },
    splitButton: {
      minHeight: 44,
      alignSelf: 'flex-end',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 6,
    },
    splitText: { color: ink.gold, fontWeight: '800' },
    table: { gap: 0 },
    tr: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 36,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: ink.seam,
      gap: space.xs,
    },
    th: { minHeight: 28 },
    thText: { color: ink.soft, fontSize: font.caption, fontWeight: '800', includeFontPadding: false },
    cName: { flex: 1.4, minWidth: 0 },
    cNum: { flex: 0.9, minWidth: 0, textAlign: 'right' },
    cBest: { flex: 1.3, minWidth: 0, textAlign: 'right' },
    td: { color: ink.ink, fontSize: font.small, fontWeight: '700', includeFontPadding: false },
    tdSub: { color: ink.soft, fontWeight: '500', paddingLeft: space.sm },
    tdNum: {
      color: ink.ink,
      fontSize: font.small,
      fontWeight: '800',
      includeFontPadding: false,
      fontVariant: ['tabular-nums'],
    },
    reportFoot: { gap: 2 },
    footText: { color: ink.soft, fontSize: font.small },
    count: { color: ink.soft, fontFamily: DISPLAY_FONT, fontSize: font.body },
    badgeBoard: {
      backgroundColor: palette.wainscot,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.wainscotDeep,
      borderBottomWidth: 1 + lip.sm,
      padding: space.md,
      gap: space.sm,
    },
    boardNote: { color: palette.wainscotDeep, fontSize: font.small, fontWeight: '700' },
    badges: { flexDirection: 'row', justifyContent: 'space-between', gap: space.xs },
    badge: { flex: 1, alignItems: 'center', gap: 4 },
    badgeDisc: { alignItems: 'center', justifyContent: 'center', borderWidth: 3 },
    badgeOff: { borderWidth: 0, backgroundColor: 'transparent', borderStyle: 'dashed' },
    badgeArtLocked: { opacity: 0.6 },
    badgeTitle: { color: palette.ink, fontSize: font.caption, fontWeight: '700', textAlign: 'center' },
    badgeProgress: { color: palette.inkSoft, fontSize: font.caption, fontFamily: DISPLAY_FONT },
    boardLink: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-end', gap: 2 },
    boardLinkText: { color: palette.navy, fontSize: font.small, fontWeight: '800' },
    msTitle: { color: ink.ink, fontSize: font.body, fontWeight: '700', flex: 1 },
    msValue: { color: ink.soft, fontSize: font.small, fontFamily: DISPLAY_FONT },
  }),
);
