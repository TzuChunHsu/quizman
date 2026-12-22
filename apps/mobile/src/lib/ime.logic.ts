/**
 * Text-answer submit guard (KI-UX-03). React Native has no IME composition events. On Android (Gboard 注音/拼音)
 * and some iOS keyboards, the return key that confirms a candidate can also fire `onSubmitEditing`, with the text
 * changing in the same instant. A return press that lands within `windowMs` of the last text change is treated as a
 * candidate confirmation and does not submit; the player presses return (or 交卷) again. Blank text never submits.
 */
export const IME_SETTLE_MS = 180;

export function returnShouldSubmit(text: string, lastChangeAt: number, now: number, windowMs = IME_SETTLE_MS) {
  if (!text.trim()) return false;
  return now - lastChangeAt >= windowMs;
}

/** Length hint shown under a text question, e.g. "4 個字" or "2–6 個字". */
export function lengthHintText(h: { kind: 'range' | 'exact'; min?: number; max?: number } | undefined): string | null {
  if (!h) return null;
  if (h.min && (h.kind === 'exact' || h.min === h.max)) return `${h.min} 個字`;
  if (h.min && h.max) return `${h.min}–${h.max} 個字`;
  if (h.max) return `最多 ${h.max} 個字`;
  if (h.min) return `至少 ${h.min} 個字`;
  return null;
}
