import { stageChrome as ink } from '../lib/stage-chrome';
import { Image } from 'expo-image';
import { useMemo, useState, type ReactNode } from 'react';
import { Dimensions, Pressable, StyleSheet, Text, View } from 'react-native';
import { ARENA_MAIN, VS_STAGE } from '../lib/battle-art';
import { AVATAR_DEFAULT } from '../lib/brand-art';
import { packStickers, previewUri, spriteOf } from '../lib/cosmetic-scenes.logic';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { fittingScene, type FittingState } from '../lib/fitting-room';
import { DISPLAY_FONT } from '../theme';
import { BannerPreview } from './BannerPreview';
import { SceneBackdrop } from './cosmetic-scenes';
import { CosmeticAvatar, CosmeticNameplate, CosmeticTitleIcon, hasNameplate } from './cosmetics';
import { Icon } from './icons';
import { PlayerBanner } from './player-card';
import { PetPreview, TugOfWar } from './tug-of-war';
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
/** every scene has the same height, so switching category never moves the shelf below */
const SHORT = Dimensions.get('window').height < 720;
const STAGE = SHORT ? 172 : 244;
const fittingStage = require('../../assets/round2/wardrobe-fit-stage.webp');
const stickerDesk = require('../../assets/round2/wardrobe-sticker-stage.webp');
const fittingRival = require('../../assets/round2/wardrobe-match-rival.webp');

export function FittingRoomPreview({
  slot,
  itemName,
  name,
  outfit,
  state,
  loading,
  children,
}: {
  slot: string;
  itemName?: string;
  name: string;
  outfit: EquipmentArt;
  state: FittingState;
  loading: boolean;
  /** controls laid over the stage */
  children?: ReactNode;
}) {
  const scene = fittingScene(slot);
  const [replay, setReplay] = useState(0);
  const [emote, setEmote] = useState<string | null>(null);
  const [brokenArt, setBrokenArt] = useState<string | null>(null);
  const reduce = useGameplayReduceMotion();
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
      {scene === 'tug' ? (
        <View style={styles.tug}>
          <SceneBackdrop uri={fittingStage} scrim={0.3} />
          <TugOfWar
            mine={300}
            theirs={260}
            label={`${itemName ?? '柯基'}的拔河預覽`}
            heave
            height={SHORT ? 112 : 148}
            outfit={outfit}
          />
        </View>
      ) : scene === 'versus' ? (
        <BannerPreview
          outfit={outfit}
          uri={previewUri('vs_banner', outfit.vs_banner?.art, outfit.cdn)}
          name={name}
          opponentSource={fittingRival}
        />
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
        <View style={[styles.scene]}>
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
            <>
              <PlayerBanner nickname={name} outfit={outfit} faceSize={80} style={styles.tag} />
              {scene === 'identity' && !SHORT ? (
                <View style={styles.pet} pointerEvents="none">
                  <PetPreview outfit={outfit} size={92} />
                </View>
              ) : null}
            </>
          )}
        </View>
      )}
      <Text style={[styles.status, state === 'locked' && styles.lockedStatus]}>{loading ? '讀取中' : status}</Text>
      {children}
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
      {hasNameplate(plate?.art, outfit?.cdn, plate?.assetId) ? (
        <CosmeticNameplate
          assetId={plate?.assetId}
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
  studio: { height: STAGE, backgroundColor: f.panel, borderRadius: 18, overflow: 'hidden' },
  status: {
    position: 'absolute',
    left: 10,
    top: 10,
    color: '#0B2130',
    backgroundColor: f.aqua,
    fontFamily: DISPLAY_FONT,
    fontSize: 13,
    paddingHorizontal: 9,
    paddingVertical: 2,
    borderRadius: 9,
    overflow: 'hidden',
  },
  lockedStatus: { backgroundColor: f.brass },
  tug: { height: STAGE, justifyContent: 'center', paddingHorizontal: 10, paddingTop: 36 },
  tag: { width: '100%', minHeight: 104 },
  pet: { height: 78, justifyContent: 'flex-end' },
  scene: {
    minHeight: STAGE,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 10,
    paddingTop: 46,
  },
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
  caption: { fontSize: 14, color: f.sub },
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
  motion: { alignItems: 'center', overflow: 'hidden', paddingVertical: 6, minHeight: STAGE, justifyContent: 'center' },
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
    minHeight: STAGE,
    alignItems: 'center',
    alignContent: 'center',
    justifyContent: 'center',
    padding: 8,
    paddingTop: 44,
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
