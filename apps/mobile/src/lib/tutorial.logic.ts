/**
 * Guest tutorial (KI-UX-01, T03-10). It runs entirely on the phone: no server calls, no play credits, no score,
 * no rewards, nothing written to any record (the screen imports no API client; tutorial.test.ts checks that).
 *
 * The practice questions are about how QuizMan itself works, written for the tutorial. They are not question-bank
 * content and never enter a formal pool, so they need no content review and reveal nothing about real questions.
 * Each answer is fixed by a product rule that is not a config value (ties are draws, the shop sells looks only).
 */
export type TutorialStep =
  | {
      kind: 'choice';
      id: string;
      lesson: string;
      prompt: string;
      options: { id: string; text: string }[];
      correctId: string;
      explanation: string;
    }
  | {
      kind: 'text';
      id: string;
      lesson: string;
      prompt: string;
      accepted: string[];
      explanation: string;
    };

export const TUTORIAL_STEPS: TutorialStep[] = [
  {
    kind: 'choice',
    id: 't-tie',
    lesson: '點一個選項就送出，送出後不能改。',
    prompt: '排位賽兩個人同分，結果算什麼？',
    options: [
      { id: 'a', text: '比誰按得快' },
      { id: 'b', text: '和局' },
      { id: 'c', text: '重考一題' },
      { id: 'd', text: '兩個人都輸' },
    ],
    correctId: 'b',
    explanation: '同分就是和局，不比毫秒。每題同時出題，由伺服器計時。',
  },
  {
    kind: 'choice',
    id: 't-shop',
    lesson: '答錯也沒關係，紅筆會圈出正解。',
    prompt: '造型館買的造型，會讓分數變高嗎？',
    options: [
      { id: 'a', text: '會，越貴加越多' },
      { id: 'b', text: '只有稀有的會' },
      { id: 'c', text: '不會，只是外觀' },
      { id: 'd', text: '只在排位賽有效' },
    ],
    correctId: 'c',
    explanation: '造型館只賣外觀，不影響分數、速度或配對，也沒有抽獎。',
  },
  {
    kind: 'choice',
    id: 't-lock',
    lesson: '時間條跑完前作答。正式考試超時會算答錯。',
    prompt: '按下送出之後，答案還能改嗎？',
    options: [
      { id: 'a', text: '時間到之前都能改' },
      { id: 'b', text: '可以改一次' },
      { id: 'c', text: '不能改，送出就鎖定' },
      { id: 'd', text: '花柯基幣就能改' },
    ],
    correctId: 'c',
    explanation: '送出或跳過後答案就鎖定。網路重送同一個答案，不會算成第二次作答。',
  },
  {
    kind: 'choice',
    id: 't-guest',
    lesson: '訪客也能玩正式關卡，進度會保留；綁定帳號後還是同一個玩家。',
    prompt: '訪客想參加排位賽，要先做什麼？',
    options: [
      { id: 'a', text: '綁定帳號' },
      { id: 'b', text: '什麼都不用' },
      { id: 'c', text: '先買造型' },
      { id: 'd', text: '先玩滿十場' },
    ],
    correctId: 'a',
    explanation: '排位賽、官方排行榜、儲值和付費商品都要先綁定帳號；綁定後原本的進度和玩家 ID 都會保留。',
  },
  {
    kind: 'text',
    id: 't-type',
    lesson: '打字快答：用注音、拼音或手寫都可以。選字時按的確認不會送出，選好字再按送出。',
    prompt: '請打出「考考你」三個字',
    accepted: ['考考你'],
    explanation: '正式題目也會接受常見的別名和繁簡寫法，不用擔心標點和空白。',
  },
];

/** Same tolerance the player is told about: width, case, spaces and punctuation do not matter. */
export function normalizeAnswer(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, '');
}

export function judgeStep(step: TutorialStep, answer: { optionId?: string; text?: string }): boolean {
  if (step.kind === 'choice') return answer.optionId === step.correctId;
  const got = normalizeAnswer(answer.text ?? '');
  return got.length > 0 && step.accepted.some((a) => normalizeAnswer(a) === got);
}

/** Practice time per question; running out only shows the answer, nothing is lost. */
export const TUTORIAL_LIMIT_MS = 30_000;
