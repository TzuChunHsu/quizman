/**
 * Settings (NEW-UI-04), opened from the gear on 我的. Every switch says what it changes (settings.logic.ts) and shows
 * the value the app actually uses, published defaults included. Account linking, support, sign-out and deletion live
 * here, not on the profile.
 */
import { useState } from 'react';
import { Alert, Switch, TextInput } from 'react-native';
import { SectionTitle } from '../src/components/campus';
import { Banner, Body, Button, Card, Row, Screen } from '../src/components/ui';
import { api, errorText } from '../src/lib/api';
import { SETTING_GROUPS, toggleDisabled, toggleValue, VOLUME_STEPS } from '../src/lib/settings.logic';
import { signInWithProvider, supabase } from '../src/lib/supabase';
import { TEXT_SCALE_STEPS } from '../src/lib/text-scale.logic';
import { useSettingPatch } from '../src/lib/use-settings';
import { useDisplay } from '../src/state/display';
import { useSession } from '../src/state/session';
import { colors } from '../src/theme';

export default function SettingsScreen() {
  const me = useSession((x) => x.me);
  const display = useDisplay((x) => x.display);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const { settings, patch } = useSettingPatch((text) => setMsg({ kind: 'error', text }));
  const [support, setSupport] = useState('');
  const soundOn = toggleValue(settings, display, 'sfx');

  return (
    <Screen>
      {msg && <Banner kind={msg.kind} text={msg.text} />}
      {SETTING_GROUPS.map((g) => (
        <Card key={g.title}>
          <SectionTitle>{g.title}</SectionTitle>
          {g.toggles.map((t) => {
            const disabled = toggleDisabled(settings, display, t);
            return (
              <Row key={t.key} style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <Body style={{ flex: 1 }}>
                  {t.label}
                  {'\n'}
                  <Body muted>{t.effect}</Body>
                </Body>
                <Switch
                  value={toggleValue(settings, display, t.key)}
                  disabled={disabled}
                  onValueChange={(v) => void patch(t.key, v)}
                  accessibilityLabel={t.label}
                  accessibilityHint={t.effect}
                />
              </Row>
            );
          })}
          {g.title === '聲音與震動' && (
            <>
              <Body>音量</Body>
              <Row style={{ flexWrap: 'wrap' }}>
                {VOLUME_STEPS.map((v) => (
                  <Button
                    key={v.value}
                    label={v.label}
                    disabled={!soundOn}
                    kind={(settings.volume ?? 100) === v.value ? 'primary' : 'secondary'}
                    onPress={() => void patch('volume', v.value)}
                  />
                ))}
              </Row>
            </>
          )}
          {g.title === '畫面' && (
            <>
              <Body>文字大小</Body>
              <Row style={{ flexWrap: 'wrap' }}>
                {TEXT_SCALE_STEPS.map((t) => (
                  <Button
                    key={t.value}
                    label={t.label}
                    kind={(settings.textScale ?? 1) === t.value ? 'primary' : 'secondary'}
                    onPress={() => void patch('textScale', t.value)}
                  />
                ))}
              </Row>
            </>
          )}
        </Card>
      ))}

      {me?.isGuest && (
        <Card>
          <SectionTitle>帳號連結</SectionTitle>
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
        <SectionTitle>聯絡客服</SectionTitle>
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
      </Card>

      <Card>
        <SectionTitle>帳號</SectionTitle>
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
