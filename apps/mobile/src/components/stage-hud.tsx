/**
 * The top of the page while a question is open (docs/DESIGN_SYSTEM.md §Battle): one picture from the edge of the screen
 * down to the clock, with the way out, the progress and whatever the mode keeps score with standing straight on it.
 */
import { Image } from 'expo-image';
import { memo, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SOLO } from '../lib/battle-art';
import type { SpeedZone } from '../lib/gameplay-feedback.logic';
import { stageTime } from '../lib/stage.logic';
import type { PublicQuestion } from '../lib/types';
import { DISPLAY_FONT } from '../theme';
import { useRemaining } from './QuestionView';
import { CloseButton } from './ui';

export function StageBand({
  onClose,
  closeLabel,
  progress,
  trailing,
  children,
  sceneBackground = false,
}: {
  onClose: () => void;
  closeLabel: string;
  progress?: ReactNode;
  trailing?: ReactNode;
  children?: ReactNode;
  /** A custom portrait scene already fills the screen behind this band. */
  sceneBackground?: boolean;
}) {
  const top = useSafeAreaInsets().top;
  return (
    <View style={{ paddingTop: top + 4, zIndex: 20 }}>
      {sceneBackground ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(8, 22, 82, 0.22)' }]} />
      ) : (
        <Image source={SOLO} style={StyleSheet.absoluteFill} contentFit="cover" transition={0} accessible={false} />
      )}
      <View style={s.row}>
        <CloseButton onPress={onClose} label={closeLabel} style={s.close} />
        <View style={{ flex: 1 }}>{progress}</View>
        {trailing}
      </View>
      {children}
    </View>
  );
}

export const CLOCK_HEIGHT = 34;
const TOP_ROW = 42;

/** The clock of the open question: gold that runs out from the right, with the seconds on it. */
export function QuestionCountdown({ question, zones }: { question: PublicQuestion; zones?: readonly SpeedZone[] }) {
  return (
    <View testID="gameplay-pinned-timer">
      <LiveClock key={question.questionId} deadline={question.deadlineAt} limitMs={question.limitMs} zones={zones} />
    </View>
  );
}

/** Its own 100 ms clock, so nothing else on the page is drawn again while it runs. */
const LiveClock = memo(function LiveClock({
  deadline,
  limitMs,
  zones,
}: {
  deadline: string | number;
  limitMs: number;
  zones?: readonly SpeedZone[];
}) {
  return <ClockBar remainingMs={useRemaining(deadline, true)} limitMs={limitMs} zones={zones} />;
});

/** Speed marks stand for elapsed time on the remaining-time track. */
export function ClockBar({
  remainingMs,
  limitMs,
  zones = [],
}: {
  remainingMs: number;
  limitMs: number;
  zones?: readonly SpeedZone[];
}) {
  const { fraction, seconds, urgent, max } = stageTime(remainingMs, limitMs);
  // drawn twice, on the dark track and on the gold, so the words read on both
  const active = remainingMs > 0 ? zones.find((zone) => limitMs - remainingMs < zone.elapsedMs) : undefined;
  const words = (color: string) => (
    <>
      <Text allowFontScaling={false} style={[s.seconds, { color }]}>
        {seconds} 秒
      </Text>
      {zones.length ? (
        <Text style={[s.bonus, { color, position: 'absolute', right: 14, top: 5 }]} allowFontScaling={false}>
          {active ? '搶快 +' + active.bonus : '搶快已結束'}
        </Text>
      ) : null}
    </>
  );
  return (
    <View
      style={s.clock}
      accessible
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max, now: seconds }}
      accessibilityLabel={`剩下 ${seconds} 秒${active ? '，搶快加 ' + active.bonus + ' 分' : ''}${zones.map((z) => `，${z.elapsedMs / 1000} 秒內加 ${z.bonus} 分`).join('')}`}
    >
      <View style={s.track}>
        <View style={StyleSheet.absoluteFill}>{words('#CEDAFF')}</View>
        <View style={[s.fill, { width: `${fraction * 100}%` }]}>
          <View style={[s.gold, urgent && s.urgent]} />
          {/* as wide as the track, not as the part that is left */}
          <View style={{ width: `${100 / Math.max(fraction, 0.001)}%`, height: '100%' }}>
            {words(urgent ? '#FFFFFF' : '#5A2B00')}
          </View>
        </View>
        {zones.map((zone) => (
          <View
            key={zone.elapsedMs}
            style={{
              position: 'absolute',
              bottom: 0,
              width: 2,
              height: 6,
              left: ((1 - zone.elapsedMs / limitMs) * 100 + '%') as `${number}%`,
              backgroundColor: '#80572D',
            }}
          />
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  // above the scoreboard: the sticker tray opens over it
  row: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 10, minHeight: TOP_ROW, zIndex: 5 },
  close: { width: 42, height: 38 },
  clock: { height: CLOCK_HEIGHT, paddingBottom: 5, backgroundColor: '#7F4905' },
  track: { flex: 1, backgroundColor: '#081652', overflow: 'hidden' },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, overflow: 'hidden' },
  gold: {
    position: 'absolute',
    left: -20,
    right: 5,
    top: 0,
    bottom: 0,
    backgroundColor: '#F5A91E',
    backgroundImage: 'linear-gradient(180deg, #FFF0B0 0%, #FFCF45 30%, #F5A91E 100%)',
    transform: [{ skewX: '-18deg' }],
  },
  urgent: {
    backgroundColor: '#D8243C',
    backgroundImage: 'linear-gradient(180deg, #FF8A78 0%, #F0505C 30%, #D8243C 100%)',
  },
  seconds: {
    position: 'absolute',
    left: 14,
    top: 1,
    fontFamily: DISPLAY_FONT,
    fontSize: 21,
    lineHeight: 27,
    fontVariant: ['tabular-nums'],
  },
  mark: { position: 'absolute', top: 0, bottom: 0, borderLeftWidth: 2, paddingLeft: 3, justifyContent: 'center' },
  bonus: { fontFamily: DISPLAY_FONT, fontSize: 13, lineHeight: 18 },
});
