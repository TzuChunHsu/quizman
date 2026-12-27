/**
 * After a purchase (Owner 2026-12-24): a page of its own says what was bought and shows it, 「確認」 closes the receipt,
 * and only then comes the question whether to wear it now.
 */
import { useEffect, useRef, useState } from 'react';
import { Animated, Modal, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { RANK_UP_BURST } from '../lib/brand-art';
import type { CosmeticArt, EquipmentArt } from '../lib/cosmetics.logic';
import type { Shop } from '../lib/shop-catalog-query';
import { DISPLAY_FONT } from '../theme';
import { ArenaStage } from './block';
import { ItemScene } from './item-scene';
import { useGameplayReduceMotion } from './play-feedback';
import { ItemArt, ITEM_TYPE } from './shop-card';
import { Button } from './ui';

export function PurchaseSuccess({
  item,
  art,
  cdn,
  outfit,
  name,
  onWear,
  onClose,
}: {
  item: Shop['items'][number];
  art?: CosmeticArt;
  cdn?: string;
  /** my look with this item on */
  outfit: EquipmentArt;
  name: string;
  onWear?: () => Promise<boolean>;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const reduce = useGameplayReduceMotion();
  const [step, setStep] = useState<'bought' | 'wear' | 'worn'>('bought');
  const [busy, setBusy] = useState(false);
  const land = useRef(new Animated.Value(reduce ? 1 : 0)).current;
  const spin = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduce) return;
    const a = Animated.spring(land, { toValue: 1, friction: 5, tension: 90, useNativeDriver: true });
    const b = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 16000, useNativeDriver: true }));
    a.start();
    b.start();
    return () => {
      a.stop();
      b.stop();
    };
  }, [land, reduce, spin]);
  const wear = async () => {
    if (!onWear) return;
    setBusy(true);
    try {
      if (await onWear()) setStep('worn');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal visible animationType={reduce ? 'none' : 'fade'} onRequestClose={onClose} statusBarTranslucent>
      <View style={s.page} accessibilityViewIsModal>
        <ArenaStage />
        <View style={[s.body, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 18 }]}>
          <Text style={s.title} accessibilityRole="header" accessibilityLiveRegion="polite">
            {step === 'bought' ? '購買成功' : step === 'wear' ? '現在穿上嗎？' : '穿好了！'}
          </Text>
          {step === 'bought' ? (
            <View style={s.stage}>
              <Animated.Image
                source={RANK_UP_BURST}
                resizeMode="contain"
                accessible={false}
                style={[
                  s.rays,
                  {
                    transform: [{ rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }],
                  },
                ]}
              />
              <Animated.View style={[s.item, { opacity: land, transform: [{ scale: land }] }]}>
                <ItemArt item={item} art={art} cdn={cdn} size={208} />
              </Animated.View>
            </View>
          ) : (
            <View style={{ flex: 1, justifyContent: 'center' }}>
              {item.type === 'bundle' ? (
                <View style={{ alignItems: 'center' }}>
                  <ItemArt item={item} cdn={cdn} size={208} />
                </View>
              ) : (
                <ItemScene slot={item.type} name={name} outfit={outfit} height={250} />
              )}
            </View>
          )}
          <View style={{ alignItems: 'center', gap: 2 }}>
            <Text style={s.name} numberOfLines={2}>
              {item.name}
            </Text>
            <Text style={s.note}>
              {step === 'worn' ? '已套用到你的衣櫃' : `${ITEM_TYPE[item.type] ?? '造型'}，已經放進衣櫃`}
            </Text>
          </View>
          <View style={s.keys}>
            {step === 'bought' ? (
              <Button label="確認" onPress={() => (onWear ? setStep('wear') : onClose())} />
            ) : step === 'wear' ? (
              <>
                <Button
                  label={item.type === 'bundle' ? '套用整組' : '現在穿上'}
                  busy={busy}
                  onPress={() => void wear()}
                />
                <Button label="之後再說" kind="quiet" onPress={onClose} />
              </>
            ) : (
              <Button label="回造型館" onPress={onClose} />
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#0B1B5E' },
  body: { flex: 1, paddingHorizontal: 18, gap: 14, width: '100%', maxWidth: 560, alignSelf: 'center' },
  title: {
    color: '#FFE27A',
    fontFamily: DISPLAY_FONT,
    fontSize: 44,
    lineHeight: 58,
    textAlign: 'center',
    textShadowColor: 'rgba(8, 12, 40, 0.75)',
    textShadowRadius: 3,
    textShadowOffset: { width: 0, height: 4 },
  },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  rays: { position: 'absolute', width: 420, height: 420, opacity: 0.8 },
  item: { alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  name: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 30, lineHeight: 40, textAlign: 'center' },
  note: { color: '#DCE6FF', fontFamily: DISPLAY_FONT, fontSize: 17, lineHeight: 24, textAlign: 'center' },
  keys: { gap: 8, minHeight: 114, justifyContent: 'flex-start' },
});
