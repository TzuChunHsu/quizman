/**
 * 1v1 battle stage pieces (art inventory 06 and 12-B): the VS intro shown during the server's pre-match countdown,
 * the Climax ribbon over a multiplied question, and the result ribbon on the certificate. Presentation only.
 */
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { AVATAR_DEFAULT } from '../lib/brand-art';
import { CLIMAX_BAR, RESULT_BANNER, VS_STAGE, VS_STAGE_SLOTS } from '../lib/battle-art';
import { countdownLeft, RESULT_VERDICT, type ResultOutcome } from '../lib/battle-stage.logic';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { multiplierLabel } from '../lib/campus.logic';
import { DISPLAY_FONT, font, space } from '../theme';
import { MotionSprite } from './MotionSprite';
import { useArenaMotion } from './ArenaMotion';
import { CosmeticAvatar } from './cosmetics';
import { GOLD, Pop } from './play-feedback';

export interface IntroPlayer {
  nickname: string;
  outfit?: EquipmentArt;
}

/**
 * Both players on the official VS banner, avatars in the banner's fixed slots, with the countdown under it. Runs in
 * the COUNTDOWN phase before question 1, so it never takes answer time.
 */
export function MatchIntro({
  me,
  rival,
  caption,
  countdownMs = 3000,
  arrivalAt,
}: {
  me: IntroPlayer;
  rival: IntroPlayer;
  caption: string;
  countdownMs?: number;
  arrivalAt?: number;
}) {
  const motion = useArenaMotion();
  const [width, setWidth] = useState(0);
  const [startedAt] = useState(() => Date.now());
  const slide = useRef(new Animated.Value(1)).current;
  const didAnimate = useRef(false);
  useEffect(() => {
    if (!motion || width === 0) {
      slide.setValue(1);
      return;
    }
    if (didAnimate.current) {
      slide.setValue(1);
      return;
    }
    didAnimate.current = true;
    slide.setValue(0);
    const intro = Animated.spring(slide, {
      toValue: 1,
      useNativeDriver: true,
      isInteraction: false,
      friction: 7,
      tension: 60,
    });
    intro.start();
    return () => intro.stop();
  }, [motion, slide, width]);
  // slots scale with the banner: centres at 17.5% and 82.5% of the width, diameter 25% of the width
  const scale = width / VS_STAGE_SLOTS.width;
  const avatar = Math.round(VS_STAGE_SLOTS.radius * 2 * scale * 0.78);
  const slotStyle = (x: number) => ({
    position: 'absolute' as const,
    left: x * scale - avatar / 2,
    top: VS_STAGE_SLOTS.centreY * scale - avatar / 2,
  });
  const fromSide = (dir: 1 | -1) => ({
    transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [dir * width * 0.4, 0] }) }],
    opacity: slide,
  });
  const face = (p: IntroPlayer, mine: boolean) => (
    <View style={[styles.face, { width: avatar, height: avatar, borderRadius: avatar / 2 }, !mine && styles.faceRival]}>
      <CosmeticAvatar
        size={avatar - 8}
        use="match"
        outfit={p.outfit}
        fallback={
          <Image
            source={AVATAR_DEFAULT}
            style={{ width: avatar - 8, height: avatar - 8 }}
            contentFit="cover"
            accessible={false}
          />
        }
      />
    </View>
  );
  return (
    <View style={styles.intro} accessibilityLabel={`${me.nickname} 對 ${rival.nickname}`}>
      {arrivalAt === undefined ? (
        <Text style={styles.caption}>{caption}</Text>
      ) : (
        <View style={styles.arrival}>
          <MotionSprite kind="queue" size={54} play startAt={arrivalAt} />
          <Text style={styles.caption}>{caption}</Text>
        </View>
      )}
      <View style={styles.banner} onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}>
        <Image source={VS_STAGE} style={StyleSheet.absoluteFill} contentFit="cover" accessible={false} />
        {width > 0 ? (
          <>
            <Animated.View style={[slotStyle(VS_STAGE_SLOTS.left), fromSide(-1)]}>{face(me, true)}</Animated.View>
            <Animated.View style={[slotStyle(VS_STAGE_SLOTS.right), fromSide(1)]}>{face(rival, false)}</Animated.View>
            <Animated.Text style={[styles.vs, { opacity: slide, transform: [{ scale: slide }] }]}>VS</Animated.Text>
          </>
        ) : null}
      </View>
      <View style={styles.names}>
        <Text style={[styles.name, styles.nameMine]} numberOfLines={1}>
          {me.nickname}
        </Text>
        <Text style={[styles.name, styles.nameRival]} numberOfLines={1}>
          {rival.nickname}
        </Text>
      </View>
      <IntroCount startedAt={startedAt} countdownMs={countdownMs} motion={motion} />
      <Text style={styles.ready}>準備搶答！</Text>
    </View>
  );
}

function IntroCount({ startedAt, countdownMs, motion }: { startedAt: number; countdownMs: number; motion: boolean }) {
  const [left, setLeft] = useState(() => countdownLeft(startedAt, Date.now(), countdownMs));
  useEffect(() => {
    const timer = setInterval(() => {
      const seconds = countdownLeft(startedAt, Date.now(), countdownMs);
      setLeft(seconds);
      if (seconds <= 1) clearInterval(timer);
    }, 150);
    return () => clearInterval(timer);
  }, [startedAt, countdownMs]);
  return (
    <View style={styles.countSlot} accessibilityLiveRegion="polite" accessibilityLabel={`${left} 秒後開始`}>
      <View style={styles.countLamps} pointerEvents="none" accessibilityElementsHidden>
        {[1, 2, 3].map((number) => (
          <View key={number} style={[styles.lamp, left <= number && styles.lampOn]} />
        ))}
      </View>
      <Pop event={motion ? left : undefined}>
        <Text style={styles.count}>{left}</Text>
      </Pop>
    </View>
  );
}

/** The flame bar over a Climax question (×1.5 gold, ×2 fire). Nothing on a normal question. */
export function ClimaxRibbon({ tenths }: { tenths: number }) {
  const label = multiplierLabel(tenths);
  if (tenths <= 10 || !label) return null;
  return (
    <View style={styles.climax} accessible accessibilityLabel={`高潮題，分數 ${label}`}>
      <Image
        source={tenths >= 20 ? CLIMAX_BAR.x20 : CLIMAX_BAR.x15}
        style={StyleSheet.absoluteFill}
        contentFit="contain"
        accessible={false}
      />
      <Text style={styles.climaxText}>高潮題 分數 {label}</Text>
    </View>
  );
}

/** The verdict ribbon at the top of a finished 1v1 match. */
export function ResultBanner({ outcome }: { outcome: ResultOutcome }) {
  const motion = useArenaMotion();
  return (
    <Pop event={motion ? outcome : undefined} style={styles.resultWrap}>
      <View style={styles.result} accessible accessibilityRole="header" accessibilityLabel={RESULT_VERDICT[outcome]}>
        <Image
          source={RESULT_BANNER[outcome]}
          style={StyleSheet.absoluteFill}
          contentFit="contain"
          accessible={false}
        />
        <Text style={[styles.resultText, outcome === 'win' && styles.resultWin]}>{RESULT_VERDICT[outcome]}</Text>
      </View>
    </Pop>
  );
}

const styles = StyleSheet.create({
  intro: { flex: 1, justifyContent: 'center', gap: space.md, paddingVertical: space.xl },
  arrival: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
  caption: { color: GOLD, fontFamily: DISPLAY_FONT, fontSize: font.lead, textAlign: 'center', letterSpacing: 2 },
  banner: {
    width: '100%',
    aspectRatio: VS_STAGE_SLOTS.width / VS_STAGE_SLOTS.height,
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: 'rgba(245,196,81,0.6)',
  },
  face: {
    borderWidth: 4,
    borderColor: GOLD,
    backgroundColor: '#FFF7E8',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  faceRival: { borderColor: '#C9D7EC' },
  vs: {
    position: 'absolute',
    alignSelf: 'center',
    top: '30%',
    color: '#FFFFFF',
    fontFamily: DISPLAY_FONT,
    fontSize: 40,
    textShadowColor: 'rgba(0,0,0,0.6)',
    textShadowRadius: 8,
    textShadowOffset: { width: 0, height: 2 },
  },
  names: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md },
  name: { flex: 1, color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: font.lead },
  nameMine: { textAlign: 'left', color: '#FFB4AA' },
  nameRival: { textAlign: 'right', color: '#BFD2F5' },
  countSlot: { gap: 0, marginTop: space.lg },
  countLamps: { flexDirection: 'row', justifyContent: 'center', gap: 12 },
  lamp: { width: 28, height: 4, borderRadius: 2, backgroundColor: '#384B64' },
  lampOn: { backgroundColor: GOLD },
  resultWrap: { alignItems: 'center' },
  count: {
    color: GOLD,
    fontFamily: DISPLAY_FONT,
    fontSize: font.mega + 16,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  ready: { color: '#E8ECF5', fontSize: font.body, textAlign: 'center', fontWeight: '700' },
  climax: {
    width: 300,
    maxWidth: '100%',
    aspectRatio: 5,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
  },
  climaxText: {
    color: '#271D0A',
    fontWeight: '900',
    fontSize: font.small,
    letterSpacing: 1,
    textShadowColor: 'rgba(255,240,190,0.9)',
    textShadowRadius: 4,
  },
  result: { width: '78%', aspectRatio: 720 / 270, alignSelf: 'center', alignItems: 'center', justifyContent: 'center' },
  resultText: {
    color: '#FFFFFF',
    fontFamily: DISPLAY_FONT,
    fontSize: font.hero,
    marginTop: '4%',
    textShadowColor: 'rgba(0,0,0,0.45)',
    textShadowRadius: 4,
    textShadowOffset: { width: 0, height: 2 },
  },
  resultWin: { color: '#FFF4CF' },
});
