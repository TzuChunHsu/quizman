import { CutPanel, LeanTabs } from '../src/components/block';
import { GameSwitch } from '../src/components/game-switch';
import { useLocalSearchParams } from 'expo-router';
import { hasAdConfig, privacyOptions } from '../src/lib/rewarded';
/**
 * Settings (NEW-UI-04), opened from the player settings card. Every switch says what it changes (settings.logic.ts) and
 * shows the value the app actually uses, published defaults included. Switches for features the app does not have
 * yet (sound files, analytics) are hidden (SETTING_CAPABILITIES). Account linking, support, sign-out and deletion
 * live here, not on the profile.
 */
import Constants from 'expo-constants';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { router } from 'expo-router';
import { Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { StageMark } from '../src/components/StageMark';
import { stageChrome as ink } from '../src/lib/stage-chrome';
import { SectionTitle } from '../src/components/campus';
import { Dialog, MenuGroup, MenuRow, Segmented, SwitchRow } from '../src/components/game';
import { AccountCenter } from '../src/components/AccountCenter';
import { DELETE_ACCOUNT, deletedAccountText } from '../src/lib/deleted-account.logic';
import { useDeletedAccount } from '../src/state/deleted-account';
import { LinkAccountButtons } from '../src/components/LinkAccountButtons';
import { TransientNotice, Body, Button, Screen } from '../src/components/ui';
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
import { openPushSettings, pushBuilt, removeDevice, usePushPermission } from '../src/lib/push';
import { useLiveOps } from '../src/lib/liveops';
import { returnToSavedGuest, savedGuest, supabase } from '../src/lib/supabase';
import { TEXT_SCALE_STEPS } from '../src/lib/text-scale.logic';
import { useSettingPatch } from '../src/lib/use-settings';
import { useDisplay } from '../src/state/display';
import { useSession } from '../src/state/session';
import { DISPLAY_FONT, font, makeThemedStyles, space } from '../src/theme';

const GROUPS = visibleSettingGroups();
const CHANNELS = [
  { id: 'sound', title: '音訊' },
  { id: 'display', title: '畫面' },
  { id: 'account', title: '帳號' },
  { id: 'push', title: '通知' },
  { id: 'privacy', title: '隱私' },
] as const satisfies ReadonlyArray<{ id: string; title: string }>;
type Channel = (typeof CHANNELS)[number]['id'];

export default function SettingsScreen() {
  const { section } = useLocalSearchParams<{ section?: string }>();
  const [channel, setChannel] = useState<Channel>(section === 'account' ? 'account' : 'sound');
  // the screen can still be open underneath when a 「去綁定」 button leads here again
  useEffect(() => {
    if (section === 'account') setChannel('account');
  }, [section]);
  const styles = useStyles();
  const me = useSession((x) => x.me);
  const display = useDisplay((x) => x.display);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const { settings, patch, saving } = useSettingPatch((text) => setMsg({ kind: 'error', text }));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const pushOffered = useLiveOps().data?.push === true && pushBuilt;
  const permission = usePushPermission();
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
      const { restoreUntil } = await api<{ restoreUntil: string | null }>('/v1/me/delete', {
        method: 'POST',
        body: { confirm: 'DELETE' },
      });
      setConfirmDelete(false);
      if (restoreUntil)
        useDeletedAccount.getState().setNote({
          kind: 'info',
          text: deletedAccountText({ until: Date.parse(restoreUntil), restorable: true }),
        });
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
      <Segmented
        label="設定分類"
        hideLabel
        options={CHANNELS.filter((tab) => tab.id !== 'push' || pushOffered).map((tab) => ({
          value: tab.id,
          label: tab.title,
        }))}
        value={channel}
        onChange={(next) => {
          setMsg(null);
          setChannel(next);
        }}
      />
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
      <TransientNotice notice={msg} />

      {channel === 'sound' && (
        <View style={{ gap: 10 }}>
          {(['bgm', 'sfx'] as const).map((channel) => {
            const label = channel === 'bgm' ? '背景音樂' : '遊戲音效';
            const key = channel === 'bgm' ? 'bgmVolume' : 'sfxVolume';
            const on = toggleValue(settings, display, channel);
            const level = volumePercent(settings, channel);
            return (
              <CutPanel key={channel} style={{ gap: 12 }}>
                <View style={mixerStyles.channelHeader}>
                  <Text style={mixerStyles.channelTitle}>
                    {label}
                    <Text style={mixerStyles.levelText}>{on ? `　${level}%` : '　已關閉'}</Text>
                  </Text>
                  <GameSwitch
                    accessibilityLabel={label}
                    disabled={saving === channel}
                    value={on}
                    onValueChange={(value) => void patch(channel, value)}
                  />
                </View>
                <LeanTabs
                  label={`${label}音量`}
                  options={VOLUME_STEPS.map((step) => ({ value: step as number, label: String(step) }))}
                  value={level}
                  disabled={saving !== null}
                  onChange={(step) => {
                    if (step !== level) void patch(key, step);
                  }}
                />
              </CutPanel>
            );
          })}
          {!!settings.lowPowerMode && <Text style={mixerStyles.note}>省電模式已暫停背景音樂。</Text>}
        </View>
      )}

      {channel === 'account' && me?.isGuest && (
        <>
          <SectionTitle>綁定帳號</SectionTitle>
          <CutPanel cut={14} lip={5} style={styles.panel}>
            <Body>{LINK_REMINDER.body}</Body>
            <LinkAccountButtons />
          </CutPanel>
        </>
      )}

      {channel === 'account' && me && !me.isGuest && display.accountCenterEnabled && (
        <>
          <SectionTitle>帳號與登入</SectionTitle>
          <CutPanel cut={14} lip={5} style={styles.panel}>
            <AccountCenter />
          </CutPanel>
        </>
      )}

      {channel === 'account' && guestSave && (
        <>
          <SectionTitle>{EXISTING_ACCOUNT.savedGuestTitle}</SectionTitle>
          <CutPanel cut={14} lip={5} style={styles.panel}>
            <Body>{EXISTING_ACCOUNT.savedGuestBody}</Body>
            <Button
              label={EXISTING_ACCOUNT.returnToGuest}
              kind="secondary"
              busy={returning}
              onPress={() => void backToGuest()}
            />
          </CutPanel>
        </>
      )}

      {channel === 'push' && permission.state !== 'granted' && (
        <CutPanel cut={14} lip={5} style={styles.panel}>
          <Body>手機的通知還沒打開，現在收不到朋友的邀請。</Body>
          <Button
            label="打開通知"
            onPress={() => void (permission.state === 'undetermined' ? permission.ask() : openPushSettings())}
          />
        </CutPanel>
      )}

      {GROUPS.filter((g) =>
        g.volume
          ? channel === 'sound'
          : g.title === '畫面'
            ? channel === 'display'
            : g.title === '通知'
              ? channel === 'push' && permission.state === 'granted'
              : channel === 'privacy',
      ).map((g) => (
        <View key={g.title} style={{ gap: space.sm }}>
          <SectionTitle>{g.volume ? '進階音效與震動' : g.title}</SectionTitle>
          <CutPanel cut={14} lip={5} style={styles.panel}>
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
          </CutPanel>
        </View>
      ))}

      {channel === 'account' && (
        <>
          <SectionTitle>聯絡客服</SectionTitle>
          <CutPanel cut={14} lip={5} style={styles.panel}>
            <Body small>
              遇到題目錯誤、扣款問題或帳號狀況，請寄信給 {STUDIO_CONTACT.studio}
              ，寫下發生的時間和畫面上的訊息，比較好查。
            </Body>
            <Text style={styles.contact} selectable accessibilityLabel={`客服信箱 ${STUDIO_CONTACT.email}`}>
              {STUDIO_CONTACT.email}
            </Text>
            <Button label="寫信給客服" kind="secondary" onPress={() => void writeToStudio()} />
          </CutPanel>
        </>
      )}
      {channel === 'privacy' && (
        <MenuGroup>
          <MenuRow
            first
            label="題目圖片授權"
            onPress={() => void Linking.openURL(`${APP_CONFIG.apiUrl}/image-credits`)}
          />
        </MenuGroup>
      )}
      {channel === 'privacy' && legalLinks(APP_CONFIG.privacyUrl, APP_CONFIG.termsUrl).length > 0 && (
        <>
          <SectionTitle>條款與隱私</SectionTitle>
          <MenuGroup>
            {legalLinks(APP_CONFIG.privacyUrl, APP_CONFIG.termsUrl).map((l, i) => (
              <MenuRow key={l.url} first={i === 0} label={l.label} onPress={() => void Linking.openURL(l.url)} />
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
              <MenuRow first label="輸入兌換碼" onPress={() => router.push('/redeem')} />
            </MenuGroup>
          </>
        )}

      {channel === 'account' && display.referralsEnabled && (
        <>
          <SectionTitle>推薦邀請碼</SectionTitle>
          <MenuGroup>
            <MenuRow first label="填寫朋友的推薦碼" onPress={() => router.push('/referral')} />
          </MenuGroup>
        </>
      )}

      {channel === 'account' && (
        <>
          <SectionTitle>帳號操作</SectionTitle>
          <MenuGroup>
            <MenuRow first label="登出" onPress={() => void removeDevice().finally(() => supabase.auth.signOut())} />
            <MenuRow label="刪除帳號" danger onPress={() => setConfirmDelete(true)} />
          </MenuGroup>
        </>
      )}
      {channel === 'sound' && (
        <MenuGroup>
          <MenuRow first label="音樂授權" onPress={() => router.push('/music-credits')} />
        </MenuGroup>
      )}
      <StageMark compact />
      <Text style={styles.version}>版本 {version}</Text>

      <Dialog visible={confirmDelete} title="刪除帳號？" onClose={() => setConfirmDelete(false)}>
        {DELETE_ACCOUNT[me && !me.isGuest ? 'linked' : 'guest'].map((line) => (
          <Body key={line}>{line}</Body>
        ))}
        <Button label="確認刪除" kind="danger" busy={deleting} onPress={() => void deleteAccount()} />
        <Button label="先不要" kind="quiet" onPress={() => setConfirmDelete(false)} />
      </Dialog>
    </Screen>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    panel: { paddingHorizontal: space.md, paddingVertical: space.md, gap: space.md },
    ruleTop: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line, paddingTop: space.sm },
    contact: { color: palette.ink, fontSize: font.body, fontFamily: DISPLAY_FONT },
    version: {
      fontFamily: DISPLAY_FONT,
      color: palette.inkSoft,
      fontSize: font.caption,
      textAlign: 'center',
      marginTop: space.sm,
    },
  }),
);

const mixerStyles = StyleSheet.create({
  channelHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 44 },
  channelTitle: { flex: 1, color: ink.ink, fontSize: 21, lineHeight: 29, fontFamily: DISPLAY_FONT },
  levelText: { color: '#FFE27A', fontFamily: DISPLAY_FONT, fontVariant: ['tabular-nums'] },
  note: { fontFamily: DISPLAY_FONT, color: ink.soft, fontSize: 15 },
});
