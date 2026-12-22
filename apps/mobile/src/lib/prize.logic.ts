/**
 * The rows of the reward dialog already show every amount, so the sentence under them keeps only what a row cannot
 * say (a new 造型, why something is held back).
 */
export function prizeCaption(text: string, resourceNames: readonly string[]): string {
  return text
    .split(/[、　\n]/)
    .map((part) => part.trim())
    .filter((part) => part && !(/\d/.test(part) && resourceNames.some((n) => part.includes(n)) && part.length <= 16))
    .filter((part) => !/^經驗值\s*[+×]?\s*\d+$/.test(part))
    .join('、');
}
