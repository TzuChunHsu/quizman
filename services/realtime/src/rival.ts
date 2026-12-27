import { randomInt, validateInput, type Rng } from '@ka/game-engine';
import type { GameConfig, RivalRules } from '@ka/shared';
import * as core from './room-core';

const avatars = 'boba bookstore classic coffee commuter detective host neon night-market scientist scooter space'.split(
  ' ',
);
const prefixes =
  '半糖 微糖 無糖 海邊 山城 午夜 清晨 晴天 雨天 星光 夏日 冬日 夕陽 月光 台北 嘉義 台南 風城 高雄 宜蘭'.split(' ');
const suffixes =
  '拿鐵 米漿 豆花 烏龍 奶茶 布丁 可可 紅茶 飯糰 麻糬 餅乾 冰沙 柚子 旅人 柯基 貓咪 鯨魚 松鼠 企鵝 水獺 狐狸 樹懶 海豹 熊貓 兔子'.split(
    ' ',
  );
export function ability(r: RivalRules, rating: number) {
  const i = r.curve.findIndex((row) => row[0] >= rating);
  const b = r.curve[i < 0 ? r.curve.length - 1 : i]!,
    a = i > 0 ? r.curve[i - 1]! : b;
  const t = a === b ? 0 : (rating - a[0]) / (b[0] - a[0]);
  const at = (k: number) => a[k]! + (b[k]! - a[k]!) * t;
  return { easy: at(1), normal: at(2), hard: at(3), mc: at(4), recall: at(5), typing: at(6), skip: at(7) };
}
export function drawRival(r: RivalRules, player: number, rng: Rng, recent: number[] = []) {
  const band = randomInt(rng, 100);
  const [lo, span] =
    band < 20
      ? ([0, 11] as const)
      : band < 60
        ? ([11, 30] as const)
        : band < 90
          ? ([41, 40] as const)
          : ([81, 40] as const);
  const gap = Math.round(((lo + randomInt(rng, span)) * r.maxGap) / 120);
  const rating = Math.max(0, player + (randomInt(rng, 2) ? gap : -gap));
  const excluded = Array.from(new Set(recent)).sort((a, b) => a - b);
  let id = randomInt(rng, prefixes.length * suffixes.length - excluded.length);
  for (const prior of excluded) if (prior <= id) id++;
  const roll = randomInt(rng, 100);
  const form = (roll < 10 ? r.formPct : roll < 50 ? r.formPct / 2 : 0) * (randomInt(rng, 2) ? 1 : -1);
  return {
    id,
    rating,
    form,
    skill: ability(r, rating),
    specialty: r.specialtyPct,
    looks: {
      avatar: 'avatar-corgi-' + avatars[id % avatars.length],
      ...(id % 3 === 0 ? { frame: 'frame-city-night' } : {}),
      ...(id % 5 === 0 ? { nameplate: 'nameplate-knowledge-light' } : {}),
    },
    nickname: 'AI・' + prefixes[Math.floor(id / suffixes.length)]! + suffixes[id % suffixes.length]!,
  };
}
export type Rival = ReturnType<typeof drawRival> & { userId: string };
type Move = { key: string; at: number; value: string | null };
export type RivalState = Rival & { move?: Move };

function affinity(b: Rival, topic: string) {
  let hash = b.id + 1;
  for (const char of topic) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return (b.specialty * (((hash >>> 0) % 201) - 100)) / 100;
}
const chance = (rng: Rng, p: number) => randomInt(rng, 10000) < Math.round(p * 100);
const jitter = (rng: Rng) => 0.62 + (randomInt(rng, 1001) + randomInt(rng, 1001)) * 0.00038;
// Weighted scan time in ms. These are initial gameplay estimates, not measured reading speeds.
// Count displayed code points only. URLs, accessibility metadata and answer keys do not affect reading.
function scanMs(text: string) {
  let ms = 0;
  for (const ch of text) {
    if (/\s/u.test(ch)) continue;
    if (/[a-zA-Z]/.test(ch)) ms += 23;
    else if (/[0-9]/.test(ch)) ms += 38;
    else if (/[，。、；：！？,.;:!?]/.test(ch)) ms += 85;
    else ms += 64;
  }
  return ms;
}

function readingMs(q: core.PlanQuestion['public'], id: number, retry: boolean, rng: Rng) {
  const prompt = String(q.promptText ?? '');
  const options = (q.options ?? []) as { text: string }[];
  const choices = options.reduce((sum, option) => sum + 90 + scanMs(option.text ?? '') * 0.7, 0);
  const recheck = /不是|何者非|並非|不屬|不正確|不符合|不包括|錯誤|除了|例外|最不|沒有|\b(?:not|except)\b/iu.test(
    prompt,
  )
    ? 530
    : 0;
  const recognition = 850 + randomInt(rng, 651);
  const image = q.media ? recognition : 0;
  // A stable reading pace per profile plus bounded variation per question. A retry only needs a quick rescan.
  const speed = (0.9 + ((id * 17) % 21) / 100) * (0.9 + randomInt(rng, 201) / 1000);
  return Math.round(230 + speed * (scanMs(prompt) + choices + recheck + image) * (retry ? 0.32 : 1));
}

function context(s: core.RoomState, id: string) {
  if (s.phase === 'WAITING' && s.topicPick && !s.topicPick.done && s.topicPick.picks[id] === null) return 'pick';
  if (s.phase === 'REVEAL') return 'reveal' + s.qIndex;
  if (s.phase === 'QUESTION' && !s.players[id]?.answers[s.qIndex]) return 'q' + s.qIndex;
  if (s.phase === 'DUEL' && s.duel?.phase === 'TURN' && s.duel.active === id) return 'turn' + s.duel.rev;
  return null;
}
// Called before publishing the new state. No opponent answers, points or private picks enter the decision.
export function schedule(s: core.RoomState, b: RivalState, now: number, rng: Rng): Move | undefined {
  const key = context(s, b.userId);
  if (!key) return;
  if (b.move?.key === key) return b.move;

  if (s.phase === 'REVEAL') {
    const p = s.players[b.userId]!;
    const react = p.emotesUsed < 2 && b.id % 5 !== 0 && chance(rng, 13);
    return {
      key,
      value: react ? (p.answers[s.qIndex]?.correct ? 'cheer' : 'sweat') : null,
      at: react ? now + 600 + randomInt(rng, 800) : s.phaseEndsAt,
    };
  }
  const skill = b.skill;
  if (key === 'pick') {
    const t = s.topicPick!;
    const choices = t.options.map((o) => o.topicId).sort((x, y) => affinity(b, y) - affinity(b, x));
    const value = choices[chance(rng, skill.normal) ? 0 : randomInt(rng, choices.length)]!;
    return { key, value, at: Math.min(t.deadline - 1, now + 1000 + randomInt(rng, 4800)) };
  }
  const d = s.duel;
  const q = s.plan!.questions[d ? d.current[b.userId]! : s.qIndex]!;
  const topic = s.plan!.legs?.[q.leg ?? 0]?.topicId ?? q.category ?? 'general';
  const me = s.players[b.userId]!;
  const style = b.id % 8;
  // Intuitive, deliberate, guesser, generalist, specialist, momentum, slow starter, variable.
  const pace = [
    0.81,
    1.18,
    0.92,
    1,
    1,
    Math.max(0.8, 1 - me.streak * 0.05),
    me.answered < 3 ? 1.23 : 0.95,
    jitter(rng),
  ][style]!;
  const base = q.difficulty === 'EASY' ? skill.easy : q.difficulty === 'HARD' ? skill.hard : skill.normal;
  const confidence =
    base +
    b.form +
    affinity(b, topic) * (style === 3 ? 0.35 : style === 4 ? 1.3 : 1) +
    [-3, 3, -2, 0, 0, 0, 0, 0][style]!;
  const knows = chance(
    rng,
    Math.min(99, Math.max(q.key.answerMode === 'MULTIPLE_CHOICE' ? 100 / q.key.optionIds.length : 1, confidence)),
  );
  const retry = (d?.wrongOnCurrent ?? 0) > 0;
  const read = readingMs(q.public, b.id, retry, rng);
  const difficulty = q.difficulty === 'HARD' ? 1.18 : q.difficulty === 'EASY' ? 0.88 : 1;
  const hesitation = chance(rng, knows ? 5 : 22) ? 360 + randomInt(rng, 1101) : 0;
  const rush = d && d.clocks[b.userId]! < 6000 ? 0.75 : 1;
  // Only deliberation speeds up with knowledge or clock pressure. Never squeeze reading to meet a deadline.
  const factor = pace * jitter(rng) * (knows ? 0.85 : 1.1) * difficulty * rush;
  const think = (baseline: number) => Math.round(Math.max(330, baseline * factor) + hesitation);
  if (q.key.answerMode === 'MULTIPLE_CHOICE') {
    const wrong = q.key.optionIds.filter((x) => x !== q.key.correctOptionId);
    const value = knows || !wrong.length ? q.key.correctOptionId : wrong[randomInt(rng, wrong.length)]!;
    return { key, value, at: s.qOpenedAt + Math.max(1100, read + think(Math.max(600, skill.mc - 1550))) };
  }
  const skip = !knows && chance(rng, skill.skip + (d?.wrongOnCurrent ?? 0) * 22);
  const value = skip ? null : knows ? q.key.canonical : (q.key.negatives[d?.wrongOnCurrent ?? 0] ?? null);
  const text = value && !validateInput(value, s.plan!.textLimits) ? value : null;
  const typing = text ? Math.round(Array.from(text).length * skill.typing * (0.85 + randomInt(rng, 301) / 1000)) : 0;
  const deliberation = think(skill.recall * (text ? 1 : 0.7));
  return { key, value: text, at: (d?.turnStartedAt ?? s.qOpenedAt) + Math.max(900, read + deliberation + typing) };
}
export function rivalTick(cfg: GameConfig, s: core.RoomState, b: RivalState | undefined, now: number): core.Step {
  const step = core.tick(cfg, s, now);
  const m = b?.move;
  if (!b || !m || m.at > now || context(step.state, b.userId) !== m.key) return step;
  const st = step.state,
    id = b.userId;
  const common = { v: 1 as const, requestId: 'rival-action-' + m.key };
  let result: core.Step;
  if (st.phase === 'REVEAL') {
    const player = st.players[id]!;
    if (
      !m.value ||
      !cfg.flags.emotes ||
      player.emotesUsed >= cfg.emotes.perMatchCap ||
      now - player.lastEmoteAt < cfg.emotes.cooldownMs ||
      !cfg.emotes.allowedPhases.includes('REVEAL') ||
      !(cfg.emotes.defaultIds as string[]).includes(m.value)
    )
      return step;
    result = core.emote(cfg, st, id, m.value, now);
  } else if (m.key === 'pick') result = core.pickDuelTopic(cfg, st, id, m.value!, now);
  else if (st.duel) {
    const rev = st.duel.rev;
    result = m.value
      ? core.duelAnswer(st, id, { ...common, type: 'DUEL_ANSWER', payload: { rev, answerText: m.value } }, now)
      : core.duelSkip(st, id, { ...common, type: 'DUEL_SKIP', payload: { rev } }, now);
  } else {
    const questionIndex = st.qIndex;
    result = core.answer(
      cfg,
      st,
      id,
      {
        ...common,
        type: 'ANSWER',
        payload:
          st.settings.answerMode === 'MULTIPLE_CHOICE'
            ? { questionIndex, answerMode: 'MULTIPLE_CHOICE', optionId: m.value! }
            : {
                questionIndex,
                answerMode: 'TEXT_ENTRY',
                action: m.value ? 'SUBMIT' : 'PASS',
                ...(m.value ? { answerText: m.value } : {}),
              },
      },
      now,
    );
  }
  return { state: result.state, out: [...step.out, ...result.out], effects: [...step.effects, ...result.effects] };
}
