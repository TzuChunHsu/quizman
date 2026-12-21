import { stageChrome as ink } from '../lib/stage-chrome';
import { Image } from 'expo-image';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ARENA_MAIN, VS_STAGE } from '../lib/battle-art';
import { AVATAR_DEFAULT } from '../lib/brand-art';
import { useHomeThemes } from '../lib/cosmetics';
import { packStickers, previewUri, spriteOf } from '../lib/cosmetic-scenes.logic';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { homeThemePalette } from '../lib/theme.logic';
import { fittingScene, type FittingState } from '../lib/fitting-room';
import { DISPLAY_FONT, HomePaletteContext, useScheme } from '../theme';
import { BannerPreview } from './BannerPreview';
import { SceneBackdrop } from './cosmetic-scenes';
import { CosmeticAvatar, CosmeticNameplate, CosmeticTitleIcon, hasNameplate } from './cosmetics';
import { Icon } from './icons';
import { Hero } from './lobby';
import { PlaySprite, useGameplayReduceMotion } from './play-feedback';

export const fittingColors = {
  floor: ink.shell,
  panel: ink.panel,
  raised: '#203049',
  rim: ink.seam,
  brass: ink.gold,
  darkBrass: 'rgba(229, 196, 131, 0.35)',
  text: ink.ink,
  sub: ink.soft,
  aqua: ink.ice,
};

const f = fittingColors;
const fittingStage = require('../../assets/round2/wardrobe-fit-stage.webp');
const stickerDesk = require('../../assets/round2/wardrobe-sticker-stage.webp');
const fittingRival = require('../../assets/round2/wardrobe-match-rival.webp');

export function FittingRoomPreview({
  slot,
  label,
  itemName,
  name,
  outfit,
  state,
  loading,
  onReset,
}: {
  slot: string;
  label: string;
  itemName?: string;
  name: string;
  outfit: EquipmentArt;
  state: FittingState;
  loading: boolean;
  onReset?: () => void;
}) {
  const scene = fittingScene(slot);
  const [replay, setReplay] = useState(0);
  const [emote, setEmote] = useState<string | null>(null);
  const [brokenArt, setBrokenArt] = useState<string | null>(null);
  const themes = useHomeThemes();
  const reduce = useGameplayReduceMotion();
  const scheme = useScheme();
  const selection = themes.data?.enabled
    ? themes.data.themes.find((t) => !!t.assetId && t.assetId === outfit.home_theme?.assetId)
    : undefined;
  const colors = selection
    ? homeThemePalette(selection.manifest.fallback_theme_id, selection.manifest.color_tokens)
    : null;
  const effect = useMemo(() => {
    if (scene === 'answer') return spriteOf('answer_effect', outfit.answer_effect, outfit.cdn);
    return scene === 'victory' ? spriteOf('victory_animation', outfit.victory_animation, outfit.cdn) : null;
  }, [scene, outfit.answer_effect, outfit.victory_animation, outfit.cdn]);
  const stickers = scene === 'stickers' ? packStickers(outfit.emote_pack, outfit.cdn) : {};
  const stickerIds = Object.keys(stickers);
  const activeStickerId = emote && stickers[emote] ? emote : stickerIds[0];
  const activeSticker = activeStickerId ? stickers[activeStickerId] : undefined;
  const background =
    scene === 'profile'
      ? previewUri('profile_background', outfit.profile_background?.art, outfit.cdn)
      : scene === 'battle'
        ? previewUri('battle_background', outfit.battle_background?.art, outfit.cdn)
        : null;
  const usesFittingStage = scene === 'identity' || (scene === 'profile' && !background);
  const status = { equipped: '穿著中', locked: '僅供試穿', preview: '試穿中', default: '預設' }[state];

  return (
    <View style={styles.studio}>
      <View style={styles.marquee}>
        <View style={styles.marqueeTitle}>
          <View style={styles.liveDot} />
          <Text style={styles.marqueeText}>後台試裝</Text>
        </View>
        <Text style={[styles.status, state === 'locked' && styles.lockedStatus]}>{status}</Text>
      </View>
      {scene === 'versus' ? (
        <BannerPreview
          outfit={outfit}
          uri={previewUri('vs_banner', outfit.vs_banner?.art, outfit.cdn)}
          name={name}
          opponentSource={fittingRival}
        />
      ) : scene === 'home' ? (
        <HomePaletteContext.Provider value={colors}>
          <View style={[styles.home, { backgroundColor: colors?.floor ?? f.floor }]}>
            <Hero
              night={selection ? selection.manifest.fallback_theme_id === 'minimal-dark' : scheme === 'dark'}
              preview
            />
            {outfit.home_theme && !selection && (
              <Text style={styles.fallbackNote}>這個主題的素材尚未載入，先顯示預設首頁。</Text>
            )}
          </View>
        </HomePaletteContext.Provider>
      ) : scene === 'answer' || scene === 'victory' ? (
        <View style={styles.motion}>
          <SceneBackdrop uri={ARENA_MAIN} scrim={0.55} />
          <Text style={styles.sceneLabel}>{scene === 'answer' ? '答對！' : '勝利時刻'}</Text>
          {outfit[scene === 'answer' ? 'answer_effect' : 'victory_animation'] && !effect && (
            <Text style={styles.fallbackNote}>專屬動畫尚未載入，先顯示預設特效。</Text>
          )}
          <PlaySprite
            key={`${effect?.sheet ?? scene}:${replay}`}
            kind={scene === 'answer' ? 'spark' : 'victory'}
            size={124}
            custom={effect}
            holdStill
          />
          {!reduce && (
            <Pressable accessibilityRole="button" style={styles.replay} onPress={() => setReplay((n) => n + 1)}>
              <Icon name="play" size={17} color={f.brass} />
              <Text style={styles.replayText}>重播預覽</Text>
            </Pressable>
          )}
        </View>
      ) : scene === 'stickers' ? (
        <View style={styles.stickerStage}>
          <SceneBackdrop uri={stickerDesk} scrim={0.24} />
          <Identity outfit={outfit} name={name} size={52} />
          <View style={styles.stickerMoment}>
            {activeSticker && brokenArt !== activeSticker.uri ? (
              <Image
                source={{ uri: activeSticker.uri, cacheKey: activeSticker.uri }}
                style={styles.stickerPicture}
                contentFit="contain"
                onError={() => setBrokenArt(activeSticker.uri)}
              />
            ) : (
              <Icon name="chat" color={f.brass} size={42} />
            )}
            <Text style={styles.caption}>
              {activeSticker?.label ?? (outfit.emote_pack ? '表情素材尚未載入' : '預設對戰表情')}
            </Text>
          </View>
          {stickerIds.length > 1 && (
            <View style={styles.stickerPicker}>
              {stickerIds.map((id) => {
                const item = stickers[id]!;
                return (
                  <Pressable
                    key={id}
                    accessibilityRole="button"
                    accessibilityLabel={`預覽${item.label}`}
                    accessibilityState={{ selected: activeStickerId === id }}
                    style={[styles.stickerButton, activeStickerId === id && styles.stickerActive]}
                    onPress={() => {
                      setEmote(id);
                      setBrokenArt(null);
                    }}
                  >
                    <Image
                      source={{ uri: item.uri, cacheKey: item.uri }}
                      style={styles.stickerMini}
                      contentFit="contain"
                      accessible={false}
                    />
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>
      ) : (
        <View style={[styles.scene, usesFittingStage && styles.fittingStage]}>
          <SceneBackdrop uri={background ?? (scene === 'battle' ? VS_STAGE : fittingStage)} scrim={0.22} />
          {!usesFittingStage && <View style={styles.footlight} pointerEvents="none" />}
          {scene === 'battle' ? (
            <View style={styles.match}>
              <View style={styles.lineup}>
                <Identity outfit={outfit} name={name} size={46} />
                <Text style={styles.versus}>VS</Text>
                <Identity name="柯基隊長" rival size={46} />
              </View>
              <View style={styles.question}>
                <Text style={styles.caption}>對戰畫面預覽</Text>
                <Text style={styles.questionText}>下一題，準備搶答</Text>
              </View>
            </View>
          ) : (
            <Identity outfit={outfit} name={name} size={scene === 'profile' ? 66 : 80} />
          )}
        </View>
      )}
      <View style={styles.info}>
        <View style={styles.detail}>
          <Text style={styles.caption}>{label}</Text>
          <Text style={styles.itemName} numberOfLines={2}>
            {itemName ?? '預設造型'}
          </Text>
          {loading && (
            <Text accessibilityLiveRegion="polite" style={styles.caption}>
              讀取完整素材…
            </Text>
          )}
        </View>
        {onReset && (
          <Pressable accessibilityRole="button" style={styles.replay} onPress={onReset}>
            <Icon name="refresh" size={17} color={f.brass} />
            <Text style={styles.replayText}>還原</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

function Identity({
  outfit,
  name,
  size,
  rival,
}: {
  outfit?: EquipmentArt;
  name: string;
  size: number;
  rival?: boolean;
}) {
  const plate = outfit?.nameplate;
  const title = outfit?.title;
  return (
    <View style={styles.identity}>
      <CosmeticAvatar
        size={size}
        outfit={outfit}
        fallback={
          <Image
            source={rival ? fittingRival : AVATAR_DEFAULT}
            style={{ width: size, height: size, borderRadius: size / 2 }}
            contentFit={rival ? 'contain' : 'cover'}
            accessible={false}
          />
        }
      />
      {hasNameplate(plate?.art, outfit?.cdn) ? (
        <CosmeticNameplate
          art={plate?.art}
          cdn={outfit?.cdn}
          name={name}
          title={title?.name}
          titleIcon={<CosmeticTitleIcon slot={title} cdn={outfit?.cdn} size={12} />}
        />
      ) : (
        <View style={styles.namePlate}>
          <Text style={styles.person} numberOfLines={1}>
            {name}
          </Text>
          {title?.name && (
            <View style={styles.titleRow}>
              <CosmeticTitleIcon slot={title} cdn={outfit?.cdn} size={14} />
              <Text style={styles.caption} numberOfLines={1}>
                {title.name}
              </Text>
            </View>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  studio: { borderWidth: 1, borderColor: f.darkBrass, backgroundColor: f.panel, borderRadius: 18, overflow: 'hidden' },
  marquee: {
    minHeight: 47,
    paddingHorizontal: 14,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#0D182B',
  },
  marqueeTitle: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  liveDot: { width: 7, height: 7, borderRadius: 7, backgroundColor: f.brass },
  marqueeText: { color: f.brass, fontSize: 15, fontWeight: '800', letterSpacing: 1 },
  status: { color: f.aqua, fontSize: 14, fontWeight: '700' },
  lockedStatus: { color: f.brass },
  scene: { minHeight: 153, overflow: 'hidden', justifyContent: 'center', alignItems: 'center', padding: 12 },
  fittingStage: { minHeight: 168 },
  footlight: {
    position: 'absolute',
    bottom: 11,
    width: '78%',
    height: 28,
    borderWidth: 1,
    borderRadius: 90,
    borderColor: '#E7AA6457',
    backgroundColor: '#AD7B271F',
  },
  info: {
    borderTopWidth: 1,
    borderTopColor: f.darkBrass,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  detail: { flex: 1, gap: 2 },
  caption: { fontSize: 14, color: f.sub },
  itemName: { color: f.text, fontSize: 18, fontFamily: DISPLAY_FONT },
  identity: { alignItems: 'center', gap: 6, maxWidth: '100%', flexShrink: 1 },
  namePlate: {
    alignItems: 'center',
    gap: 2,
    backgroundColor: '#091527',
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 6,
    maxWidth: '100%',
  },
  person: { color: f.text, fontWeight: '800', fontSize: 15, textAlign: 'center' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '100%' },
  match: { width: '100%', gap: 8 },
  lineup: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', gap: 5 },
  versus: {
    color: f.brass,
    fontFamily: DISPLAY_FONT,
    fontSize: 24,
    backgroundColor: '#0B1524',
    paddingHorizontal: 7,
    borderRadius: 4,
  },
  question: {
    alignItems: 'center',
    alignSelf: 'center',
    padding: 6,
    paddingHorizontal: 20,
    borderRadius: 6,
    backgroundColor: '#111D31',
    borderWidth: 1,
    borderColor: f.rim,
  },
  questionText: { color: f.text, fontSize: 15, fontWeight: '700' },
  motion: { alignItems: 'center', overflow: 'hidden', paddingVertical: 6, minHeight: 154 },
  sceneLabel: {
    color: f.brass,
    fontFamily: DISPLAY_FONT,
    fontSize: 21,
    alignSelf: 'center',
    paddingHorizontal: 12,
    borderRadius: 4,
    backgroundColor: '#091527',
  },
  replay: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: 9,
    gap: 5,
    backgroundColor: '#15253B',
    borderRadius: 8,
  },
  replayText: { color: f.brass, fontSize: 14, fontWeight: '700' },
  home: { padding: 7, overflow: 'hidden' },
  fallbackNote: {
    color: f.sub,
    backgroundColor: '#111D31',
    fontSize: 14,
    padding: 5,
    borderRadius: 4,
    textAlign: 'center',
  },
  stickerStage: {
    minHeight: 142,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 8,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    backgroundColor: '#111D31',
  },
  stickerMoment: {
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 85,
    minHeight: 80,
    borderRadius: 10,
    backgroundColor: '#1E304A',
    padding: 5,
  },
  stickerPicture: { width: 53, height: 53 },
  stickerPicker: { width: '100%', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 4 },
  stickerButton: {
    width: 44,
    height: 44,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderColor: f.rim,
    borderWidth: 1,
  },
  stickerActive: { borderColor: f.brass, backgroundColor: '#62492C' },
  stickerMini: { width: 28, height: 28 },
});
