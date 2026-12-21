import { useHomeThemes } from '../../src/lib/cosmetics';
import { hasAdConfig, privacyOptions } from '../../src/lib/rewarded';
/**
 * Settings (NEW-UI-04), opened from the gear on 我的. Every switch says what it changes (settings.logic.ts) and
 * shows the value the app actually uses, published defaults included. Switches for features the app does not have
 * yet (sound files, analytics) are hidden (SETTING_CAPABILITIES). Account linking, support, sign-out and deletion
 * live here, not on the profile.
 */
import Constants from 'expo-constants';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { router } from 'expo-router';
import { Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { StageMark } from '../../src/components/StageMark';
import { SectionTitle } from '../../src/components/campus';
import { Dialog, MenuGroup, MenuRow, Segmented, SwitchRow } from '../../src/components/game';
import { AccountCenter } from '../../src/components/AccountCenter';
import { LinkAccountButtons } from '../../src/components/LinkAccountButtons';
import { Banner, Body, Button, Screen } from '../../src/components/ui';
import { EXISTING_ACCOUNT, type SavedGuest } from '../../src/lib/account-link.logic';
import { api, errorText } from '../../src/lib/api';
import { legalLinks, STUDIO_CONTACT, supportMailUrl } from '../../src/lib/contact.logic';
import { APP_CONFIG } from '../../src/lib/config';
import { LINK_REMINDER } from '../../src/lib/link-reminder.logic';
import { redeemEntryVisible } from '../../src/lib/redeem.logic';
import {
  BATTLE_MUSIC,
  toggleDisabled,
  toggleValue,
  visibleSettingGroups,
  VOLUME_STEPS,
} from '../../src/lib/settings.logic';
import { returnToSavedGuest, savedGuest, supabase } from '../../src/lib/supabase';
import { TEXT_SCALE_STEPS } from '../../src/lib/text-scale.logic';
import { useSettingPatch } from '../../src/lib/use-settings';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';
import { useScheme, font, lip, makeThemedStyles, radius, space } from '../../src/theme';

const GROUPS = visibleSettingGroups();

export default function SettingsScreen() {
  const themes = useHomeThemes();
  const styles = useStyles();
  const me = useSession((x) => x.me);
  const display = useDisplay((x) => x.display);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const { settings, patch, saving } = useSettingPatch((text) => setMsg({ kind: 'error', text }));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const soundOn = toggleValue(settings, display, 'sfx');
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
      {hasAdConfig && (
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

      {me?.isGuest && (
        <>
          <SectionTitle>綁定帳號</SectionTitle>
          <View style={styles.panel}>
            <Body>{LINK_REMINDER.body}</Body>
            <LinkAccountButtons />
          </View>
        </>
      )}

      {me && !me.isGuest && display.accountCenterEnabled && (
        <>
          <SectionTitle>帳號與登入</SectionTitle>
          <View style={styles.panel}>
            <AccountCenter />
          </View>
        </>
      )}

      {guestSave && (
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

      <SectionTitle>外觀與主題</SectionTitle>
      <MenuGroup>
        <Segmented
          label="App 外觀"
          options={
            [
              { value: 'system', label: '舞台（預設）' },
              { value: 'light', label: '日間' },
            ] as const
          }
          value={settings.theme === 'light' ? 'light' : 'system'}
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
      {GROUPS.map((g) => (
        <View key={g.title} style={{ gap: space.sm }}>
          <SectionTitle>{g.title}</SectionTitle>
          <View style={styles.panel}>
            {g.toggles.map((t, i) => (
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
            {g.volume && (
              <>
                <Segmented
                  label="音樂音量"
                  options={VOLUME_STEPS}
                  value={settings.musicVolume ?? settings.volume ?? 100}
                  disabled={!toggleValue(settings, display, 'bgm')}
                  onChange={(v) => void patch('musicVolume', v)}
                />
                <Segmented
                  label="對戰配樂"
                  options={BATTLE_MUSIC}
                  value={settings.battleMusic ?? 'arena'}
                  disabled={!toggleValue(settings, display, 'bgm')}
                  onChange={(v) => void patch('battleMusic', v)}
                />
                <Segmented
                  label="音效音量"
                  options={VOLUME_STEPS}
                  value={settings.volume ?? 100}
                  disabled={!soundOn}
                  onChange={(v) => void patch('volume', v)}
                />
              </>
            )}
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

      <SectionTitle>聯絡客服</SectionTitle>
      <View style={styles.panel}>
        <Body muted small>
          遇到題目錯誤、扣款問題或帳號狀況，請寄信給 {STUDIO_CONTACT.studio}，寫下發生的時間和畫面上的訊息，比較好查。
        </Body>
        <Text style={styles.contact} selectable accessibilityLabel={`客服信箱 ${STUDIO_CONTACT.email}`}>
          {STUDIO_CONTACT.email}
        </Text>
        <Button label="寫信給客服" kind="secondary" icon="chat" onPress={() => void writeToStudio()} />
      </View>

      {legalLinks(APP_CONFIG.privacyUrl, APP_CONFIG.termsUrl).length > 0 && (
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

      {redeemEntryVisible({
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

      <SectionTitle>帳號</SectionTitle>
      <MenuGroup>
        <MenuRow first icon="logout" label="登出" onPress={() => void supabase.auth.signOut()} />
        <MenuRow icon="trash" label="刪除帳號" danger onPress={() => setConfirmDelete(true)} />
      </MenuGroup>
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
