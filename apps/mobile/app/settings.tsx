import { useHomeThemes } from '../src/lib/cosmetics';
import { hasAdConfig, privacyOptions } from '../src/lib/rewarded';
/**
 * Settings (NEW-UI-04), opened from the gear on 我的. Every switch says what it changes (settings.logic.ts) and
 * shows the value the app actually uses, published defaults included. Switches for features the app does not have
 * yet (sound files, analytics) are hidden (SETTING_CAPABILITIES). Account linking, support, sign-out and deletion
 * live here, not on the profile.
 */
import Constants from 'expo-constants';
import { Image } from 'expo-image';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { router } from 'expo-router';
import { Linking, Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { StageMark } from '../src/components/StageMark';
import { Icon, type IconName } from '../src/components/icons';
import { stageChrome as ink } from '../src/lib/stage-chrome';
import { SectionTitle } from '../src/components/campus';
import { Dialog, MenuGroup, MenuRow, Segmented, SwitchRow } from '../src/components/game';
import { AccountCenter } from '../src/components/AccountCenter';
import { LinkAccountButtons } from '../src/components/LinkAccountButtons';
import { Banner, Body, Button, Screen } from '../src/components/ui';
import { EXISTING_ACCOUNT, type SavedGuest } from '../src/lib/account-link.logic';
import { api, errorText } from '../src/lib/api';
import { legalLinks, STUDIO_CONTACT, supportMailUrl } from '../src/lib/contact.logic';
import { APP_CONFIG } from '../src/lib/config';
import { LINK_REMINDER } from '../src/lib/link-reminder.logic';
import { redeemEntryVisible } from '../src/lib/redeem.logic';
import {
  toggleDisabled,
  toggleValue,
  visibleSettingGroups,
  volumePercent,
  VOLUME_STEPS,
} from '../src/lib/settings.logic';
import { returnToSavedGuest, savedGuest, supabase } from '../src/lib/supabase';
import { TEXT_SCALE_STEPS } from '../src/lib/text-scale.logic';
import { useSettingPatch } from '../src/lib/use-settings';
import { useDisplay } from '../src/state/display';
import { useSession } from '../src/state/session';
import { useScheme, font, lip, makeThemedStyles, radius, space } from '../src/theme';

const GROUPS = visibleSettingGroups();
const CHANNELS = [
  { id: 'sound', title: '音訊', icon: 'bell' },
  { id: 'display', title: '畫面', icon: 'image' },
  { id: 'account', title: '帳號', icon: 'idcard' },
  { id: 'privacy', title: '隱私', icon: 'lock' },
] as const satisfies ReadonlyArray<{ id: string; title: string; icon: IconName }>;
type Channel = (typeof CHANNELS)[number]['id'];

export default function SettingsScreen() {
  const [channel, setChannel] = useState<Channel>('sound');
  const themes = useHomeThemes(channel === 'display');
  const styles = useStyles();
  const me = useSession((x) => x.me);
  const display = useDisplay((x) => x.display);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const { settings, patch, saving } = useSettingPatch((text) => setMsg({ kind: 'error', text }));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const scheme = useScheme();
  const version = Constants.expoConfig?.version ?? '—';
  const qc = useQueryClient();
  const [guestSave, setGuestSave] = useState<SavedGuest | null>(null);
  const [returning, setReturning] = useState(false);

  // guest rule 4: a guest who switched to an existing account can come back to the guest progress on this device
  useEffect(() => {
    if (!me || me.isGuest) return setGuestSave(null);
    void savedGuest().then(setGuestSave);
  }, [me]);

  const backToGuest = async () => {
    setReturning(true);
    try {
      if (await returnToSavedGuest()) {
        qc.clear();
        setGuestSave(null);
      } else setMsg({ kind: 'error', text: EXISTING_ACCOUNT.savedGuestGone });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setReturning(false);
    }
  };

  // P0-06: no in-app ticket form; the player's own mail app opens a draft to the studio's contact address
  const writeToStudio = async () => {
    const url = supportMailUrl(version, me && !me.isGuest ? me.publicAlias : null);
    try {
      await Linking.openURL(url);
    } catch {
      setMsg({ kind: 'error', text: `無法開啟郵件 App，請寄信到 ${STUDIO_CONTACT.email}。` });
    }
  };

  const deleteAccount = async () => {
    setDeleting(true);
    try {
      await api('/v1/me/delete', { method: 'POST', body: { confirm: 'DELETE' } });
      setConfirmDelete(false);
      await supabase.auth.signOut();
    } catch (e) {
      setConfirmDelete(false);
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Screen>
      <View style={mixerStyles.selector} accessibilityLabel="設定分類">
        {CHANNELS.map((tab) => (
          <Pressable
            key={tab.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab.id === channel }}
            onPress={() => {
              setMsg(null);
              setChannel(tab.id);
            }}
            style={({ pressed }) => [
              mixerStyles.selectorKey,
              tab.id === channel && mixerStyles.selectorActive,
              pressed && mixerStyles.pressedStep,
            ]}
          >
            <Icon name={tab.icon} size={19} color={tab.id === channel ? ink.gold : ink.soft} />
            <Text style={[mixerStyles.selectorText, tab.id === channel && mixerStyles.selectorTextActive]}>
              {tab.title}
            </Text>
          </Pressable>
        ))}
      </View>
      {channel === 'privacy' && hasAdConfig && (
        <Button
          kind="quiet"
          label="廣告隱私選項"
          onPress={() =>
            void privacyOptions()
              .then((shown) => {
                if (!shown) setMsg({ kind: 'success', text: '目前沒有需要調整的廣告隱私選項。' });
              })
              .catch(() => setMsg({ kind: 'error', text: '目前無法載入隱私選項。' }))
          }
        />
      )}
      {msg && <Banner kind={msg.kind} text={msg.text} />}

      {channel === 'sound' && (
        <View style={mixerStyles.deck}>
          <View style={mixerStyles.deckHeader}>
            <Image
              source={require('../assets/round2/studio-settings-console.webp')}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              contentPosition="right"
              accessible={false}
            />
            <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#090F1B80' }]} />
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={mixerStyles.levels}
            >
              {[8, 16, 11, 21].map((height) => (
                <View key={height} style={[mixerStyles.level, { height }]} />
              ))}
            </View>
            <View style={mixerStyles.deckTitle}>
              <Text style={mixerStyles.kicker}>舞台控制台</Text>
              <Text accessibilityRole="header" style={mixerStyles.heading}>
                聲音設定
              </Text>
            </View>
          </View>
          {(['bgm', 'sfx'] as const).map((channel) => {
            const label = channel === 'bgm' ? '背景音樂' : '遊戲音效';
            const key = channel === 'bgm' ? 'bgmVolume' : 'sfxVolume';
            const on = toggleValue(settings, display, channel);
            const level = volumePercent(settings, channel);
            return (
              <View key={channel} style={mixerStyles.channel}>
                <View style={mixerStyles.channelHeader}>
                  <View style={mixerStyles.channelInfo}>
                    <Text style={mixerStyles.channelTitle}>{label}</Text>
                    <Text style={mixerStyles.levelText}>{`${level}%${on ? '' : ' · 已關閉'}`}</Text>
                  </View>
                  <Switch
                    accessibilityLabel={label}
                    disabled={saving === channel}
                    value={on}
                    trackColor={{ false: '#465B78', true: '#CC9540' }}
                    thumbColor="#FFF4DB"
                    onValueChange={(value) => void patch(channel, value)}
                  />
                </View>
                <View style={mixerStyles.steps}>
                  {VOLUME_STEPS.map((step) => {
                    const selected = step === level;
                    return (
                      <Pressable
                        key={step}
                        accessibilityRole="button"
                        accessibilityLabel={`${label}，${step}%`}
                        accessibilityState={{ selected, disabled: saving !== null }}
                        disabled={saving !== null}
                        onPress={() => {
                          if (!selected) void patch(key, step);
                        }}
                        style={({ pressed }) => [
                          mixerStyles.step,
                          selected && mixerStyles.selectedStep,
                          pressed && mixerStyles.pressedStep,
                        ]}
                      >
                        <Text style={[mixerStyles.stepText, selected && mixerStyles.selectedStepText]}>{step}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            );
          })}
          {!!settings.lowPowerMode && <Text style={mixerStyles.note}>省電模式已暫停背景音樂。</Text>}
        </View>
      )}

      {channel === 'account' && me?.isGuest && (
        <>
          <SectionTitle>綁定帳號</SectionTitle>
          <View style={styles.panel}>
            <Body>{LINK_REMINDER.body}</Body>
            <LinkAccountButtons />
          </View>
        </>
      )}

      {channel === 'account' && me && !me.isGuest && display.accountCenterEnabled && (
        <>
          <SectionTitle>帳號與登入</SectionTitle>
          <View style={styles.panel}>
            <AccountCenter />
          </View>
        </>
      )}

      {channel === 'account' && guestSave && (
        <>
          <SectionTitle>{EXISTING_ACCOUNT.savedGuestTitle}</SectionTitle>
          <View style={styles.panel}>
            <Body>{EXISTING_ACCOUNT.savedGuestBody}</Body>
            <Button
              label={EXISTING_ACCOUNT.returnToGuest}
              kind="secondary"
              busy={returning}
              onPress={() => void backToGuest()}
            />
          </View>
        </>
      )}

      {channel === 'display' && (
        <>
          <SectionTitle>外觀與主題</SectionTitle>
          <MenuGroup>
            <Segmented
              label="App 外觀"
              options={
                [
                  { value: 'system', label: '跟隨系統' },
                  { value: 'light', label: '日間' },
                  { value: 'dark', label: '夜間' },
                ] as const
              }
              value={settings.theme ?? 'system'}
              disabled={saving === 'theme'}
              onChange={(v) => void patch('theme', v)}
            />
            {themes.data?.enabled && (
              <>
                <Body small muted>
                  已裝備的首頁主題會優先套用在大廳，其餘畫面使用上方設定。
                </Body>
                <MenuRow
                  icon="grid"
                  label="選購首頁主題"
                  onPress={() => router.push({ pathname: '/shop', params: { category: 'home_theme' } })}
                />
                <MenuRow
                  icon="idcard"
                  label="管理已擁有的主題"
                  onPress={() => router.push({ pathname: '/wardrobe', params: { category: 'home_theme' } })}
                />
              </>
            )}
          </MenuGroup>
        </>
      )}
      {GROUPS.filter((g) =>
        g.volume ? channel === 'sound' : g.title === '畫面' ? channel === 'display' : channel === 'privacy',
      ).map((g) => (
        <View key={g.title} style={{ gap: space.sm }}>
          <SectionTitle>{g.volume ? '進階音效與震動' : g.title}</SectionTitle>
          <View style={styles.panel}>
            {g.toggles
              .filter(({ key }) => key !== 'bgm' && key !== 'sfx')
              .map((t, i) => (
                <SwitchRow
                  key={t.key}
                  first={i === 0}
                  label={t.label}
                  effect={t.effect}
                  value={toggleValue(settings, display, t.key)}
                  disabled={toggleDisabled(settings, display, t)}
                  onChange={(v) => void patch(t.key, v)}
                />
              ))}
            {g.textSize && (
              <View style={g.toggles.length > 0 ? styles.ruleTop : undefined}>
                <Segmented
                  label="文字大小"
                  options={TEXT_SCALE_STEPS}
                  value={settings.textScale ?? 1}
                  onChange={(v) => void patch('textScale', v)}
                />
              </View>
            )}
          </View>
        </View>
      ))}

      {channel === 'account' && (
        <>
          <SectionTitle>聯絡客服</SectionTitle>
          <View style={styles.panel}>
            <Body muted small>
              遇到題目錯誤、扣款問題或帳號狀況，請寄信給 {STUDIO_CONTACT.studio}
              ，寫下發生的時間和畫面上的訊息，比較好查。
            </Body>
            <Text style={styles.contact} selectable accessibilityLabel={`客服信箱 ${STUDIO_CONTACT.email}`}>
              {STUDIO_CONTACT.email}
            </Text>
            <Button label="寫信給客服" kind="secondary" icon="chat" onPress={() => void writeToStudio()} />
          </View>
        </>
      )}
      {channel === 'privacy' && legalLinks(APP_CONFIG.privacyUrl, APP_CONFIG.termsUrl).length > 0 && (
        <>
          <SectionTitle>條款與隱私</SectionTitle>
          <MenuGroup>
            {legalLinks(APP_CONFIG.privacyUrl, APP_CONFIG.termsUrl).map((l, i) => (
              <MenuRow
                key={l.url}
                first={i === 0}
                icon="book"
                label={l.label}
                onPress={() => void Linking.openURL(l.url)}
              />
            ))}
          </MenuGroup>
        </>
      )}

      {channel === 'account' &&
        redeemEntryVisible({
          enabled: display.redeemEnabled,
          iosEnabled: display.redeemIosEnabled,
          platform: Platform.OS,
          isGuest: me?.isGuest ?? true,
        }) && (
          <>
            <SectionTitle>兌換碼</SectionTitle>
            <MenuGroup>
              <MenuRow first icon="gift" label="輸入兌換碼" onPress={() => router.push('/redeem')} />
            </MenuGroup>
          </>
        )}

      {channel === 'account' && (
        <>
          <SectionTitle>帳號操作</SectionTitle>
          <MenuGroup>
            <MenuRow first icon="logout" label="登出" onPress={() => void supabase.auth.signOut()} />
            <MenuRow icon="trash" label="刪除帳號" danger onPress={() => setConfirmDelete(true)} />
          </MenuGroup>
        </>
      )}
      <StageMark compact darkInk={scheme === 'light'} />
      <Text style={styles.version}>版本 {version}</Text>

      <Dialog visible={confirmDelete} title="刪除帳號？" onClose={() => setConfirmDelete(false)}>
        <Body>帳號、暱稱、收藏與紀錄會被刪除，無法復原。交易紀錄依法保留去識別化資料。</Body>
        <Button label="確認刪除" kind="danger" icon="trash" busy={deleting} onPress={() => void deleteAccount()} />
        <Button label="先不要" kind="quiet" onPress={() => setConfirmDelete(false)} />
      </Dialog>
    </Screen>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    panel: {
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      borderWidth: 1,
      borderColor: palette.line,
      borderBottomWidth: 1 + lip.sm,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      gap: space.sm,
    },
    ruleTop: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line, paddingTop: space.sm },
    contact: { color: palette.ink, fontSize: font.body, fontWeight: '700' },
    version: { color: palette.inkSoft, fontSize: font.caption, textAlign: 'center', marginTop: space.sm },
  }),
);

const mixerStyles = StyleSheet.create({
  selector: {
    flexDirection: 'row',
    gap: 4,
    padding: 4,
    borderRadius: 14,
    backgroundColor: ink.shell,
    borderWidth: 1,
    borderColor: ink.seam,
  },
  selectorKey: {
    minHeight: 52,
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: 3,
    borderBottomColor: 'transparent',
    borderRadius: 8,
    gap: 2,
  },
  selectorActive: { backgroundColor: ink.panel, borderBottomColor: ink.gold },
  selectorText: { color: ink.soft, fontSize: 13, fontWeight: '800', textAlign: 'center' },
  selectorTextActive: { color: ink.gold },
  deck: {
    backgroundColor: '#101C30',
    borderColor: '#795D32',
    borderWidth: 1,
    borderBottomWidth: 4,
    borderRadius: 18,
    padding: 14,
    gap: 12,
  },
  deckHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 98,
    aspectRatio: 1080 / 400,
    width: '100%',
    padding: 10,
    borderRadius: 10,
    overflow: 'hidden',
  },
  deckTitle: { flex: 1, maxWidth: '60%', gap: 2 },
  levels: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 4,
    padding: 8,
    borderRadius: 8,
    backgroundColor: '#263653',
  },
  level: { width: 3, backgroundColor: '#ECC875', borderRadius: 2 },
  kicker: { color: '#EAC371', fontWeight: '800', fontSize: 11, letterSpacing: 0.6 },
  heading: { color: '#FDF4E4', fontWeight: '900', fontSize: 22 },
  channel: {
    borderWidth: 1,
    borderColor: '#3E536E',
    borderRadius: 12,
    backgroundColor: '#192A43',
    padding: 10,
    gap: 8,
  },
  channelHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 44 },
  channelInfo: { flex: 1, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  channelTitle: { color: '#FDF4E4', fontSize: 16, fontWeight: '800' },
  levelText: { color: '#F1C872', fontSize: 14, fontWeight: '800', fontVariant: ['tabular-nums'] },
  steps: { flexDirection: 'row', gap: 5 },
  step: {
    flex: 1,
    minHeight: 44,
    backgroundColor: '#253A59',
    borderColor: '#5B7293',
    borderRadius: 7,
    borderWidth: 1,
    borderBottomWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectedStep: { backgroundColor: '#F1C872', borderColor: '#BF893D' },
  pressedStep: { opacity: 0.8 },
  stepText: { fontSize: 14, color: '#F8F2E8', fontWeight: '900', fontVariant: ['tabular-nums'] },
  selectedStepText: { color: '#16243C' },
  note: { color: '#EECF9C', fontSize: 13 },
});
