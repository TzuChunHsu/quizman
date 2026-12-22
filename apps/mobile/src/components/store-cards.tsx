/**
 * The products of 儲值與禮包 as things on a shelf: the animal stands on a lit floor, everything in the pack lies in front
 * of it with its own picture and number, and the price is the key that buys it.
 */
import { Image } from 'expo-image';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ARENA_MAIN } from '../lib/battle-art';
import { RANK_UP_BURST } from '../lib/brand-art';
import { cue } from '../lib/feedback';
import { gemsNow, passTotal, type GemPackRow, type StoreItem } from '../lib/store.logic';
import { useDisplay } from '../state/display';
import { DISPLAY_FONT } from '../theme';
import { CosmeticImage } from './cosmetics';
import { ResourceIcon } from './icons';
import { Button } from './ui';

type Tone = 'starter' | 'club' | 'bundle';
const TONE: Record<Tone, { back: string; edge: string; flag: string; flagText: string }> = {
  starter: { back: '#7A2418', edge: '#FFC93C', flag: '#FFC93C', flagText: '#4A2300' },
  club: { back: '#1F3F7E', edge: '#8FC0FF', flag: '#CFE4FF', flagText: '#132B57' },
  bundle: { back: '#4A2A78', edge: '#D9B0FF', flag: '#EBD6FF', flagText: '#341858' },
};
const n = (v: number) => v.toLocaleString('zh-TW');

export function StoreTitle() {
  return (
    <Text accessibilityRole="header" style={s.title}>
      儲值與禮包
    </Text>
  );
}

/** The animals of a pack, side by side on the floor. */
function Stage({ row, tone }: { row: GemPackRow; tone: Tone }) {
  const pets = (row.extras?.items ?? []).filter((i) => i.type === 'tug_pet');
  const size = pets.length > 2 ? 104 : pets.length > 1 ? 122 : 136;
  return (
    <View style={s.stage}>
      <Image source={ARENA_MAIN} style={StyleSheet.absoluteFill} contentFit="cover" accessible={false} />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: TONE[tone].back, opacity: 0.55 }]} />
      <Image source={RANK_UP_BURST} style={s.burst} contentFit="contain" accessible={false} />
      <View style={[s.pets, pets.length > 1 && { gap: pets.length > 2 ? 4 : 18 }]}>
        {pets.map((p) => (
          <View key={p.itemId} style={{ width: size, height: size }}>
            <CosmeticImage type="tug_pet" assetId={p.assetId} art={p.art ?? undefined} cdn={row.extras?.cdn} />
          </View>
        ))}
      </View>
    </View>
  );
}

function Thing({ item, cdn }: { item: StoreItem; cdn?: string }) {
  const art = item.type === 'avatar' || item.type === 'frame' || item.type === 'tug_pet';
  return (
    <View style={s.thing} accessible accessibilityLabel={item.name}>
      <View style={s.thingArt}>
        {art ? (
          <CosmeticImage
            type={item.type as 'avatar' | 'frame' | 'tug_pet'}
            assetId={item.assetId}
            art={item.art ?? undefined}
            cdn={cdn}
          />
        ) : (
          <Text style={s.titleTag} numberOfLines={2}>
            {item.name}
          </Text>
        )}
      </View>
      <Text style={s.thingName} numberOfLines={1}>
        {item.type === 'title' ? '稱號' : item.name}
      </Text>
    </View>
  );
}

function Amount({ kind, value, label }: { kind: 'gems' | 'coins' | 'credits'; value: number; label: string }) {
  if (!value) return null;
  return (
    <View style={s.thing} accessible accessibilityLabel={`${value} ${label}`}>
      <View style={s.thingArt}>
        <ResourceIcon kind={kind === 'credits' ? 'play_credit' : kind} size={44} />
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
}: BuyProps & { tone: Tone; kicker: string }) {
  const names = useDisplay((x) => x.display.resources.displayNames);
  const x = row.extras!;
  const t = TONE[tone];
  return (
    <View style={[s.card, { backgroundColor: t.back, borderColor: t.edge }]}>
      <Stage row={row} tone={tone} />
      <Text style={[s.flag, { backgroundColor: t.flag, color: t.flagText }]}>{kicker}</Text>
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
        <Button
          label={price || '買下'}
          accessibilityHint={`買${x.label}`}
          disabled={disabled}
          busy={busy}
          onPress={onBuy}
        />
      </View>
    </View>
  );
}

export function ClubPassCard({
  row,
  perks,
  price,
  disabled,
  busy,
  onBuy,
}: BuyProps & {
  perks: { dailyGems: number; dailyCoins: number; sparksCapBonus: number; adFreeTicketsPerDay: number };
}) {
  const names = useDisplay((x) => x.display.resources.displayNames);
  const x = row.extras!;
  const t = TONE.club;
  const total = passTotal(row, perks);
  return (
    <View style={[s.card, { backgroundColor: t.back, borderColor: t.edge }]}>
      <Stage row={row} tone="club" />
      <Text style={[s.flag, { backgroundColor: t.flag, color: t.flagText }]}>{x.passDays} 天</Text>
      <View style={s.body}>
        <Text style={s.name}>{x.label}</Text>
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
          {x.passDays} 天全部領完：{n(total.gems)} {names.gems}
          {total.coins ? `、${n(total.coins)} ${names.coins}` : ''}
        </Text>
        <Text style={s.perks}>
          {names.play_credit}上限多 {perks.sparksCapBonus} 點、每天 {perks.adFreeTicketsPerDay} 張免廣告券、俱樂部徽章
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
    </View>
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
              style={({ pressed }) => [
                s.gem,
                r.recommended && { borderColor: '#FFC93C' },
                pressed && { transform: [{ translateY: 3 }] },
              ]}
            >
              <ResourceIcon kind="gems" size={r.gems >= 1000 ? 66 : r.gems >= 300 ? 56 : 46} />
              <Text style={s.gemCount}>{n(r.gems)}</Text>
              <Text style={[s.first, !bonus && { opacity: 0 }]}>首購 +{n(bonus)}</Text>
              <View style={s.priceKey}>
                <Text style={s.priceText}>{price(r) || '—'}</Text>
              </View>
              {r.recommended ? <Text style={s.pick}>推薦</Text> : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  title: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 30, lineHeight: 40, paddingRight: 56 },
  section: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 24, lineHeight: 32 },
  card: { borderRadius: 24, borderWidth: 3, overflow: 'hidden' },
  stage: { height: 156, overflow: 'hidden', alignItems: 'center', justifyContent: 'flex-end' },
  burst: { position: 'absolute', width: 300, height: 300, top: -70, opacity: 0.55 },
  pets: { flexDirection: 'row', justifyContent: 'center', marginBottom: 6 },
  flag: {
    position: 'absolute',
    left: 0,
    top: 0,
    fontFamily: DISPLAY_FONT,
    fontSize: 15,
    lineHeight: 28,
    paddingHorizontal: 14,
    borderBottomRightRadius: 16,
    overflow: 'hidden',
  },
  body: { padding: 14, gap: 10 },
  name: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 27, lineHeight: 34 },
  note: { color: '#FFEBC9', fontWeight: '800', fontSize: 15, lineHeight: 21, marginTop: -6 },
  things: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  thing: {
    flexGrow: 1,
    flexBasis: 84,
    maxWidth: 120,
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 4,
    borderRadius: 16,
    backgroundColor: 'rgba(8, 12, 26, 0.38)',
  },
  thingArt: { width: 56, height: 52, alignItems: 'center', justifyContent: 'center' },
  thingName: { color: '#FFFFFF', fontWeight: '800', fontSize: 13, lineHeight: 20 },
  titleTag: {
    color: '#4A2300',
    backgroundColor: '#FFD98A',
    fontFamily: DISPLAY_FONT,
    fontSize: 13,
    lineHeight: 17,
    textAlign: 'center',
    paddingHorizontal: 5,
    paddingVertical: 4,
    borderRadius: 9,
    overflow: 'hidden',
    width: 68,
  },
  amount: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 18, lineHeight: 22 },
  split: { flexDirection: 'row', gap: 8 },
  half: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 9,
    borderRadius: 16,
    backgroundColor: 'rgba(8, 12, 26, 0.38)',
    gap: 2,
  },
  when: { color: '#D8E8FF', fontWeight: '800', fontSize: 14 },
  pay: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  big: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 28, lineHeight: 38 },
  mid: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontSize: 16, lineHeight: 24 },
  total: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 16, lineHeight: 24 },
  perks: { color: '#D8E8FF', fontWeight: '700', fontSize: 14, lineHeight: 21 },
  small: { color: '#BFD3F2', fontSize: 13, lineHeight: 19 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  gem: {
    flexGrow: 1,
    flexBasis: '30%',
    minWidth: 100,
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 2,
    paddingTop: 14,
    paddingBottom: 10,
    paddingHorizontal: 8,
    borderRadius: 20,
    borderWidth: 2.5,
    borderColor: '#5F82C4',
    backgroundColor: '#1C3260',
  },
  gemCount: { color: '#FFFFFF', fontFamily: DISPLAY_FONT, fontSize: 24, lineHeight: 30 },
  first: { color: '#FFD36B', fontWeight: '800', fontSize: 13, lineHeight: 18 },
  priceKey: { alignSelf: 'stretch', marginTop: 4, borderRadius: 13, backgroundColor: '#FFC93C', paddingVertical: 6 },
  priceText: { color: '#4A2300', fontFamily: DISPLAY_FONT, fontSize: 17, lineHeight: 22, textAlign: 'center' },
  pick: {
    position: 'absolute',
    top: -1,
    right: -1,
    color: '#4A2300',
    backgroundColor: '#FFC93C',
    fontFamily: DISPLAY_FONT,
    fontSize: 13,
    lineHeight: 22,
    paddingHorizontal: 9,
    borderBottomLeftRadius: 12,
    borderTopRightRadius: 17,
    overflow: 'hidden',
  },
});
