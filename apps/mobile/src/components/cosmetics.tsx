import { Image } from 'expo-image';
import { useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { bundledArt } from '../lib/cosmetics-bundled';
import { APP_COSMETICS, APP_FRAME_OPENING, APP_PLATES } from '../lib/season-art';
import {
  frameOpening,
  nameplateSlices,
  pickArt,
  variantsFor,
  type ArtType,
  type ArtUse,
  type CosmeticArt,
  type EquipmentArt,
  type EquippedSlot,
} from '../lib/cosmetics.logic';

/**
 * One cosmetic picture, resolved bundled → server art → nothing (the caller's fallback stays visible underneath).
 * The cache key is the content hash in the URL, so new art is a new picture and unchanged art stays cached.
 */
export function CosmeticImage({
  type,
  assetId,
  art,
  cdn,
  use = 'list',
  prefer,
  fit,
  missing,
}: {
  missing?: ReactNode;
  type: ArtType;
  assetId?: string;
  art?: CosmeticArt;
  cdn?: string | null;
  use?: ArtUse;
  prefer?: string;
  fit?: 'contain' | 'cover';
}) {
  const local = bundledArt(
    assetId,
    variantsFor(type, use).map((v) => v.name),
    APP_COSMETICS,
  );
  const [failed, setFailed] = useState<string[]>([]);
  const candidates = [
    pickArt(type, use, art, cdn, prefer),
    // my own look is sent in the size I equip, a rival's in the match size: either one beats no picture
    ...(use === 'match' || use === 'equipped' ? [pickArt(type, use === 'match' ? 'equipped' : 'match', art, cdn)] : []),
    ...(missing ? [pickArt(type, 'list', art, cdn), pickArt(type, 'detail', art, cdn)] : []),
  ];
  const remote = candidates.find((x) => x && !failed.includes(x.uri));
  if (local === null && !remote) return missing ?? null;
  return (
    <Image
      onError={() => {
        if (remote) setFailed((prev) => (prev.includes(remote.uri) ? prev : [...prev, remote.uri]));
      }}
      source={local ?? { uri: remote!.uri, cacheKey: remote!.uri }}
      style={StyleSheet.absoluteFill}
      recyclingKey={remote?.uri ?? `${assetId}`}
      cachePolicy="memory-disk"
      contentFit={fit ?? 'contain'}
      transition={0}
    />
  );
}

/** True when the frame has a picture to draw (bundled or from the server). */
function hasFrame(outfit: EquipmentArt | undefined, use: ArtUse) {
  const frame = outfit?.frame;
  return (
    bundledArt(
      frame?.assetId,
      variantsFor('frame', use).map((v) => v.name),
      APP_COSMETICS,
    ) !== null ||
    !!pickArt('frame', use, frame?.art, outfit?.cdn) ||
    (use !== 'list' && !!pickArt('frame', use === 'match' ? 'equipped' : 'match', frame?.art, outfit?.cdn))
  );
}

export function CosmeticAvatar({
  outfit,
  size,
  fallback,
  use = 'equipped',
}: {
  outfit?: EquipmentArt;
  size: number;
  fallback: ReactNode;
  use?: ArtUse;
}) {
  const frame = outfit?.frame;
  const avatar = outfit?.avatar;
  const opening = hasFrame(outfit, use)
    ? (APP_FRAME_OPENING[frame?.assetId ?? ''] ?? frameOpening(frame?.art)) * size
    : size;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: opening,
          height: opening,
          borderRadius: opening / 2,
          overflow: 'hidden',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {fallback}
        <CosmeticImage type="avatar" assetId={avatar?.assetId} art={avatar?.art} cdn={outfit?.cdn} use={use} />
      </View>
      <CosmeticImage type="frame" assetId={frame?.assetId} art={frame?.art} cdn={outfit?.cdn} use={use} />
    </View>
  );
}

/**
 * The equipped title's small icon (ASSET-15, first enabled type after the launch three): `icon_small`, bundled first,
 * then the server's art. Nothing when there is neither, so the title text stands alone as before.
 */
export function CosmeticTitleIcon({
  slot,
  cdn,
  size = 16,
}: {
  slot?: EquippedSlot;
  cdn?: string | null;
  size?: number;
}) {
  if (!slot) return null;
  const local = bundledArt(
    slot.assetId,
    variantsFor('title', 'equipped').map((v) => v.name),
  );
  if (local === null && !pickArt('title', 'equipped', slot.art, cdn)) return null;
  return (
    <View style={{ width: size, height: size }} accessible={false}>
      <CosmeticImage type="title" assetId={slot.assetId} art={slot.art} cdn={cdn} use="equipped" />
    </View>
  );
}

/** The three slices of a nameplate as image sources: bundled with the app first, then the server's art. */
export function plateSlices(
  art: CosmeticArt | undefined,
  cdn: string | null | undefined,
  height: number,
  assetId?: string,
) {
  const own = assetId ? APP_PLATES[assetId] : undefined;
  if (own) {
    const k = height / own.height;
    return { ...own, leftWidth: own.leftWidth * k, rightWidth: own.rightWidth * k, nameX: own.nameX * k };
  }
  const s = nameplateSlices(art, cdn, height);
  const src = (uri: string) => ({ uri, cacheKey: uri });
  return s && { ...s, left: src(s.left), mid: src(s.mid), right: src(s.right) };
}

/**
 * A player's nameplate stretched behind anything of any width: both ends keep their proportions, the plain middle
 * stretches, and a box too narrow for both ends crops them toward the middle. Draws nothing without a nameplate.
 */
export function PlateFill({
  outfit,
  height,
  shade = 0.16,
  mirror,
}: {
  outfit?: EquipmentArt;
  height: number;
  shade?: number;
  /** for a tag laid out right to left: the emblem stays behind the avatar */
  mirror?: boolean;
}) {
  // the ends are cut for the box's real height, or their lines would not meet the middle's
  const [real, setReal] = useState(height);
  const p = plateSlices(outfit?.nameplate?.art, outfit?.cdn, real, outfit?.nameplate?.assetId);
  if (!p) return null;
  const slice = (source: number | { uri: string }, style: object, contentPosition: 'left' | 'right' | 'center') => (
    <Image
      source={source}
      style={[{ height: '100%' }, style]}
      contentFit={contentPosition === 'center' ? 'fill' : 'cover'}
      contentPosition={contentPosition}
      transition={0}
      accessible={false}
    />
  );
  return (
    <View
      onLayout={(e) => setReal(Math.round(e.nativeEvent.layout.height))}
      style={[StyleSheet.absoluteFill, { flexDirection: 'row' }, mirror && { transform: [{ scaleX: -1 }] }]}
      pointerEvents="none"
    >
      {slice(p.left, { width: p.leftWidth, flexShrink: 1 }, 'left')}
      {slice(p.mid, { flex: 1, minWidth: 0, marginHorizontal: -1 }, 'center')}
      {slice(p.right, { width: p.rightWidth, flexShrink: 1 }, 'right')}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: `rgba(6, 12, 24, ${shade})` }]} />
    </View>
  );
}

/** Whether CosmeticNameplate will draw anything for this art (the screen otherwise keeps its plain name). */
export function hasNameplate(art: CosmeticArt | undefined, cdn: string | null | undefined, assetId?: string) {
  return plateSlices(art, cdn, 17, assetId) !== null;
}

/**
 * A nameplate drawn from its three slices (left cap, stretched middle, right cap) with the name at the version's
 * nameX. Without the slices it draws nothing and the screen keeps its plain name.
 */
export function CosmeticNameplate({
  assetId,
  art,
  cdn,
  name,
  title,
  titleIcon,
  compact,
}: {
  assetId?: string;
  art?: CosmeticArt;
  cdn?: string | null;
  name: string;
  title?: string;
  /** the equipped title's icon (CosmeticTitleIcon), drawn before the title text */
  titleIcon?: ReactNode;
  compact?: boolean;
}) {
  const height = compact ? 17 : 53;
  const s = plateSlices(art, cdn, height, assetId);
  if (!s) return null;
  const slice = (source: number | { uri: string }, style: object) => (
    <Image
      source={source}
      style={style}
      recyclingKey={typeof source === 'number' ? String(source) : source.uri}
      cachePolicy="memory-disk"
      contentFit="fill"
      transition={0}
    />
  );
  return (
    <View style={{ width: '100%', height, flexDirection: 'row', borderRadius: compact ? 4 : 8, overflow: 'hidden' }}>
      {slice(s.left, { width: s.leftWidth, height })}
      {slice(s.mid, { flex: 1, height })}
      {slice(s.right, { width: s.rightWidth, height })}
      <View style={[StyleSheet.absoluteFill, { paddingLeft: Math.min(s.nameX, 120), justifyContent: 'center' }]}>
        <Text style={{ color: s.colour, fontSize: compact ? 10 : 15, fontWeight: '800' }} numberOfLines={1}>
          {name}
        </Text>
        {!compact && title ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
            {titleIcon}
            <Text style={{ color: s.colour, fontSize: 10 }} numberOfLines={1}>
              {title}
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}
