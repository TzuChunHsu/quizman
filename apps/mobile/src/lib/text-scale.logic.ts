/**
 * In-app text size (plan §05.1 顯示: 文字大小). Multiplies on top of the OS font scale (React Native keeps
 * allowFontScaling on). Bounds match the server's settings schema (0.8–2.0).
 */
export const TEXT_SCALE_STEPS = [
  { value: 0.9, label: '小' },
  { value: 1, label: '標準' },
  { value: 1.15, label: '大' },
  { value: 1.3, label: '特大' },
] as const;

export function clampTextScale(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(2, Math.max(0.8, v)) : 1;
}

export function scaleFont(size: number, scale: unknown): number {
  return Math.round(size * clampTextScale(scale));
}
