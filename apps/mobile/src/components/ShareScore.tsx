import { DISPLAY_FONT } from '../theme';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Alert, Image, PixelRatio, Platform, Share, StyleSheet, Text, View } from 'react-native';
import { captureRef, releaseCapture } from 'react-native-view-shot';
import * as Sharing from 'expo-sharing';
import { cardCopy, type CardResult } from '../lib/stage.logic';
import { shareBackdrop } from '../lib/cosmetic-scenes.logic';
import { CosmeticAvatar } from './cosmetics';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { useCosmeticEquipment } from '../lib/cosmetics';
import { Button } from './ui';
import { ResultAction } from './ResultActions';
import { CutShape, LeanTag } from './block';
import { ARENA } from '../lib/battle-art';
import { CORGI_POSE } from '../lib/brand-art';
import { stageChrome as ink } from '../lib/stage-chrome';

const emptyLayers = { mascot: false, logo: false, arena: false, avatar: false, frame: false, theme: false };

export function ShareScore({ result, extra, title }: { result: CardResult; extra?: string; title?: string }) {
  const base = cardCopy(result);
  const outfit = useCosmeticEquipment().data;
  return (
    <StageShare
      copy={{ ...base, title: title ?? base.title, detail: [base.detail, extra].filter(Boolean).join('\n') }}
      outfit={outfit}
    />
  );
}
export function StageShare({
  copy,
  profile = false,
  outfit,
}: {
  copy: ReturnType<typeof cardCopy>;
  profile?: boolean;
  outfit?: EquipmentArt;
}) {
  const card = useRef<ComponentRef<typeof View>>(null);
  const [busy, setBusy] = useState(false);
  const [portrait, setPortrait] = useState<EquipmentArt | null>(null);
  const [layers, setLayers] = useState(emptyLayers);
  const sharing = useRef(false);
  const mounted = useRef(true);
  const preparation = useRef<((ready: boolean) => void) | null>(null);
  const background = shareBackdrop(profile, portrait ?? undefined);
  const baseReady = layers.mascot && layers.logo && layers.arena;
  const localReady = useRef(false);
  const drawingReady = baseReady && layers.avatar && layers.frame && (!background || layers.theme);
  useEffect(() => {
    localReady.current = baseReady;
    if (!drawingReady || !card.current) return;
    const id = requestAnimationFrame(() => preparation.current?.(true));
    return () => cancelAnimationFrame(id);
  }, [baseReady, drawingReady]);
  const settled = (key: keyof typeof layers) => setLayers((old) => (old[key] ? old : { ...old, [key]: true }));
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      preparation.current?.(false);
    };
  }, []);

  const mascot = (
    <Image
      source={CORGI_POSE.classicReady}
      resizeMode="contain"
      style={s.mascot}
      onLoad={() => settled('mascot')}
      fadeDuration={0}
    />
  );
  const message = profile
    ? [copy.title, copy.value, copy.unit, copy.detail].join('\n')
    : `考考你｜${copy.title}\n${copy.value} ${copy.unit} · ${copy.detail}\n換你挑戰！`;
  const share = async () => {
    if (sharing.current) return;
    sharing.current = true;
    setBusy(true);
    let uri: string | undefined;
    try {
      const imageShare = Platform.OS !== 'web' && (await Sharing.isAvailableAsync());
      if (!mounted.current) return;
      let canCapture = false;
      if (imageShare) {
        canCapture = await new Promise<boolean>((resolve) => {
          const resolveOnce = (available: boolean) => {
            clearTimeout(timeout);
            preparation.current = null;
            resolve(available);
          };
          // A slow CDN must not block a complete local card or force a text-only share.
          const timeout = setTimeout(() => resolveOnce(localReady.current), 3000);
          preparation.current = resolveOnce;
          setPortrait(outfit ?? {});
        });
      }
      if (!mounted.current) return;
      if (imageShare && canCapture && card.current) {
        // iOS renders at device scale. Android's native module accepts pixels.
        const scale = Platform.OS === 'ios' ? PixelRatio.get() : 1;
        uri = await captureRef(card, { format: 'png', width: 1080 / scale, height: 1920 / scale, result: 'tmpfile' });
        if (!mounted.current) return;
        await Sharing.shareAsync(uri, {
          mimeType: 'image/png',
          UTI: 'public.png',
          dialogTitle: profile ? '分享玩家名片' : '分享對局回顧',
        });
      } else await Share.share({ message });
    } catch {
      if (!mounted.current) return;
      Alert.alert('無法分享圖卡', '可以改用文字分享。', [
        { text: '取消', style: 'cancel' },
        { text: '分享文字', onPress: () => void Share.share({ message }).catch(() => Alert.alert('目前無法分享')) },
      ]);
    } finally {
      // A receiving Android app can open the URI after the chooser resolves.
      // Keep that temporary file until the native module's next cache cleanup.
      if (uri && Platform.OS !== 'android') releaseCapture(uri);
      sharing.current = false;
      if (mounted.current) {
        setBusy(false);
        setPortrait(null);
        localReady.current = false;
        setLayers(emptyLayers);
      }
    }
  };
  return (
    <View style={profile ? undefined : s.shareSlot}>
      {portrait && (
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={s.hidden}
        >
          <View ref={card} collapsable={false} style={s.card}>
            <Image
              source={ARENA}
              resizeMode="cover"
              onLoad={() => settled('arena')}
              style={StyleSheet.absoluteFill}
              fadeDuration={0}
            />
            {background && (
              <>
                <Image
                  source={{ uri: background }}
                  style={StyleSheet.absoluteFill}
                  resizeMode="cover"
                  fadeDuration={0}
                  onLoadEnd={() => settled('theme')}
                />
                <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(7,16,42,0.42)' }]} />
              </>
            )}
            <View style={s.top}>
              <Image
                source={require('../../assets/stage/wordmark-light.webp')}
                style={s.brand}
                onLoad={() => settled('logo')}
                fadeDuration={0}
                accessibilityLabel="考考你"
              />
              <LeanTag tone="gold" size={14} text={profile ? '玩家名片' : '對局回顧'} />
            </View>
            <View style={s.hero}>
              <CosmeticAvatar
                outfit={portrait}
                size={122}
                fallback={mascot}
                onAvatarSettled={() => settled('avatar')}
                onFrameSettled={() => settled('frame')}
              />
            </View>
            <View style={s.paper}>
              <CutShape size={{ w: 280, h: 224 }} tone="panel" gold cut={22} lip={7} />
              <Text allowFontScaling={false} numberOfLines={1} adjustsFontSizeToFit style={s.title}>
                {copy.title}
              </Text>
              <Text
                allowFontScaling={false}
                adjustsFontSizeToFit
                numberOfLines={1}
                style={[s.value, profile && s.profileValue]}
              >
                {copy.value}
              </Text>
              <Text allowFontScaling={false} style={s.unit}>
                {copy.unit}
              </Text>
              <View style={s.line} />
              <Text
                allowFontScaling={false}
                style={s.detail}
                numberOfLines={profile ? 5 : 3}
                adjustsFontSizeToFit
                minimumFontScale={0.65}
              >
                {copy.detail}
              </Text>
            </View>
            <View style={s.callPanel}>
              <CutShape size={{ w: 280, h: 50 }} tone="gold" cut={12} lip={5} />
              <Text allowFontScaling={false} style={s.call}>
                {profile ? '加我好友，下一局一起玩！' : '換你挑戰，能超越我嗎？'}
              </Text>
            </View>
          </View>
        </View>
      )}
      {profile ? (
        <Button
          label={profile ? '分享玩家名片與好友碼' : '分享這一局'}
          kind="quiet"
          busy={busy}
          onPress={() => void share()}
        />
      ) : (
        <ResultAction label="分享對局" busy={busy} onPress={() => void share()} />
      )}
    </View>
  );
}
const s = StyleSheet.create({
  shareSlot: { minWidth: 116, flexGrow: 1 },
  hidden: { position: 'absolute', opacity: 0, top: 0, left: 0 },
  card: {
    width: 324,
    height: 576,
    backgroundColor: ink.shell,
    paddingHorizontal: 22,
    paddingTop: 31,
    paddingBottom: 30,
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  top: { width: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brand: { width: 142, height: 48 },
  hero: { width: 280, height: 150, alignItems: 'center', justifyContent: 'center' },
  paper: {
    width: 280,
    height: 224,
    paddingHorizontal: 18,
    paddingTop: 13,
    paddingBottom: 19,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  title: { fontSize: 22, color: '#FFFFFF', fontFamily: DISPLAY_FONT },
  value: {
    fontSize: 61,
    width: '100%',
    textAlign: 'center',
    color: ink.gold,
    fontFamily: DISPLAY_FONT,
    letterSpacing: -2,
  },
  profileValue: { fontSize: 42, letterSpacing: 0 },
  unit: { fontSize: 17, color: '#FFFFFF', fontFamily: DISPLAY_FONT },
  line: { height: 3, width: 190, backgroundColor: ink.gold, marginVertical: 5 },
  detail: {
    width: '100%',
    textAlign: 'center',
    fontSize: 16,
    lineHeight: 19,
    color: '#FFFFFF',
    fontFamily: DISPLAY_FONT,
  },
  mascot: { width: 164, height: 150 },
  callPanel: { width: 280, height: 50, alignItems: 'center', justifyContent: 'center', paddingBottom: 5 },
  call: { fontSize: 16, color: '#4A2300', fontFamily: DISPLAY_FONT },
});
