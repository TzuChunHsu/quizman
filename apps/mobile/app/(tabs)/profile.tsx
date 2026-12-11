/** Profile & settings (plan §05.1): record (stats, achievements, milestones), nickname, sound/haptics/motion, privacy, account linking, support, deletion. */
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Alert, Switch, TextInput } from 'react-native';
import { Chalk, Chalkboard, ProgressBar, SectionTitle } from '../../src/components/campus';
import { PlayerRecord } from '../../src/components/PlayerRecord';
import { Banner, Body, Button, Card, Row, Screen, Title } from '../../src/components/ui';
import { xpFraction } from '../../src/lib/campus.logic';
import { useDisplay } from '../../src/state/display';
import { api, errorText } from '../../src/lib/api';
import { signInWithProvider, supabase } from '../../src/lib/supabase';
import { TEXT_SCALE_STEPS } from '../../src/lib/text-scale.logic';
import { useSession, type Settings } from '../../src/state/session';
import { colors } from '../../src/theme';

const TOGGLES: [keyof Settings, string][] = [
  ['sfx', '音效'],
  ['feverSfx', 'Fever 音效'],
  ['lockSfx', '鎖定答案音效'],
  ['haptics', '震動回饋'],
  ['reduceMotion', '減少動態效果'],
  ['hideOthersEffects', '隱藏他人特效'],
  ['muteEmotes', '關閉表情'],
  ['leaderboardAlias', '排行榜使用匿名代號'],
  ['lowDataMode', '省流量模式'],
  ['analyticsConsent', '同意匿名使用分析'],
];

export default function Profile() {
  const qc = useQueryClient();
  const { me, settings, setSettings } = useSession();
  const labels = useDisplay((x) => x.display.ui.answerModeLabels);
  const [nick, setNick] = useState(me?.nickname ?? '');
  const [support, setSupport] = useState('');
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const patch = async (k: keyof Settings, v: boolean | number) => {
    const next = { ...settings, [k]: v };
    setSettings(next);
    try {
      await api('/v1/me/settings', { method: 'PATCH', body: { [k]: v } });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  };

  return (
    <Screen edges={[]}>
      {msg && <Banner kind={msg.kind} text={msg.text} />}
      {me && (
        <Chalkboard title={me.nickname} subtitle={me.isGuest ? '訪客帳號' : `代號 ${me.publicAlias}`}>
          <Chalk yellow>
            Lv.{me.xp.level}（{me.xp.toNext === null ? 'MAX' : `${me.xp.intoLevel}/${me.xp.toNext} XP`}）
          </Chalk>
          <ProgressBar fraction={xpFraction(me.xp.intoLevel, me.xp.toNext)} label={`經驗值 Lv.${me.xp.level}`} />
          {me.ratings.length === 0 && <Chalk>本季尚無排位紀錄</Chalk>}
          {me.ratings.map((r) => (
            <Chalk key={r.answerMode}>
              {labels[r.answerMode]}排位 {r.rating}・{r.wins} 勝 {r.losses} 敗 {r.draws} 和
            </Chalk>
          ))}
        </Chalkboard>
      )}
      {me && <PlayerRecord />}
      <SectionTitle>帳號與設定</SectionTitle>
      <Card>
        <Body>暱稱{me?.nicknameFreeChange ? '（首次免費修改）' : ''}</Body>
        <TextInput
          value={nick}
          onChangeText={setNick}
          maxLength={16}
          accessibilityLabel="暱稱"
          style={{ borderWidth: 1, borderColor: colors.rule, borderRadius: 8, padding: 10, fontSize: 16 }}
        />
        <Button
          label="更新暱稱"
          onPress={async () => {
            try {
              await api('/v1/me/nickname', { method: 'POST', body: { nickname: nick } });
              setMsg({ kind: 'success', text: '已更新' });
              await qc.invalidateQueries({ queryKey: ['me'] });
            } catch (e) {
              setMsg({ kind: 'error', text: errorText(e) });
            }
          }}
        />
      </Card>
      <Card>
        <Title>設定</Title>
        {TOGGLES.map(([k, label]) => (
          <Row key={k} style={{ justifyContent: 'space-between' }}>
            <Body>{label}</Body>
            <Switch
              value={
                settings[k] === true ||
                (settings[k] === undefined && ['sfx', 'feverSfx', 'lockSfx', 'haptics'].includes(k))
              }
              onValueChange={(v) => patch(k, v)}
              accessibilityLabel={label}
            />
          </Row>
        ))}
        <Body>文字大小</Body>
        <Row style={{ flexWrap: 'wrap' }}>
          {TEXT_SCALE_STEPS.map((t) => (
            <Button
              key={t.value}
              label={t.label}
              kind={(settings.textScale ?? 1) === t.value ? 'primary' : 'secondary'}
              onPress={() => patch('textScale', t.value)}
            />
          ))}
        </Row>
      </Card>
      {me?.isGuest && (
        <Card>
          <Body>綁定帳號以保存進度並解鎖正式模式</Body>
          <Button
            label="綁定 Google"
            onPress={() => signInWithProvider('google').catch((e) => setMsg({ kind: 'error', text: errorText(e) }))}
          />
          <Button
            label="綁定 Facebook"
            kind="secondary"
            onPress={() => signInWithProvider('facebook').catch((e) => setMsg({ kind: 'error', text: errorText(e) }))}
          />
          <Button
            label="綁定 Apple"
            kind="secondary"
            onPress={() => signInWithProvider('apple').catch((e) => setMsg({ kind: 'error', text: errorText(e) }))}
          />
        </Card>
      )}
      <Card>
        <Body>聯絡客服</Body>
        <TextInput
          value={support}
          onChangeText={setSupport}
          maxLength={2000}
          multiline
          placeholder="請描述問題"
          accessibilityLabel="客服問題描述"
          style={{ borderWidth: 1, borderColor: colors.rule, borderRadius: 8, padding: 10, minHeight: 80 }}
        />
        <Button
          label="送出"
          kind="secondary"
          disabled={support.trim().length === 0}
          onPress={async () => {
            try {
              await api('/v1/support', { method: 'POST', body: { category: 'OTHER', message: support.trim() } });
              setSupport('');
              setMsg({ kind: 'success', text: '已送出' });
            } catch (e) {
              setMsg({ kind: 'error', text: errorText(e) });
            }
          }}
        />
        <Button label="登出" kind="secondary" onPress={() => void supabase.auth.signOut()} />
        <Button
          label="刪除帳號"
          kind="danger"
          onPress={() =>
            Alert.alert('刪除帳號', '帳號與個人資料將被刪除且無法復原；交易紀錄依法保留去識別化資料。', [
              { text: '取消', style: 'cancel' },
              {
                text: '確認刪除',
                style: 'destructive',
                onPress: async () => {
                  try {
                    await api('/v1/me/delete', { method: 'POST', body: { confirm: 'DELETE' } });
                    await supabase.auth.signOut();
                  } catch (e) {
                    setMsg({ kind: 'error', text: errorText(e) });
                  }
                },
              },
            ])
          }
        />
      </Card>
    </Screen>
  );
}
