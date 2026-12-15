/**
 * Curated standalone loading trivia snippets for the Game Preparation Screen (V5 Part E: E04).
 *
 * Security & fairness invariant:
 * - Strictly separate from the live question bank so loading tips NEVER leak upcoming quiz answers.
 * - Bundled locally so displaying trivia incurs ZERO extra API requests.
 */

export const LOADING_TRIVIA_ZH_TW: readonly string[] = [
  '你知道嗎？台灣是全球便利商店密度最高的地區之一。',
  '小知識：章魚擁有三顆心臟和九個大腦神經節。',
  '小知識：蜂蜜在妥善密封的環境下幾乎不會變質。',
  '小知識：金星自轉一圈的時間比它繞太陽公轉一圈還長。',
  '小知識：香蕉在植物學上其實屬於漿果，而草莓反而不在其中。',
  '小知識：人類的指紋早在胎兒時期就已定型，終生不變。',
  '小知識：世界上最短的商業航班全程不到兩分鐘。',
  '小知識：長頸鹿的頸椎數量和人類一樣，都是七節。',
  '小提示：逛三園答錯不會重置倒數，冷靜想下一個答案就好！',
  '小提示：連對越多題，經典模式的連擊加分倍率就越高。',
];

export function pickLoadingTrivia(seedIndex: number): string {
  const idx = Math.abs(Math.floor(seedIndex)) % LOADING_TRIVIA_ZH_TW.length;
  return LOADING_TRIVIA_ZH_TW[idx]!;
}
