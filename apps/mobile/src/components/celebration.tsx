import { useState } from 'react';
import { useRouter } from 'expo-router';
import { Image } from 'expo-image';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { ACHIEVEMENT_BADGE } from '../lib/brand-art';
import { legendBadges } from '../lib/legend-badges';
import type { AchievementView, AwardsView } from '../lib/record.logic';
import { stageChrome } from '../lib/stage-chrome';
import { DISPLAY_FONT } from '../theme';
import { useGameplayReduceMotion } from './play-feedback';
import { LevelUpMoment } from './level-up';
import { useSession } from '../state/session';
import { ResultAction } from './ResultActions';

function authoredArt(a: AchievementView): number | undefined {
  if (Object.prototype.hasOwnProperty.call(legendBadges, a.id)) return legendBadges[a.id]?.on;
  if (Object.prototype.hasOwnProperty.call(ACHIEVEMENT_BADGE, a.category)) return ACHIEVEMENT_BADGE[a.category];
  return undefined;
}

/** The badge's own pixels are the first thing shown; reveal the decorative surround only after display. */
function UnlockStage({ source }: { source?: number }) {
  const [displayed, setDisplayed] = useState(false);
  return (
    <View style={styles.stage}>
      {displayed && (
        <Image
          source={require('../../assets/p0/achievement-unlock-burst.webp')}
          style={StyleSheet.absoluteFill}
          contentFit="contain"
          accessible={false}
        />
      )}
      {source !== undefined && (
        <Image
          source={source}
          style={styles.badge}
          onDisplay={() => setDisplayed(true)}
          contentFit="contain"
          accessible={false}
        />
      )}
    </View>
  );
}

/** Achievements first, then the level-up moment (level-up.tsx). */
export function Celebration({ ids }: { ids: string[] }) {
  const user = useSession((x) => x.me?.userId);
  const [closed, setClosed] = useState(false);
  const reduce = useGameplayReduceMotion();
  const router = useRouter();
  const achievements = ids.filter((id) => !id.startsWith('ms:'));
  const data = useQuery({
    queryKey: ['me', 'achievements'],
    queryFn: ({ signal }) => api<AwardsView>('/v1/me/achievements', { signal }),
    enabled: !closed && achievements.length > 0,
  });
  const unlocked = data.data?.achievements.filter((a) => achievements.includes(a.id) && a.state === 'UNLOCKED') ?? [];
  const art = unlocked.map(authoredArt).find((source) => source !== undefined);
  const close = () => setClosed(true);
  if (closed || !ids.length) return <LevelUpMoment user={user} />;
  if (achievements.length > 0 && !art && data.isFetching) return null;
  return (
    <Modal transparent animationType={reduce ? 'none' : 'fade'} onRequestClose={close}>
      <View style={styles.scrim}>
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.dialog}
          keyboardShouldPersistTaps="handled"
          accessibilityViewIsModal
        >
          <Text accessibilityRole="header" style={styles.title}>
            {achievements.length ? '解鎖成就' : '達成里程碑'}
          </Text>
          {art !== undefined && <UnlockStage key={art} source={art} />}
          {unlocked.length > 0 && <Text style={styles.label}>{unlocked.map((a) => a.title).join('、')}</Text>}
          {ids.length > achievements.length && (
            <Text style={styles.label}>達成 {ids.length - achievements.length} 個里程碑</Text>
          )}
          {!!ids.length && (
            <ResultAction
              primary
              label="查看成就"
              onPress={() => {
                close();
                router.push('/achievements');
              }}
            />
          )}
          <ResultAction label="繼續" onPress={close} />
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 22, backgroundColor: '#050914CF' },
  scroll: {
    width: '100%',
    maxWidth: 350,
    maxHeight: '88%',
    flexGrow: 0,
    borderRadius: 28,
    borderWidth: 3,
    borderColor: '#FFC93C',
    backgroundColor: '#1B2D4E',
  },
  dialog: { padding: 16, gap: 12 },
  title: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 26, textAlign: 'center' },
  stage: {
    width: '100%',
    height: 184,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 13,
    overflow: 'hidden',
  },
  badge: { width: 104, height: 104 },
  level: {
    color: stageChrome.ink,
    fontWeight: '800',
    fontSize: 22,
    textAlign: 'center',
    width: 54,
    transform: [{ translateY: 20 }],
  },
  label: { color: stageChrome.ink, textAlign: 'center', fontWeight: '800', fontSize: 17 },
});
