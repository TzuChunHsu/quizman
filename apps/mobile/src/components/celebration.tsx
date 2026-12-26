import { useState } from 'react';
import { useRouter } from 'expo-router';
import { Image } from 'expo-image';
import { Modal, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { AchievementView, AwardsView } from '../lib/record.logic';
import { stageChrome } from '../lib/stage-chrome';
import { DISPLAY_FONT } from '../theme';
import { CutPanel } from './block';
import { AchievementBadge } from './AchievementBadge';
import { RANK_UP_BURST } from '../lib/brand-art';
import { useGameplayReduceMotion } from './play-feedback';
import { LevelUpMoment } from './level-up';
import { useSession } from '../state/session';
import { ResultAction } from './ResultActions';

/** Several at once: the hardest one takes the stage. */
const RANK = ['common', 'rare', 'epic', 'legendary'];

/** The badge's own pixels are the first thing shown; reveal the decorative surround only after display. */
function UnlockStage({ a }: { a: AchievementView }) {
  const [displayed, setDisplayed] = useState(false);
  return (
    <View style={styles.stage}>
      {displayed && (
        <Image source={RANK_UP_BURST} style={StyleSheet.absoluteFill} contentFit="contain" accessible={false} />
      )}
      <AchievementBadge a={a} size={112} onDisplay={() => setDisplayed(true)} />
    </View>
  );
}

/** Achievements first, then the level-up moment (level-up.tsx). */
export function Celebration({ ids }: { ids: string[] }) {
  const user = useSession((x) => x.me?.userId);
  const [closed, setClosed] = useState(false);
  const reduce = useGameplayReduceMotion();
  const router = useRouter();
  // a milestone brings nothing to collect, so it stays on the player page and never stops the game
  const achievements = ids.filter((id) => !id.startsWith('ms:'));
  const selected = achievements.join(',');
  const path =
    '/v1/me/achievements?view=unlocked' + (selected.length <= 1600 ? '&ids=' + encodeURIComponent(selected) : '');
  const data = useQuery({
    queryKey: ['unlocked', user, path],
    queryFn: ({ signal }) => api<Pick<AwardsView, 'achievements'>>(path, { signal }),
    staleTime: 60_000,
    enabled: !closed && achievements.length > 0,
  });
  const unlocked = data.data?.achievements.filter((a) => achievements.includes(a.id) && a.state === 'UNLOCKED') ?? [];
  const best = unlocked.reduce<AchievementView | undefined>(
    (top, a) => (!top || RANK.indexOf(a.rarity) > RANK.indexOf(top.rarity) ? a : top),
    undefined,
  );
  const close = () => setClosed(true);
  if (closed || !achievements.length) return <LevelUpMoment user={user} />;
  if (!best && data.isFetching) return null;
  return (
    <Modal transparent animationType={reduce ? 'none' : 'fade'} onRequestClose={close}>
      <View style={styles.scrim}>
        <CutPanel gold style={styles.dialog}>
          <Text accessibilityRole="header" style={styles.title}>
            解鎖成就
          </Text>
          {best && <UnlockStage key={best.id} a={best} />}
          {unlocked.length > 0 && <Text style={styles.label}>{unlocked.map((a) => a.title).join('、')}</Text>}
          <ResultAction
            primary
            label="查看成就"
            onPress={() => {
              close();
              router.push('/achievements');
            }}
          />
          <ResultAction label="繼續" onPress={close} />
        </CutPanel>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 22, backgroundColor: '#050914CF' },
  dialog: { width: '100%', maxWidth: 350, paddingTop: 20, paddingHorizontal: 18, paddingBottom: 22, gap: 12 },
  title: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 26, textAlign: 'center' },
  stage: {
    width: '100%',
    height: 184,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { color: stageChrome.ink, textAlign: 'center', fontFamily: DISPLAY_FONT, fontSize: 17 },
});
