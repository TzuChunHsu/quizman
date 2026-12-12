/**
 * Friend rooms: join with a six-character code, or open a room. The choices offered come from the published room
 * config (room.* — player limit, question counts, per-mode times); the server validates them again on create.
 */
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { Chip, SectionTitle } from '../src/components/campus';
import { Segmented } from '../src/components/game';
import { Banner, Body, Button, Screen } from '../src/components/ui';
import { api, errorText } from '../src/lib/api';
import { isRoomCode, normalizeRoomCode, playerSteps, secondsText } from '../src/lib/room.logic';
import type { AnswerMode } from '../src/lib/types';
import { useDisplay } from '../src/state/display';
import { useMatchTicket } from '../src/state/match';
import { DISPLAY_FONT, font, lip, usePalette, makeThemedStyles, radius, space } from '../src/theme';

const MAX_TOPICS = 10;

export default function Room() {
  const palette = usePalette();
  const styles = useStyles();
  const labels = useDisplay((x) => x.display.ui.answerModeLabels);
  const opts = useDisplay((x) => x.display.room);
  const router = useRouter();
  const setTicket = useMatchTicket((s) => s.set);
  const topics = useQuery({
    queryKey: ['topics'],
    queryFn: () => api<{ topics: { topicId: string; name: string }[] }>('/v1/topics'),
  });
  const [mode, setMode] = useState<AnswerMode>('MULTIPLE_CHOICE');
  const [topicIds, setTopicIds] = useState<string[]>([]);
  const [count, setCount] = useState<10 | 15 | 20 | 30>(
    opts.allowedQuestionCounts.includes(10) ? 10 : (opts.allowedQuestionCounts[0] ?? 10),
  );
  const [timeMs, setTimeMs] = useState<number>(opts.defaultTimeMs.MULTIPLE_CHOICE);
  const seats = playerSteps(opts.maxPlayers);
  const [maxPlayers, setMaxPlayers] = useState<number>(seats.includes(8) ? 8 : (seats[seats.length - 1] ?? 2));
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<'join' | 'create' | null>(null);

  const pickMode = (m: AnswerMode) => {
    setMode(m);
    setTimeMs(opts.defaultTimeMs[m]); // times differ per mode; a mode switch resets to that mode's default
  };

  const create = async () => {
    setErr(null);
    setBusy('create');
    try {
      const r = await api<{ roomId: string; code: string; inviteUrl: string; ws: { url: string; ticket: string } }>(
        '/v1/rooms',
        {
          method: 'POST',
          body: {
            answerMode: mode,
            topicIds,
            difficulty: 'MIXED',
            questionCount: count,
            timeLimitMs: timeMs,
            maxPlayers,
          },
        },
      );
      setTicket({ roomId: r.roomId, url: r.ws.url, ticket: r.ws.ticket, code: r.code, inviteUrl: r.inviteUrl });
      router.push(`/match/${r.roomId}`);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  const join = async () => {
    setErr(null);
    setBusy('join');
    try {
      const r = await api<{ roomId: string; ws: { url: string; ticket: string } }>('/v1/rooms/join', {
        method: 'POST',
        body: { code },
      });
      setTicket({ roomId: r.roomId, url: r.ws.url, ticket: r.ws.ticket });
      router.push(`/match/${r.roomId}`);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen
      footer={
        <Button
          label={topicIds.length === 0 ? '先選至少一個主題' : '開房'}
          icon="door"
          busy={busy === 'create'}
          disabled={topicIds.length === 0}
          onPress={() => void create()}
        />
      }
    >
      {err && <Banner kind="error" text={err} />}

      <SectionTitle>有房號？直接進去</SectionTitle>
      <View style={styles.join}>
        <TextInput
          value={code}
          onChangeText={(t) => setCode(normalizeRoomCode(t))}
          autoCapitalize="characters"
          autoCorrect={false}
          autoComplete="off"
          maxLength={6}
          placeholder="6 碼房號"
          placeholderTextColor={palette.inkSoft}
          accessibilityLabel="房號，6 碼英文和數字"
          returnKeyType="go"
          onSubmitEditing={() => isRoomCode(code) && void join()}
          style={[styles.code, code ? styles.codeFilled : null]}
        />
        <View style={{ width: 104 }}>
          <Button
            label="加入"
            kind="secondary"
            compact
            busy={busy === 'join'}
            onPress={() => void join()}
            disabled={!isRoomCode(code)}
          />
        </View>
      </View>

      <SectionTitle>開新房間</SectionTitle>
      <View style={styles.panel}>
        <Segmented
          label="作答方式（整局固定）"
          options={[
            { value: 'MULTIPLE_CHOICE' as AnswerMode, label: labels.MULTIPLE_CHOICE },
            { value: 'TEXT_ENTRY' as AnswerMode, label: labels.TEXT_ENTRY },
          ]}
          value={mode}
          onChange={pickMode}
        />
        <Segmented
          label="題數"
          options={opts.allowedQuestionCounts.map((n) => ({ value: n, label: `${n} 題` }))}
          value={count}
          onChange={setCount}
        />
        <Segmented
          label="每題時間"
          options={opts.allowedTimesMs[mode].map((ms) => ({ value: ms, label: secondsText(ms) }))}
          value={timeMs}
          onChange={setTimeMs}
        />
        <Segmented
          label="人數上限"
          options={seats.map((n) => ({ value: n, label: `${n}` }))}
          value={maxPlayers}
          onChange={setMaxPlayers}
        />
      </View>

      <SectionTitle right={<Text style={styles.count}>{`${topicIds.length} / ${MAX_TOPICS}`}</Text>}>
        出題範圍
      </SectionTitle>
      <Body muted small>
        可以選好幾科，題目會從這些主題混合出。
      </Body>
      <View style={styles.chips}>
        {topics.data?.topics.map((t) => {
          const on = topicIds.includes(t.topicId);
          return (
            <Chip
              key={t.topicId}
              label={t.name}
              selected={on}
              onPress={() =>
                setTopicIds((ids) =>
                  on ? ids.filter((x) => x !== t.topicId) : ids.length >= MAX_TOPICS ? ids : [...ids, t.topicId],
                )
              }
            />
          );
        })}
      </View>
      {topics.error ? <Banner kind="error" text={errorText(topics.error)} /> : null}
    </Screen>
  );
}

export async function shareInvite(code: string, url: string) {
  await Share.share({ message: `來 QuizMan 考考你一起比賽！房號 ${code}\n${url}` });
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    join: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
    code: {
      flex: 1,
      minHeight: 56,
      borderWidth: 2,
      borderColor: palette.navy,
      borderBottomWidth: 2 + lip.sm,
      borderRadius: radius.md,
      paddingHorizontal: space.md,
      backgroundColor: palette.plaster,
      color: palette.navy,
      fontSize: font.lead,
    },
    codeFilled: { fontFamily: DISPLAY_FONT, fontSize: font.title, letterSpacing: 8 },
    panel: {
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.sm,
      padding: space.md,
      gap: space.md,
    },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    count: { color: palette.inkSoft, fontFamily: DISPLAY_FONT, fontSize: font.body },
  }),
);
