import { Image } from 'expo-image';
import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { bundledArt } from '../lib/cosmetics-bundled';
import { APP_COSMETICS, APP_FRAME_OPENING, APP_PLATES } from '../lib/season-art';
import {
  frameOpening,
  nameplateSlices,
  pickArt,
  plateWindow,
  variantsFor,
  type ArtType,
  type ArtUse,
  type CosmeticArt,
  type EquipmentArt,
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
  onSettled,
}: {
  onSettled?: () => void;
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
  const empty = local === null && !remote;
  useEffect(() => {
    if (empty) onSettled?.();
  }, [empty, onSettled]);
  if (empty) return missing ?? null;
  if (type === 'nameplate' && remote?.variant === 'full')
    return <PlateArt uri={remote.uri} trimY={use === 'list' ? 0.2 : 0} />;
  return (
    <Image
      onDisplay={onSettled}
      onError={() => {
        if (local !== null) onSettled?.();
        if (remote) setFailed((prev) => (prev.includes(remote.uri) ? prev : [...prev, remote.uri]));
      }}
      // an animal ships with the app, but newer art from the CMS wins
      source={local !== null && !(type === 'tug_pet' && remote) ? local : { uri: remote!.uri, cacheKey: remote!.uri }}
      style={StyleSheet.absoluteFill}
      recyclingKey={remote?.uri ?? `${assetId}`}
      cachePolicy="memory-disk"
      contentFit={fit ?? 'contain'}
      // Background cards share the same centred crop as their full-screen scene.
      contentPosition={type === 'nameplate' ? 'right' : 'center'}
      transition={0}
    />
  );
}

/** A nameplate's scene filling whatever box it stands in, edge to edge (plateWindow). */
export function PlateArt({ uri, at, trimY = 0 }: { uri: string; at?: number; trimY?: number }) {
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  return (
    <View
      style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]}
      pointerEvents="none"
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        setBox((b) => (b && b.width === width && b.height === height ? b : { width, height }));
      }}
    >
      {box && box.width > 0 && box.height > 0 ? (
        <Image
          source={{ uri, cacheKey: uri }}
          style={[{ position: 'absolute' }, plateWindow(box.width, box.height, at, trimY)]}
          recyclingKey={uri}
          cachePolicy="memory-disk"
          contentFit="fill"
          transition={0}
          accessible={false}
        />
      ) : null}
    </View>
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
  onAvatarSettled,
  onFrameSettled,
}: {
  onAvatarSettled?: () => void;
  onFrameSettled?: () => void;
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
        <CosmeticImage
          onSettled={onAvatarSettled}
          type="avatar"
          assetId={avatar?.assetId}
          art={avatar?.art}
          cdn={outfit?.cdn}
          use={use}
        />
      </View>
      <CosmeticImage
        onSettled={onFrameSettled}
        type="frame"
        assetId={frame?.assetId}
        art={frame?.art}
        cdn={outfit?.cdn}
        use={use}
      />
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
 * A player's nameplate filling a whole tag edge to edge (Owner 2026-12-22): its scene runs under the avatar, the name
 * and the numbers. The season plates ship as three slices: their plain middle runs under everything and the emblem
 * stands at the free end, `emblemInset` away from the edge. Draws nothing without a nameplate.
 */
export function PlateFill({
  outfit,
  height,
  shade = 0.16,
  mirror,
  emblemInset = 0,
  at,
}: {
  outfit?: EquipmentArt;
  height: number;
  shade?: number;
  /** for a tag laid out right to left */
  mirror?: boolean;
  /** room something else takes at the free end (a rank badge) */
  emblemInset?: number;
  /** where the middle of the scene stands, as a share of the box */
  at?: number;
}) {
  // the emblem is cut for the box's real height, or its lines would not meet the middle's
  const [real, setReal] = useState(height);
  const plate = outfit?.nameplate;
  const p = plateSlices(plate?.art, outfit?.cdn, real, plate?.assetId);
  const scene = pickArt('nameplate', 'match', plate?.art, outfit?.cdn, 'full');
  if (scene?.variant === 'full' && !(plate?.assetId && APP_PLATES[plate.assetId]))
    return (
      <View style={[StyleSheet.absoluteFill, mirror && { transform: [{ scaleX: -1 }] }]} pointerEvents="none">
        <PlateArt uri={scene.uri} at={at} />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: `rgba(8, 18, 74, ${shade})` }]} />
      </View>
    );
  if (!p) return null;
  return (
    <View
      onLayout={(e) => setReal(Math.round(e.nativeEvent.layout.height))}
      style={[StyleSheet.absoluteFill, mirror && { transform: [{ scaleX: -1 }] }]}
      pointerEvents="none"
    >
      {/* two pixels past each edge, so no seam of the tag's own colour shows */}
      <Image
        source={p.mid}
        style={{ position: 'absolute', left: -2, right: -2, top: 0, bottom: 0 }}
        contentFit="fill"
        transition={0}
        accessible={false}
      />
      <Image
        source={p.left}
        style={{ position: 'absolute', right: emblemInset, top: 0, bottom: 0, width: p.leftWidth, opacity: 0.62 }}
        contentFit="fill"
        transition={0}
        accessible={false}
      />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: `rgba(8, 18, 74, ${shade})` }]} />
    </View>
  );
}

/** Whether PlateFill will draw anything for this art (the screen otherwise keeps its plain colour). */
export function hasNameplate(art: CosmeticArt | undefined, cdn: string | null | undefined, assetId?: string) {
  return (
    pickArt('nameplate', 'match', art, cdn, 'full')?.variant === 'full' || plateSlices(art, cdn, 17, assetId) !== null
  );
}
