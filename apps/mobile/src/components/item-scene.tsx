/**
 * A look item shown as it appears in the game. Every scene is built from the parts the game itself uses (the score
 * band, the question page, the VS page, the result, the room), so a preview can never look better or worse than the
 * real thing. `ItemScene` is the small one inside the shop and the wardrobe; `ItemShowcase` is the whole screen behind
 * the 「看實際畫面」 key.
 */
import { Image } from 'expo-image';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CLASH, STAGE_DEFAULT } from '../lib/battle-art';
import { serverClock } from '../lib/api';
import { OutfitPreview } from '../lib/cosmetics';
import {
  previewUri,
  spriteOf,
  STICKER_SLOTS,
  stickerTray,
  type SpriteType,
  type StickerSlot,
} from '../lib/cosmetic-scenes.logic';
import type { EquipmentArt } from '../lib/cosmetics.logic';
import { GOLD_LIP, stageChrome as ink } from '../lib/stage-chrome';
import type { PublicQuestion } from '../lib/types';
import { useSession } from '../state/session';
import { DISPLAY_FONT } from '../theme';
import { MatchIntro, ResultBanner, VersusStrip } from './battle-stage';
import { ArenaStage, CutPanel, LeanTabs, LeanTag } from './block';
import { SceneBackdrop, useEquippedScene } from './cosmetic-scenes';
import { MatchProgress, ScoreStrip, stickers, stickerSource, type MatchSticker } from './match';
import { PlaySprite } from './play-feedback';
import { PlayerBanner } from './player-card';
import { QuestionView } from './QuestionView';
import { ClockBar, StageBand } from './stage-hud';
import { StageViewport } from './StageViewport';
import { Button, CloseButton } from './ui';

const RIVAL = { userId: 'preview-rival', nickname: '柯基隊長' };

/** The six stickers as this outfit draws them. */
function useStickers(outfit: EquipmentArt) {
  const pack = stickerTray(outfit.emote_pack, outfit.cdn);
  return STICKER_SLOTS.map((id) => ({
    id,
    label: pack[id]?.label ?? stickers[id].title,
    source: stickerSource(id, pack),
  }));
}

const seat = (userId: string, nickname: string, total: number) => ({
  userId,
  nickname,
  total,
  ready: true,
  connected: true,
});

/** The score band of a duel with this outfit on my side. */
function Band({
  name,
  outfit,
  sticker,
  tugHeight,
  pull = 0,
}: {
  name: string;
  outfit: EquipmentArt;
  sticker?: MatchSticker | null;
  tugHeight?: number;
  /** changes to pull the rope again */
  pull?: number;
}) {
  return (
    <ScoreStrip
      players={[seat('me', name, 320), seat(RIVAL.userId, RIVAL.nickname, 240)]}
      meId="me"
      outfit={outfit}
      answered={new Set()}
      revealed={false}
      question={pull}
      tugHeight={tugHeight}
      sticker={sticker}
      impact={pull ? { key: `preview:${pull}`, side: 'self' } : null}
    />
  );
}

export function StickerTray({
  outfit,
  chosen,
  onPick,
}: {
  outfit: EquipmentArt;
  chosen?: StickerSlot;
  onPick: (id: StickerSlot) => void;
}) {
  const six = useStickers(outfit);
  return (
    <View style={s.tray}>
      {six.map((x) => (
        <Pressable
          key={x.id}
          accessibilityRole="button"
          accessibilityLabel={`傳出${x.label}`}
          accessibilityState={{ selected: chosen === x.id }}
          onPress={() => onPick(x.id)}
          style={({ pressed }) => [s.trayKey, chosen === x.id && s.trayOn, pressed && { transform: [{ scale: 0.92 }] }]}
        >
          <Image source={x.source} style={s.trayArt} contentFit="contain" transition={0} accessible={false} />
        </Pressable>
      ))}
    </View>
  );
}

/** One real scene in a box: what the item changes, and nothing else. */
export function ItemScene({
  slot,
  name,
  outfit,
  height = 214,
  loading,
}: {
  slot: string;
  name: string;
  outfit: EquipmentArt;
  height?: number;
  /** the item's own pictures are still on their way */
  loading?: boolean;
}) {
  const [run, setRun] = useState(0);
  const [width, setWidth] = useState(0);
  const [sticker, setSticker] = useState<MatchSticker>({ userId: 'me', id: 'clap', sequence: 0 });
  const effect = slot === 'answer_effect' || slot === 'victory_animation' ? (slot as SpriteType) : null;
  const custom = effect ? spriteOf(effect, outfit[effect], outfit.cdn) : null;
  // an effect of its own never starts as the standard one: it waits for its pictures
  const waits = !!effect && !!outfit[effect] && !custom && !!loading;
  let scene: ReactNode;
  if (slot === 'vs_banner') {
    const uri = previewUri('vs_banner', outfit.vs_banner?.art, outfit.cdn);
    scene = (
      <View
        style={{ height, justifyContent: 'center' }}
        onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}
      >
        <Image source={CLASH} style={StyleSheet.absoluteFill} contentFit="cover" accessible={false} />
        {uri ? <VersusStrip uri={uri} width={width} left={outfit} /> : <Text style={s.vs}>VS</Text>}
      </View>
    );
  } else if (slot === 'battle_background' || slot === 'profile_background') {
    const uri = previewUri(slot, outfit[slot]?.art, outfit.cdn);
    scene = (
      <View style={{ height, justifyContent: 'center', paddingHorizontal: 18 }}>
        <SceneBackdrop
          uri={uri ?? STAGE_DEFAULT}
          scrim={!uri ? 0 : slot === 'battle_background' ? 0.5 : 0.35}
          scrimColor={ink.deep}
        />
        {slot === 'battle_background' ? (
          <Text style={s.prompt}>台灣最高的山是哪一座？</Text>
        ) : (
          <PlayerBanner nickname={name} outfit={outfit} faceSize={70} />
        )}
      </View>
    );
  } else if (effect) {
    scene = (
      <View style={{ height, alignItems: 'center', justifyContent: 'center' }}>
        <SceneBackdrop uri={STAGE_DEFAULT} scrim={0} />
        {effect === 'answer_effect' ? (
          <View style={{ position: 'absolute', left: 14, top: 10 }}>
            <LeanTag text="答對了 ✓" tone="green" size={16} />
          </View>
        ) : null}
        {waits ? (
          <Text style={s.note}>動畫載入中</Text>
        ) : (
          <PlaySprite
            key={`${custom?.sheet ?? 'standard'}:${run}`}
            kind={effect === 'answer_effect' ? 'spark' : 'victory'}
            size={height - 34}
            custom={custom}
            holdStill
          />
        )}
        {waits ? null : (
          <Button label="再播一次" kind="secondary" compact style={s.again} onPress={() => setRun((n) => n + 1)} />
        )}
      </View>
    );
  } else if (slot === 'tug_pet') {
    scene = (
      <View style={{ height, justifyContent: 'flex-end' }}>
        <Image source={CLASH} style={StyleSheet.absoluteFill} contentFit="cover" accessible={false} />
        <Band name={name} outfit={outfit} tugHeight={height - 80} />
      </View>
    );
  } else {
    scene = (
      <View style={{ height, justifyContent: 'center' }}>
        <Image source={CLASH} style={StyleSheet.absoluteFill} contentFit="cover" accessible={false} />
        <Band
          name={name}
          outfit={outfit}
          tugHeight={slot === 'emote_pack' ? height - 134 : height - 86}
          sticker={slot === 'emote_pack' ? sticker : null}
        />
        {slot === 'emote_pack' ? (
          <StickerTray
            outfit={outfit}
            chosen={sticker.id}
            onPick={(id) => setSticker((x) => ({ userId: 'me', id, sequence: x.sequence + 1 }))}
          />
        ) : null}
      </View>
    );
  }
  return (
    <OutfitPreview.Provider value={outfit}>
      <View style={s.scene}>{scene}</View>
    </OutfitPreview.Provider>
  );
}

const demo = (): PublicQuestion => ({
  questionId: 'preview',
  variantId: 'preview',
  questionIndex: 2,
  answerMode: 'MULTIPLE_CHOICE',
  promptType: 'TEXT',
  promptText: '台灣最高的山是哪一座？',
  options: [
    { id: 'a', text: '雪山' },
    { id: 'b', text: '玉山' },
    { id: 'c', text: '合歡山' },
    { id: 'd', text: '阿里山' },
  ],
  opensAt: serverClock.now(),
  // the preview is no test: its clock stands still
  deadlineAt: serverClock.now() + 3_600_000,
  limitMs: 10_000,
});

type SceneName = 'match' | 'versus' | 'room' | 'result' | 'profile';
const SCENE_LABEL: Record<SceneName, string> = {
  match: '對戰',
  versus: '對決畫面',
  room: '房間',
  result: '勝利結算',
  profile: '玩家頁',
};
const SCENES: Record<string, SceneName[]> = {
  avatar: ['match', 'versus', 'room'],
  frame: ['match', 'versus', 'room'],
  nameplate: ['match', 'versus', 'room'],
  title: ['match', 'versus', 'room'],
  tug_pet: ['match'],
  emote_pack: ['match'],
  battle_background: ['match'],
  answer_effect: ['match'],
  vs_banner: ['versus'],
  victory_animation: ['result'],
  profile_background: ['profile'],
};

/** The whole screen the item is used on. */
export function ItemShowcase({
  visible,
  slot,
  itemName,
  outfit,
  onClose,
}: {
  visible: boolean;
  slot: string;
  itemName: string;
  outfit: EquipmentArt;
  onClose: () => void;
}) {
  const scenes = SCENES[slot] ?? ['match'];
  const [chosen, setChosen] = useState<SceneName | null>(null);
  const [run, setRun] = useState(0);
  const insets = useSafeAreaInsets();
  const me = useSession((x) => x.me);
  const scene = chosen && scenes.includes(chosen) ? chosen : scenes[0]!;
  if (!visible) return null;
  const name = me?.nickname ?? '玩家';
  const playable = slot === 'answer_effect' || slot === 'tug_pet' || scene === 'versus' || scene === 'result';
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <OutfitPreview.Provider value={outfit}>
        <View style={{ flex: 1, backgroundColor: ink.shell }} accessibilityViewIsModal>
          <View style={{ flex: 1 }}>
            {scene === 'match' ? (
              <MatchScene key={run} slot={slot} name={name} outfit={outfit} onClose={onClose} />
            ) : scene === 'versus' ? (
              <MatchIntro
                key={run}
                me={{ userId: me?.userId ?? '', nickname: name, outfit }}
                rival={{ userId: '', nickname: RIVAL.nickname }}
                caption="排位賽"
              />
            ) : (
              <PageScene key={run} scene={scene} name={name} level={me?.xp.level ?? 1} outfit={outfit} />
            )}
            {scene === 'match' ? null : (
              <CloseButton onPress={onClose} label="關閉預覽" style={[s.close, { top: insets.top + 6 }]} />
            )}
          </View>
          <View style={[s.bar, { paddingBottom: insets.bottom + 10 }]}>
            <Text style={s.barName} numberOfLines={1}>
              {itemName}
            </Text>
            {scenes.length > 1 ? (
              <LeanTabs
                label="畫面"
                options={scenes.map((x) => ({ value: x, label: SCENE_LABEL[x] }))}
                value={scene}
                onChange={setChosen}
              />
            ) : playable ? (
              <Button label="再看一次" compact onPress={() => setRun((n) => n + 1)} />
            ) : null}
          </View>
        </View>
      </OutfitPreview.Provider>
    </Modal>
  );
}

/** A question of a duel, answered once by itself when the item is about right answers. */
function MatchScene({
  slot,
  name,
  outfit,
  onClose,
}: {
  slot: string;
  name: string;
  outfit: EquipmentArt;
  onClose: () => void;
}) {
  const background = useEquippedScene('battle_background');
  const [question] = useState(demo);
  const [picked, setPicked] = useState<string | null>(null);
  const [pull, setPull] = useState(0);
  const [sticker, setSticker] = useState<MatchSticker | null>(
    slot === 'emote_pack' ? { userId: 'me', id: 'clap', sequence: 0 } : null,
  );
  const sequence = useRef(0);
  useEffect(() => {
    if (slot === 'answer_effect') {
      const t = setTimeout(() => setPicked('b'), 900);
      return () => clearTimeout(t);
    }
    if (slot !== 'tug_pet') return;
    const t = setInterval(() => setPull((n) => n + 1), 2200);
    return () => clearInterval(t);
  }, [slot]);
  const send = (id: StickerSlot) => setSticker({ userId: 'me', id, sequence: ++sequence.current });
  return (
    <>
      <SceneBackdrop uri={background ?? STAGE_DEFAULT} scrim={background ? 0.5 : 0} scrimColor={ink.deep} />
      <StageViewport
        fixed
        hud={
          <View style={{ zIndex: 20 }}>
            <StageBand
              clash
              onClose={onClose}
              closeLabel="關閉預覽"
              progress={<MatchProgress count={10} index={2} climax={[8, 9]} />}
              trailing={<View style={{ width: 42 }} />}
            >
              <Band name={name} outfit={outfit} sticker={sticker} tugHeight={98} pull={pull} />
            </StageBand>
            <ClockBar remainingMs={7200} limitMs={10000} />
          </View>
        }
        footer={
          slot === 'emote_pack' ? (
            <CutPanel tone="cream" cut={12} lip={5} style={{ paddingVertical: 6, paddingHorizontal: 4 }}>
              <StickerTray outfit={outfit} chosen={sticker?.id} onPick={send} />
            </CutPanel>
          ) : undefined
        }
      >
        <QuestionView
          question={question}
          total={10}
          locked={!!picked}
          reveal={
            picked
              ? { correctOptionId: 'b', officialAnswer: '玉山', explanation: '', source: { text: '', url: null } }
              : null
          }
          graded={picked ? picked === 'b' : null}
          myOptionId={picked}
          onAnswerOption={setPicked}
          onAnswerText={() => undefined}
        />
      </StageViewport>
    </>
  );
}

function PageScene({
  scene,
  name,
  level,
  outfit,
}: {
  scene: SceneName;
  name: string;
  level: number;
  outfit: EquipmentArt;
}) {
  const insets = useSafeAreaInsets();
  const profile = useEquippedScene('profile_background');
  const victory = spriteOf('victory_animation', outfit.victory_animation, outfit.cdn);
  return (
    <>
      {scene === 'profile' && profile ? (
        <SceneBackdrop uri={profile} scrim={0.35} scrimColor={ink.deep} />
      ) : (
        <ArenaStage source={scene === 'result' ? STAGE_DEFAULT : undefined} />
      )}
      <View style={[s.page, { paddingTop: insets.top + 60 }]}>
        {scene === 'result' ? (
          <>
            <ResultBanner outcome="win" />
            <View style={{ alignItems: 'center' }}>
              <PlaySprite kind="victory" size={230} custom={victory} />
            </View>
            <PlayerBanner nickname={name} level={level} outfit={outfit} side="red" />
            <PlayerBanner nickname={RIVAL.nickname} level={12} side="blue" />
          </>
        ) : scene === 'room' ? (
          <>
            <Text style={s.title}>參賽玩家</Text>
            <PlayerBanner
              nickname={name}
              level={level}
              outfit={outfit}
              side="red"
              right={<LeanTag text="房主" tone="gold" size={15} />}
            />
            <PlayerBanner
              nickname={RIVAL.nickname}
              level={12}
              right={<LeanTag text="準備好了" tone="green" size={15} />}
            />
          </>
        ) : (
          <PlayerBanner nickname={name} level={level} outfit={outfit} faceSize={92} style={{ minHeight: 124 }} />
        )}
      </View>
    </>
  );
}

const s = StyleSheet.create({
  scene: {
    alignSelf: 'stretch',
    overflow: 'hidden',
    borderRadius: 6,
    borderBottomWidth: 5,
    borderBottomColor: GOLD_LIP,
  },
  vs: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 80, lineHeight: 96, textAlign: 'center' },
  prompt: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 27, lineHeight: 38, textAlign: 'center' },
  note: { color: '#DCE6FF', fontFamily: DISPLAY_FONT, fontSize: 16 },
  again: { position: 'absolute', right: 8, bottom: 6 },
  tray: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 4 },
  trayKey: { flex: 1, alignItems: 'center', justifyContent: 'center', height: 54, borderRadius: 7 },
  trayOn: { backgroundColor: 'rgba(255, 210, 74, 0.55)' },
  trayArt: { width: 48, height: 48 },
  close: { position: 'absolute', right: 12, zIndex: 30 },
  bar: {
    gap: 8,
    paddingTop: 10,
    paddingHorizontal: 14,
    backgroundColor: ink.deep,
    borderTopWidth: 5,
    borderTopColor: GOLD_LIP,
  },
  barName: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 22, lineHeight: 30, textAlign: 'center' },
  page: { flex: 1, paddingHorizontal: 16, gap: 14 },
  title: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 28, lineHeight: 38 },
});
