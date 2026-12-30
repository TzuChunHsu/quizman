/**
 * The picture of a question. It always fills its frame edge to edge: the picture itself is shown whole, and the space
 * beside a tall one is a soft copy of the same picture instead of blank bars. A tap opens it full screen, with pinch to
 * zoom on iOS; the clock keeps running, and the page says so.
 */
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { DISPLAY_FONT } from '../theme';
import { serverClock } from '../lib/api';
import { Icon } from './icons';

export function QuestionPicture({
  media,
  height,
  radius = 0,
  live = true,
  deadline,
}: {
  media: { url: string; alt: string };
  /** left out: the picture takes the room its parent has */
  height?: number;
  radius?: number;
  /** the question's clock is running */
  live?: boolean;
  deadline?: string | number | null;
}) {
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [retry, setRetry] = useState(0);
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    setOpen(false);
    setZoom(1);
    setState('loading');
  }, [media.url]);
  useEffect(() => {
    if (!live) setOpen(false);
  }, [live]);
  const [open, setOpen] = useState(false);
  const window = useWindowDimensions();
  // the frame, the soft copy behind it and the full-screen view are one download; the link is new for every question,
  // so nothing is written to the phone's disk
  const source = { uri: media.url };
  return (
    <>
      <Pressable
        testID="question-media"
        accessibilityRole="imagebutton"
        accessibilityLabel={media.alt || '題目圖片'}
        accessibilityHint={state === 'error' ? '重新載入圖片' : '放大圖片'}
        onPress={() => {
          if (state === 'error') {
            setState('loading');
            setRetry((i) => i + 1);
          } else {
            setZoom(1);
            setOpen(true);
          }
        }}
        style={[s.frame, height === undefined ? { flex: 1 } : { height }, { borderRadius: radius }]}
      >
        <Image
          source={source}
          cachePolicy="memory"
          style={s.fill}
          contentFit="cover"
          blurRadius={22}
          transition={0}
          accessible={false}
        />
        <View style={[s.fill, s.veil]} />
        <Image
          source={source}
          key={media.url + ':' + retry}
          onError={() => setState('error')}
          onLoad={() => setState('ready')}
          recyclingKey={media.url}
          cachePolicy="memory"
          style={s.fill}
          contentFit="contain"
          transition={0}
          accessible={false}
        />
        {state !== 'ready' ? (
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              { alignItems: 'center', justifyContent: 'center', backgroundColor: '#102049D9' },
            ]}
          >
            {state === 'error' ? (
              <Text style={s.retry}>圖片載入失敗，點一下重試</Text>
            ) : (
              <ActivityIndicator color="#FFDC67" />
            )}
          </View>
        ) : null}
        <View style={s.zoom} pointerEvents="none">
          <Icon name="search" size={20} />
        </View>
      </Pressable>
      {open ? (
        <Modal transparent visible animationType="fade" onRequestClose={() => setOpen(false)}>
          <View style={s.full}>
            <ScrollView
              horizontal
              scrollEnabled={Platform.OS === 'android' && zoom > 1}
              contentContainerStyle={s.fullContent}
            >
              <ScrollView
                style={{ width: window.width * zoom }}
                contentContainerStyle={[s.fullContent, { width: window.width * zoom }]}
                maximumZoomScale={Platform.OS === 'ios' ? 4 : 1}
                centerContent
                showsVerticalScrollIndicator={false}
                showsHorizontalScrollIndicator={false}
              >
                <Pressable accessibilityRole="button" accessibilityLabel="關閉放大圖片" onPress={() => setOpen(false)}>
                  <Image
                    source={source}
                    cachePolicy="memory"
                    style={{ width: window.width * zoom, height: window.height * 0.8 * zoom }}
                    contentFit="contain"
                    transition={0}
                    accessibilityLabel={media.alt}
                  />
                </Pressable>
              </ScrollView>
            </ScrollView>
            {live && deadline != null ? <ImageTime deadline={deadline} /> : null}
            {Platform.OS === 'android' ? (
              <Pressable
                style={s.magnify}
                accessibilityRole="button"
                onPress={() => setZoom((z) => (z >= 4 ? 1 : z * 2))}
              >
                <Text style={s.retry}>{zoom >= 4 ? '還原' : '放大 ' + zoom * 2 + '×'}</Text>
              </Pressable>
            ) : null}
            <Text style={s.close} pointerEvents="none">
              {live ? '點一下回到題目，時間還在跑' : '點一下關閉'}
            </Text>
          </View>
        </Modal>
      ) : null}
    </>
  );
}

function ImageTime({ deadline }: { deadline: string | number }) {
  const left = () => Math.ceil(serverClock.remainingMs(deadline) / 1000);
  const [seconds, setSeconds] = useState(left);
  useEffect(() => {
    const t = setInterval(() => setSeconds(Math.ceil(serverClock.remainingMs(deadline) / 1000)), 150);
    return () => clearInterval(t);
  }, [deadline]);
  return (
    <Text style={[s.close, { top: 64, bottom: undefined, backgroundColor: seconds <= 3 ? '#AD1932' : '#122658' }]}>
      剩下 {seconds} 秒
    </Text>
  );
}
const s = StyleSheet.create({
  retry: { fontFamily: DISPLAY_FONT, color: '#FFF3C7', fontSize: 16 },
  magnify: { position: 'absolute', top: 64, right: 12, padding: 12, backgroundColor: '#18469B', borderRadius: 9 },
  frame: { width: '100%', overflow: 'hidden', backgroundColor: '#E8EEFF' },
  fill: { position: 'absolute', left: 0, top: 0, width: '100%', height: '100%' },
  veil: { backgroundColor: 'rgba(18, 44, 134, 0.18)' },
  zoom: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    width: 34,
    height: 34,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0B1B5EC4',
  },
  full: { flex: 1, backgroundColor: '#050C34F5' },
  fullContent: { flexGrow: 1, alignItems: 'center', justifyContent: 'center' },
  close: {
    position: 'absolute',
    bottom: 54,
    alignSelf: 'center',
    color: '#FFFFFF',
    fontFamily: DISPLAY_FONT,
    fontSize: 17,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 7,
    backgroundColor: '#1B3FA9',
    overflow: 'hidden',
  },
});
