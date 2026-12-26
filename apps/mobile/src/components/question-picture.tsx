/**
 * The picture of a question. It always fills its frame edge to edge: the picture itself is shown whole, and the space
 * beside a tall one is a soft copy of the same picture instead of blank bars. A tap opens it full screen, with pinch to
 * zoom on iOS; the clock keeps running, and the page says so.
 */
import { Image } from 'expo-image';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { DISPLAY_FONT } from '../theme';
import { Icon } from './icons';

export function QuestionPicture({
  media,
  height,
  radius = 0,
  live = true,
}: {
  media: { url: string; alt: string };
  /** left out: the picture takes the room its parent has */
  height?: number;
  radius?: number;
  /** the question's clock is running */
  live?: boolean;
}) {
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
        accessibilityHint="放大圖片"
        onPress={() => setOpen(true)}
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
          recyclingKey={media.url}
          cachePolicy="memory"
          style={s.fill}
          contentFit="contain"
          transition={0}
          accessible={false}
        />
        <View style={s.zoom} pointerEvents="none">
          <Icon name="search" size={20} />
        </View>
      </Pressable>
      {open ? (
        <Modal transparent visible animationType="fade" onRequestClose={() => setOpen(false)}>
          <View style={s.full}>
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={s.fullContent}
              maximumZoomScale={4}
              centerContent
              showsVerticalScrollIndicator={false}
              showsHorizontalScrollIndicator={false}
            >
              <Pressable accessibilityRole="button" accessibilityLabel="關閉放大圖片" onPress={() => setOpen(false)}>
                <Image
                  source={source}
                  cachePolicy="memory"
                  style={{ width: window.width, height: window.height * 0.8 }}
                  contentFit="contain"
                  transition={0}
                  accessibilityLabel={media.alt}
                />
              </Pressable>
            </ScrollView>
            <Text style={s.close} pointerEvents="none">
              {live ? '點一下回到題目，時間還在跑' : '點一下關閉'}
            </Text>
          </View>
        </Modal>
      ) : null}
    </>
  );
}

const s = StyleSheet.create({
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
