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
  musicVolume?: number;
  haptics?: boolean;
  reduceMotion?: boolean;
  lowPowerMode?: boolean;
  hideOthersEffects?: boolean;
  muteEmotes?: boolean;
  leaderboardAlias?: boolean;
  lowDataMode?: boolean;
  prefetchArt?: boolean;
  analyticsConsent?: boolean;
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
  | 'analyticsConsent';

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
      { key: 'lockSfx', label: '鎖定答案音效', effect: '自己或對手鎖定答案時的音效', needsSound: true },
      { key: 'haptics', label: '震動回饋', effect: '答對、答錯、鎖定與進入 Fever 時震動' },
    ],
  },
  {
    title: '畫面',
    toggles: [
      { key: 'lowPowerMode', label: '省電模式', effect: '暫停背景音樂，遊戲特效改為靜態顯示。答題與倒數照常。' },
      { key: 'reduceMotion', label: '減少動態效果', effect: '略過「讓我考考你！」開場動畫；系統的減少動態也會生效' },
      { key: 'hideOthersEffects', label: '隱藏他人特效', effect: '對戰時對手鎖定不發出聲音或震動，也不顯示對手的表情' },
      { key: 'muteEmotes', label: '關閉表情', effect: '對戰時不顯示其他玩家的表情' },
    ],
  },
  {
    title: '隱私與流量',
    toggles: [
      { key: 'leaderboardAlias', label: '排行榜使用匿名代號', effect: '排行榜顯示你的代號，不顯示暱稱' },
      { key: 'lowDataMode', label: '省流量模式', effect: '不在背景每 30 秒更新資料，已載入的資料 2 分鐘內不重新下載' },
      {
        key: 'prefetchArt',
        label: '在行動網路下預先載入',
        effect: '先下載身上的造型和商店下一頁的圖片，捲動更順；App 分辨不出 Wi-Fi，所以關閉時只在看到時才下載',
      },
      {
        key: 'analyticsConsent',
        label: '同意匿名使用分析',
        effect: '目前 App 不蒐集任何分析資料；只記錄你的選擇，日後加入分析前會先依此判斷',
      },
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
      return s[key] !== false;
    default:
      return s[key] === true;
  }
}

export function toggleDisabled(s: SettingsLike, d: DisplayConfig, t: ToggleDef): boolean {
  return !!t.needsSound && !toggleValue(s, d, 'sfx');
}

export const VOLUME_STEPS = [
  { value: 25, label: '小' },
  { value: 50, label: '中' },
  { value: 75, label: '大' },
  { value: 100, label: '最大' },
] as const;

/** Player volume 0–100 (server schema) → 0–1 for the audio player; unset means full volume. */
/** Music volume 0..1: its own setting when set, otherwise the effects volume (the single slider of older builds). */
export function musicFraction(s: SettingsLike): number {
  const v = s.musicVolume;
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(100, Math.max(0, v)) / 100 : volumeFraction(s);
}

export const BATTLE_MUSIC = [
  { value: 'arena' as const, label: '熱血舞台' },
  { value: 'showdown' as const, label: '巔峰決戰' },
  { value: 'alternate' as const, label: '每場輪換' },
];

export function volumeFraction(s: SettingsLike): number {
  const v = s.volume;
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(100, Math.max(0, v)) / 100 : 1;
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
