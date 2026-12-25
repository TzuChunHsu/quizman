import { DISPLAY_FONT } from '../theme';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Alert, Image, PixelRatio, Platform, Share, StyleSheet, Text, View } from 'react-native';
import { captureRef, releaseCapture } from 'react-native-view-shot';
import * as Sharing from 'expo-sharing';
import { cardCopy, type CardResult } from '../lib/stage.logic';
import { CosmeticAvatar } from './cosmetics';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { Button } from './ui';
import { ResultAction } from './ResultActions';

export function ShareScore({ result, extra, title }: { result: CardResult; extra?: string; title?: string }) {
  const base = cardCopy(result);
  return (
    <StageShare
      copy={{ ...base, title: title ?? base.title, detail: [base.detail, extra].filter(Boolean).join('\n') }}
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
  const [ready, setReady] = useState(false);
  const [logoReady, setLogoReady] = useState(false);
  const [backgroundReady, loaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [prepareCard, setPrepareCard] = useState(false);
  const sharing = useRef(false);
  const mounted = useRef(true);
  const preparation = useRef<((ready: boolean) => void) | null>(null);
  const drawingReady = (ready || (profile && !!outfit)) && logoReady && backgroundReady;
  useEffect(() => {
    if (drawingReady && card.current) preparation.current?.(true);
  }, [drawingReady]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      preparation.current?.(false);
    };
  }, []);

  const mascot = (
    <Image
      source={require('../../assets/brand/mascot-256.png')}
      style={s.mascot}
      onLoad={() => setReady(true)}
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
      let canCapture = drawingReady;
      if (imageShare && !canCapture) {
        canCapture = await new Promise<boolean>((resolve) => {
          const resolveOnce = (available: boolean) => {
            clearTimeout(timeout);
            preparation.current = null;
            resolve(available);
          };
          const timeout = setTimeout(() => resolveOnce(false), 2200);
          preparation.current = resolveOnce;
          setPrepareCard(true);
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
      if (mounted.current) setBusy(false);
    }
  };
  return (
    <View style={profile ? undefined : s.shareSlot}>
      {prepareCard && (
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={s.hidden}
        >
          <View ref={card} collapsable={false} style={s.card}>
            <Image
              source={
                profile
                  ? require('../../assets/stage/share-player.webp')
                  : require('../../assets/stage/share-result.webp')
              }
              onLoad={() => loaded(true)}
              style={{ position: 'absolute', top: 0, left: 0, width: 324, height: 576 }}
              fadeDuration={0}
            />
            <View style={s.top}>
              <Image
                source={require('../../assets/stage/wordmark-light.webp')}
                style={s.brand}
                onLoad={() => setLogoReady(true)}
                fadeDuration={0}
                accessibilityLabel="考考你"
              />
              <Text allowFontScaling={false} style={s.tag}>
                {profile ? '玩家名片' : '對局回顧'}
              </Text>
            </View>
            <View style={[s.paper, !profile && s.resultPanel]}>
              <Text allowFontScaling={false} numberOfLines={1} adjustsFontSizeToFit style={s.title}>
                {copy.title}
              </Text>
              <Text allowFontScaling={false} adjustsFontSizeToFit numberOfLines={1} style={s.value}>
                {copy.value}
              </Text>
              <Text allowFontScaling={false} style={s.unit}>
                {copy.unit}
              </Text>
              <View style={[s.line, !profile && s.resultRule]} />
              <Text allowFontScaling={false} style={[s.detail, !profile && { lineHeight: 23 }]}>
                {copy.detail}
              </Text>
            </View>
            {profile ? <CosmeticAvatar outfit={outfit} size={106} fallback={mascot} /> : mascot}
            <Text allowFontScaling={false} style={s.call}>
              {profile ? '加我好友，下一局一起玩！' : '換你挑戰，能超越我嗎？'}
            </Text>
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
    backgroundColor: '#141824',
    paddingHorizontal: 32,
    paddingTop: 62,
    paddingBottom: 50,
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  top: { width: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brand: { width: 114, height: 38 },
  tag: { color: '#F6F4EF', fontSize: 15, fontFamily: DISPLAY_FONT, letterSpacing: 2 },
  paper: {
    width: '100%',
    backgroundColor: '#0A1C34B3',
    borderColor: '#CA9C53',
    borderWidth: 1,
    borderRadius: 22,
    padding: 14,
    alignItems: 'center',
    gap: 8,
  },
  resultPanel: { backgroundColor: '#0A1C34E6', borderTopWidth: 3, borderBottomWidth: 4, paddingVertical: 18 },
  resultRule: { height: 1, width: '88%', backgroundColor: '#CA9C53' },
  title: { fontSize: 20, color: '#FFE7AE', fontFamily: DISPLAY_FONT, letterSpacing: 3 },
  value: {
    fontSize: 58,
    width: '100%',
    textAlign: 'center',
    color: '#FFE4A2',
    fontFamily: DISPLAY_FONT,
    letterSpacing: -2,
  },
  unit: { fontSize: 17, color: '#D6EBF9', fontFamily: DISPLAY_FONT },
  line: { height: 3, width: 36, borderRadius: 2, backgroundColor: '#C8401F', marginVertical: 10 },
  detail: { textAlign: 'center', fontSize: 16, color: '#FFE4A2', fontFamily: DISPLAY_FONT },
  mascot: { width: 106, height: 106 },
  call: { fontSize: 16, textShadowColor: '#050C1B', textShadowRadius: 6, color: '#F6F4EF', fontFamily: DISPLAY_FONT },
});
