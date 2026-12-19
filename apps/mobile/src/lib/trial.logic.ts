export type TrialQuestion = { t: number; d: number; p: string; o: string[]; a: string; l: string[]; e: string };
export type TrialCategory = { name: string; rule: string; words: string[][] };
export function shuffle<T>(items: T[], rng = Math.random) {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}
export function plan(questions: TrialQuestion[], topic: number) {
  const pool = questions.filter((q) => topic === -1 || q.t === topic);
  return [4, 4, 2]
    .flatMap((n, d) => shuffle(pool.filter((q) => q.d === d)).slice(0, n))
    .map((q) => ({ ...q, o: shuffle(q.o) }));
}
export const normalize = (value: string) =>
  value.normalize('NFKC').toLowerCase().replace(/\s+/g, '').replaceAll('臺', '台');
export const matches = (answer: string, keys: string[]) =>
  !!normalize(answer) && keys.some((k) => normalize(k) === normalize(answer));
