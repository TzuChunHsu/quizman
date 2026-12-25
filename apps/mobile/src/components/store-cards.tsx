/**
 * The products of 儲值與禮包 as things on a shelf: the animal stands on a lit floor, everything in the pack lies in front
 * of it with its own picture and number, and the price is the key that buys it.
 */
import { Image } from 'expo-image';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { CLUB_BADGE } from '../lib/badge-art';
import { RANK_UP_BURST } from '../lib/brand-art';
import { cue } from '../lib/feedback';
import { gemsNow, passTotal, type GemPackRow, type StoreItem } from '../lib/store.logic';
import { useDisplay } from '../state/display';
import { DISPLAY_FONT } from '../theme';
import { CosmeticImage } from './cosmetics';
import { ResourceIcon } from './icons';
import { TitlePlate } from './title-plate';
import { CutPanel, LeanFace, LeanTag, type Tone } from './block';
import { rarityPlate } from './shop-card';
import { Button } from './ui';

/** The seven pictures drawn for the 汪鑽 packs (art folder 11_shop_visual): the bigger the pack, the richer the pile. */
const GEM_PILES: readonly (readonly [atLeast: number, art: number])[] = [
  [15000, require('../../assets/store/gems-7.webp') as number],
  [7200, require('../../assets/store/gems-6.webp') as number],
  [2700, require('../../assets/store/gems-5.webp') as number],
  [1250, require('../../assets/store/gems-4.webp') as number],
  [600, require('../../assets/store/gems-3.webp') as number],
  [330, require('../../assets/store/gems-2.webp') as number],
  [0, require('../../assets/store/gems-1.webp') as number],
];
/** The cover of each pack; one the CMS adds later shows its animals alone. */
const COVERS: Readonly<Record<string, number>> = {
  'quizman.starter.icebreaker': require('../../assets/store/pack-starter.webp') as number,
  'quizman.pack.cafe': require('../../assets/store/pack-cafe.webp') as number,
  'quizman.pack.pals': require('../../assets/store/pack-party.webp') as number,
  'quizman.pack.collector': require('../../assets/store/pack-night-market.webp') as number,
  'quizman.pack.royal': require('../../assets/store/pack-royal.webp') as number,
};
const CLUB_ART = require('../../assets/round2/studio-club-pass.webp') as number;

type Kind = 'starter' | 'club' | 'bundle';
const TONE: Record<Kind, Tone> = { starter: 'red', club: 'panel', bundle: 'purple' };
const n = (v: number) => v.toLocaleString('zh-TW');

const COVER = 168;
const OVERLAP = 0.4;

/** The animals of a pack, side by side on the floor. */
function Stage({ row, tone }: { row: GemPackRow; tone: Kind }) {
  const screen = useWindowDimensions().width;
  const [width, setWidth] = useState(screen - 62);
  const pets = (row.extras?.items ?? []).filter((i) => i.type === 'tug_pet');
  if (tone === 'club')
    return (
      <View style={[s.stage, { height: 190, alignItems: 'flex-start' }]}>
        <Image source={CLUB_ART} style={StyleSheet.absoluteFill} contentFit="cover" accessible={false} />
        <Image source={RANK_UP_BURST} style={s.clubGlow} contentFit="contain" accessible={false} />
        <View style={[s.pets, { marginLeft: 14 }]}>
          {pets.map((p) => (
            <View key={p.itemId} style={{ width: 118, height: 118 }}>
              <CosmeticImage type="tug_pet" assetId={p.assetId} art={p.art ?? undefined} cdn={row.extras?.cdn} />
            </View>
          ))}
        </View>
      </View>
    );
  const cover = COVERS[row.product_id];
  // beside a cover the animals overlap and share what is left of the stage, so the last one is never cut off
  const wanted = pets.length > 2 ? 84 : pets.length > 1 ? 96 : 128;
  const size = cover
    ? Math.min(wanted, Math.floor((width - COVER - 6) / (1 + (pets.length - 1) * (1 - OVERLAP))))
    : pets.length > 2
      ? 104
      : 126;
  return (
    <View
      style={[s.stage, cover ? { height: 196 } : null]}
      onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}
    >
      <Image source={RANK_UP_BURST} style={s.burst} contentFit="contain" accessible={false} />
      <View style={[s.pets, !cover && pets.length > 1 && { gap: pets.length > 2 ? 4 : 18 }]}>
        {cover ? <Image source={cover} style={s.cover} contentFit="contain" accessible={false} /> : null}
        {pets.map((p, i) => (
          <View key={p.itemId} style={{ width: size, height: size, marginLeft: cover && i ? -size * OVERLAP : 0 }}>
            <CosmeticImage type="tug_pet" assetId={p.assetId} art={p.art ?? undefined} cdn={row.extras?.cdn} />
          </View>
        ))}
      </View>
    </View>
  );
}

function Thing({ item, cdn }: { item: StoreItem; cdn?: string }) {
  const art = ['avatar', 'frame', 'tug_pet', 'nameplate'].includes(item.type);
  const title = item.type === 'title';
  return (
    <View style={[s.thing, title && { flexBasis: '100%' }]} accessible accessibilityLabel={item.name}>
      <View
        style={[
          s.thingArt,
          item.type === 'nameplate' && { width: 84, height: 40, marginVertical: 6 },
          title && { width: 260, flexDirection: 'row' },
        ]}
      >
        {art ? (
          <CosmeticImage
            type={item.type as 'avatar' | 'frame' | 'tug_pet' | 'nameplate'}
            assetId={item.assetId}
            art={item.art ?? undefined}
            cdn={cdn}
          />
        ) : (
          <TitlePlate assetId={item.assetId} name={item.name} height={30} />
        )}
      </View>
      <Text style={s.thingName} numberOfLines={1}>
        {title ? '稱號' : item.name}
      </Text>
    </View>
  );
}

function Amount({ kind, value, label }: { kind: 'gems' | 'coins' | 'credits'; value: number; label: string }) {
  if (!value) return null;
  return (
    <View style={s.thing} accessible accessibilityLabel={`${value} ${label}`}>
      <View style={s.thingArt}>
        <ResourceIcon kind={kind === 'credits' ? 'play_credit' : kind} size={54} />
      </View>
      <Text style={s.amount}>{n(value)}</Text>
    </View>
  );
}

interface BuyProps {
  row: GemPackRow;
  price: string;
  disabled: boolean;
  busy: boolean;
  onBuy: () => void;
}

export function PackCard({
  row,
  tone,
  kicker,
  price,
  disabled,
  busy,
  onBuy,
}: BuyProps & { tone: Kind; kicker: string }) {
  const names = useDisplay((x) => x.display.resources.displayNames);
  const x = row.extras!;
  return (
    <CutPanel gold cut={26} tone={TONE[tone]} style={s.card}>
      <Stage row={row} tone={tone} />
      <LeanTag text={kicker} tone="gold" size={17} style={s.flag} />
      <View style={s.body}>
        <Text style={s.name}>{x.label}</Text>
        {x.note ? <Text style={s.note}>{x.note}</Text> : null}
        <View style={s.things}>
          <Amount kind="gems" value={gemsNow(row)} label={names.gems} />
          <Amount kind="coins" value={x.coins ?? 0} label={names.coins} />
          <Amount kind="credits" value={x.credits} label={names.play_credit} />
          {(x.items ?? []).map((i) => (
            <Thing key={i.itemId} item={i} cdn={x.cdn} />
          ))}
        </View>
        {(x.items ?? []).some((i) => i.owned) ? (
          <Text style={s.have}>
            {(x.items ?? [])
              .filter((i) => i.owned)
              .map((i) =>
                i.pays ? `${i.name}已經有了，改給 ${n(i.pays.amount)} ${names[i.pays.currency]}` : `${i.name}已經有了`,
              )
              .join('\n')}
          </Text>
        ) : null}
        <Button
          label={price || '買下'}
          accessibilityHint={`買${x.label}`}
          disabled={disabled}
          busy={busy}
          onPress={onBuy}
        />
      </View>
    </CutPanel>
  );
}

export function ClubPassCard({
  row,
  perks,
  tickets,
  price,
  disabled,
  busy,
  onBuy,
}: BuyProps & {
  perks: { dailyGems: number; dailyCoins: number; sparksCapBonus: number; adFreeTicketsPerDay: number };
  /** ads run in this build, so a ticket to skip them is worth something */
  tickets: boolean;
}) {
  const names = useDisplay((x) => x.display.resources.displayNames);
  const x = row.extras!;
  const total = passTotal(row, perks);
  return (
    <CutPanel gold cut={26} tone={TONE.club} style={s.card}>
      <Stage row={row} tone="club" />
      <LeanTag text={`${x.passDays} 天`} tone="gold" size={17} style={s.flag} />
      <View style={s.body}>
        <View style={s.crestRow}>
          <Image source={CLUB_BADGE} style={s.crest} accessible={false} />
          <Text style={s.name}>{x.label}</Text>
        </View>
        {x.note ? <Text style={s.note}>{x.note}</Text> : null}
        <View style={s.split}>
          <View style={s.half}>
            <Text style={s.when}>買下就拿</Text>
            <View style={s.pay}>
              <ResourceIcon kind="gems" size={30} />
              <Text style={s.big}>{n(gemsNow(row))}</Text>
            </View>
          </View>
          <View style={s.half}>
            <Text style={s.when}>每天再領</Text>
            <View style={s.pay}>
              <ResourceIcon kind="gems" size={30} />
              <Text style={s.big}>{n(perks.dailyGems)}</Text>
              {perks.dailyCoins ? (
                <>
                  <ResourceIcon kind="coins" size={22} />
                  <Text style={s.mid}>{n(perks.dailyCoins)}</Text>
                </>
              ) : null}
            </View>
          </View>
        </View>
        <Text style={s.total}>
          {x.passDays} 天共領 {n(total.gems)} {names.gems}
          {total.coins ? `、${n(total.coins)} ${names.coins}` : ''}
        </Text>
        <Text style={s.perks}>
          {names.play_credit}上限多 {perks.sparksCapBonus} 點
          {tickets ? `、每天 ${perks.adFreeTicketsPerDay} 張免廣告券` : ''}、俱樂部徽章
        </Text>
        <Button
          label={price || '買下'}
          accessibilityHint={`買${x.label}`}
          disabled={disabled}
          busy={busy}
          onPress={onBuy}
        />
        <Text style={s.small}>每天的要自己領，沒領的不會補。期間內再買會接在後面延長。</Text>
      </View>
    </CutPanel>
  );
}

export function GemPackGrid({
  rows,
  price,
  available,
  busy,
  onBuy,
}: {
  rows: readonly GemPackRow[];
  price: (r: GemPackRow) => string;
  available: (r: GemPackRow) => boolean;
  busy: string | null;
  onBuy: (r: GemPackRow) => void;
}) {
  const names = useDisplay((x) => x.display.resources.displayNames);
  return (
    <View style={{ gap: 10 }}>
      <Text style={s.section}>{names.gems}</Text>
      <View style={s.grid}>
        {rows.map((r) => {
          const bonus = r.extras?.bonusGems ?? 0;
          const off = !available(r);
          return (
            <Pressable
              key={r.product_id}
              accessibilityRole="button"
              accessibilityState={{ disabled: off, busy: busy === r.product_id }}
              accessibilityLabel={`${r.gems} ${names.gems}，${price(r)}${bonus ? `，第一次買多送 ${bonus}` : ''}`}
              disabled={off}
              onPressIn={() => cue('ui_tap')}
              onPress={() => onBuy(r)}
              style={({ pressed }) => [s.gem, off && { opacity: 0.6 }, pressed && { transform: [{ translateY: 3 }] }]}
            >
              <Image
                source={rarityPlate(r.recommended ? 'legendary' : 'common')}
                style={s.plate}
                contentFit="fill"
                transition={0}
                accessible={false}
              />
              <Image
                source={GEM_PILES.find(([atLeast]) => r.gems >= atLeast)![1]}
                style={s.chest}
                contentFit="contain"
                accessible={false}
              />
              <View style={s.gemRow}>
                <ResourceIcon kind="gems" size={24} />
                <Text style={s.gemCount}>{n(r.gems)}</Text>
              </View>
              <Text style={[s.first, !bonus && { opacity: 0 }]}>首購 +{n(bonus)}</Text>
              <View style={s.priceKey}>
                <LeanFace tone="gold" depth={4} round={7} />
                <Text style={s.priceText}>{price(r) || '—'}</Text>
              </View>
              {r.recommended ? <LeanTag text="推薦" tone="red" size={15} style={s.pick} /> : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  section: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 24, lineHeight: 32 },
  card: { padding: 12, gap: 4 },
  stage: { height: 156, overflow: 'hidden', borderRadius: 6, alignItems: 'center', justifyContent: 'flex-end' },
  burst: { position: 'absolute', width: 300, height: 300, top: -70, opacity: 0.55 },
  crestRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  crest: { width: 38, height: 38 },
  clubGlow: { position: 'absolute', width: 210, height: 210, left: -32, top: 14, opacity: 0.9 },
  pets: { flexDirection: 'row', justifyContent: 'center', alignItems: 'flex-end', marginBottom: 6 },
  cover: { width: COVER, height: 184 },
  flag: { position: 'absolute', left: 26, top: 12 },
  body: { paddingHorizontal: 6, paddingTop: 6, gap: 10 },
  name: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 27, lineHeight: 34 },
  note: { color: '#FFEBC9', fontFamily: DISPLAY_FONT, fontSize: 15, lineHeight: 21, marginTop: -6 },
  have: { color: '#FFE27A', fontSize: 15, lineHeight: 22, fontFamily: DISPLAY_FONT },
  things: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  thing: { flexGrow: 1, flexBasis: 84, alignItems: 'center', gap: 2 },
  thingArt: { width: 66, height: 60, alignItems: 'center', justifyContent: 'center' },
  thingName: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 15, lineHeight: 21 },
  amount: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 23, lineHeight: 30 },
  split: { flexDirection: 'row', gap: 8 },
  half: { flex: 1, gap: 2 },
  when: { color: '#DCE6FF', fontFamily: DISPLAY_FONT, fontSize: 14 },
  pay: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  big: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 28, lineHeight: 38 },
  mid: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 16, lineHeight: 24 },
  total: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 16, lineHeight: 24 },
  perks: { color: '#DCE6FF', fontFamily: DISPLAY_FONT, fontSize: 14, lineHeight: 21 },
  small: { fontFamily: DISPLAY_FONT, color: '#DCE6FF', fontSize: 14, lineHeight: 20 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  gem: { width: '31.3%', alignItems: 'center', justifyContent: 'flex-end', gap: 1, paddingTop: 6, paddingBottom: 15 },
  plate: { position: 'absolute', left: 0, right: 0, top: 22, bottom: 0 },
  chest: { width: '100%', height: 96 },
  gemRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  gemCount: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 24, lineHeight: 30 },
  first: { color: '#FFD36B', fontFamily: DISPLAY_FONT, fontSize: 13, lineHeight: 18 },
  priceKey: {
    alignSelf: 'stretch',
    marginTop: 2,
    marginHorizontal: 9,
    height: 38,
    paddingBottom: 4,
    justifyContent: 'center',
  },
  priceText: { color: '#4A2300', fontFamily: DISPLAY_FONT, fontSize: 17, lineHeight: 22, textAlign: 'center' },
  pick: { position: 'absolute', top: 12, right: -2 },
});
