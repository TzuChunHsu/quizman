/**
 * Settings page model (NEW-UI-04). Each switch lists what it changes, so the page can say so and tests can hold the
 * app to it. Values the player never touched fall back to the published defaults (presentation.audioDefault /
 * hapticsDefault) exactly as the feedback code does, so a switch never shows "on" while the sound is off.
 */
import type { DisplayConfig } from './remote-config.logic';

export interface SettingsLike {
  bgm?: boolean;
  sfx?: boolean;
  feverSfx?: boolean;
  lockSfx?: boolean;
  volume?: number;
  bgmVolume?: number;
  sfxVolume?: number;
  haptics?: boolean;
  reduceMotion?: boolean;
  lowPowerMode?: boolean;
  hideOthersEffects?: boolean;
  muteEmotes?: boolean;
  leaderboardAlias?: boolean;
  lowDataMode?: boolean;
  prefetchArt?: boolean;
  analyticsConsent?: boolean;
  pushInvites?: boolean;
  pushDaily?: boolean;
  pushSeason?: boolean;
  pushNews?: boolean;
}

export type ToggleKey =
  | 'bgm'
  | 'sfx'
  | 'feverSfx'
  | 'lockSfx'
  | 'haptics'
  | 'reduceMotion'
  | 'lowPowerMode'
  | 'hideOthersEffects'
  | 'muteEmotes'
  | 'leaderboardAlias'
  | 'lowDataMode'
  | 'prefetchArt'
  | 'analyticsConsent'
  | 'pushInvites'
  | 'pushDaily'
  | 'pushSeason'
  | 'pushNews';

export interface ToggleDef {
  key: ToggleKey;
  label: string;
  /** One line under the switch: what it actually changes. */
  effect: string;
  /** Greyed out while the main sound switch is off. */
  needsSound?: boolean;
}

export const SETTING_GROUPS: { title: string; toggles: ToggleDef[] }[] = [
  {
    title: '聲音與震動',
    toggles: [
      {
        key: 'bgm',
        label: '背景音樂',
        effect: '在大廳、比賽與結算時播放背景音樂，切到背景時暫停。',
      },
      {
        key: 'sfx',
        label: '音效',
        effect: '答對、答錯、鎖定與 Fever 的音效',
      },
      { key: 'feverSfx', label: 'Fever 音效', effect: '連續答對進入 Fever 時的音效', needsSound: true },
      { key: 'lockSfx', label: '鎖定答案音效', effect: '自己或對手送出答案時的音效', needsSound: true },
      { key: 'haptics', label: '震動回饋', effect: '答對、答錯、鎖定與進入 Fever 時震動' },
    ],
  },
  {
    title: '畫面',
    toggles: [
      { key: 'lowPowerMode', label: '省電模式', effect: '暫停背景音樂，特效改為靜態' },
      { key: 'reduceMotion', label: '減少動態效果', effect: '略過開場動畫' },
      { key: 'hideOthersEffects', label: '隱藏他人特效', effect: '不播放對手的音效和震動，也不顯示表情' },
      { key: 'muteEmotes', label: '關閉表情', effect: '對戰時不顯示其他玩家的表情' },
    ],
  },
  {
    title: '隱私與流量',
    toggles: [
      { key: 'leaderboardAlias', label: '排行榜使用匿名代號', effect: '排行榜顯示你的代號，不顯示暱稱' },
      { key: 'lowDataMode', label: '省流量模式', effect: '少在背景下載資料' },
      {
        key: 'prefetchArt',
        label: '在行動網路下預先載入',
        effect: '先下載造型圖片，捲動更順，會多用一些流量',
      },
      {
        key: 'analyticsConsent',
        label: '同意匿名使用分析',
        effect: '目前沒有蒐集任何分析資料',
      },
    ],
  },
  {
    title: '通知',
    toggles: [
      { key: 'pushInvites', label: '好友邀請', effect: '朋友找你進房對戰時' },
      { key: 'pushDaily', label: '每日提醒', effect: '當天還沒開考考你時' },
      { key: 'pushSeason', label: '賽季倒數', effect: '打過排位的賽季快結束時' },
      { key: 'pushNews', label: '活動消息', effect: '新主題和限時活動' },
    ],
  },
];

export function prefersStaticGameplay(settings: SettingsLike) {
  return settings.reduceMotion === true || settings.lowPowerMode === true;
}

/** The value a switch shows: what the app will actually do with the current settings and published defaults. */
export function toggleValue(s: SettingsLike, d: DisplayConfig, key: ToggleKey): boolean {
  switch (key) {
    case 'bgm':
      return s.bgm ?? d.presentation.audioDefault;
    case 'sfx':
      return s.sfx ?? d.presentation.audioDefault;
    case 'haptics':
      return s.haptics ?? d.presentation.hapticsDefault;
    case 'feverSfx':
    case 'lockSfx':
    case 'pushInvites':
    case 'pushDaily':
    case 'pushSeason':
    case 'pushNews':
      return s[key] !== false;
    default:
      return s[key] === true;
  }
}

export function toggleDisabled(s: SettingsLike, d: DisplayConfig, t: ToggleDef): boolean {
  return !!t.needsSound && !toggleValue(s, d, 'sfx');
}

export const VOLUME_STEPS = [0, 25, 50, 75, 100] as const;
export type AudioChannel = 'bgm' | 'sfx';

type MixerSettings = Pick<SettingsLike, 'volume' | 'bgmVolume' | 'sfxVolume'>;

/** Each channel inherits the saved master level until adjusted. Explicit zero always wins. */
export function volumePercent(s: MixerSettings, channel: AudioChannel): number {
  const level = [channel === 'bgm' ? s.bgmVolume : s.sfxVolume, s.volume].find(
    (v): v is number => typeof v === 'number' && Number.isFinite(v),
  );
  return Math.min(100, Math.max(0, level ?? 100));
}

export function volumeFraction(s: MixerSettings, channel: AudioChannel = 'sfx'): number {
  return volumePercent(s, channel) / 100;
}

/**
 * React Query defaults. Low-data mode keeps loaded data fresh for 2 minutes instead of 15 s, so reopening a screen
 * does not download it again. The focus/reconnect flags only matter once a focus or online manager is wired up.
 */
export function queryPolicy(lowData: boolean): {
  staleTime: number;
  refetchOnWindowFocus: boolean;
  refetchOnReconnect: boolean;
} {
  return lowData
    ? { staleTime: 120_000, refetchOnWindowFocus: false, refetchOnReconnect: false }
    : { staleTime: 15_000, refetchOnWindowFocus: true, refetchOnReconnect: true };
}

/** Background polling interval for a screen, or false (no polling) in low-data mode. */
export function pollInterval(lowData: boolean, ms: number): number | false {
  return lowData ? false : ms;
}

export const SETTING_CAPABILITIES = { sound: true, analytics: false } as const;

const SOUND_KEYS: ReadonlySet<ToggleKey> = new Set(['bgm', 'sfx', 'feverSfx', 'lockSfx']);

/** The groups the settings page shows: only switches whose feature exists, and no empty groups. */
export function visibleSettingGroups(cap: { sound: boolean; analytics: boolean } = SETTING_CAPABILITIES) {
  return SETTING_GROUPS.map((g) => ({
    title: g.title === '聲音與震動' && !cap.sound ? '震動' : g.title,
    toggles: g.toggles.filter(
      (t) => (cap.sound || !SOUND_KEYS.has(t.key)) && (cap.analytics || t.key !== 'analyticsConsent'),
    ),
    volume: g.title === '聲音與震動' && cap.sound,
    textSize: g.title === '畫面',
  })).filter((g) => g.toggles.length > 0 || g.textSize);
}
