/**
 * Settings page model (NEW-UI-04). Each switch lists what it changes, so the page can say so and tests can hold the
 * app to it. Values the player never touched fall back to the published defaults (presentation.audioDefault /
 * hapticsDefault) exactly as the feedback code does, so a switch never shows "on" while the sound is off.
 */
import type { DisplayConfig } from './remote-config.logic';

export interface SettingsLike {
  sfx?: boolean;
  feverSfx?: boolean;
  lockSfx?: boolean;
  volume?: number;
  haptics?: boolean;
  reduceMotion?: boolean;
  hideOthersEffects?: boolean;
  muteEmotes?: boolean;
  leaderboardAlias?: boolean;
  lowDataMode?: boolean;
  analyticsConsent?: boolean;
}

export type ToggleKey =
  | 'sfx'
  | 'feverSfx'
  | 'lockSfx'
  | 'haptics'
  | 'reduceMotion'
  | 'hideOthersEffects'
  | 'muteEmotes'
  | 'leaderboardAlias'
  | 'lowDataMode'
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
        key: 'sfx',
        label: '音效',
        effect: '答對、答錯、鎖定與 Fever 的音效（音效檔尚待加入，加入後依此開關播放）',
      },
      { key: 'feverSfx', label: 'Fever 音效', effect: '連續答對進入 Fever 時的音效', needsSound: true },
      { key: 'lockSfx', label: '鎖定答案音效', effect: '自己或對手鎖定答案時的音效', needsSound: true },
      { key: 'haptics', label: '震動回饋', effect: '答對、答錯、鎖定與進入 Fever 時震動' },
    ],
  },
  {
    title: '畫面',
    toggles: [
      { key: 'reduceMotion', label: '減少動態效果', effect: '略過「開考」蓋章動畫；系統的減少動態也會生效' },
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
        key: 'analyticsConsent',
        label: '同意匿名使用分析',
        effect: '目前 App 不蒐集任何分析資料；只記錄你的選擇，日後加入分析前會先依此判斷',
      },
    ],
  },
];

/** The value a switch shows: what the app will actually do with the current settings and published defaults. */
export function toggleValue(s: SettingsLike, d: DisplayConfig, key: ToggleKey): boolean {
  switch (key) {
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
