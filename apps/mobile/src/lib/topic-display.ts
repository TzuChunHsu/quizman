/** Content feeds can contain an old single-word fixture description. Do not expose it as player copy. */
export function publicTopicDescription(description: string | null | undefined): string | null {
  const text = description?.trim() ?? '';
  return text && !/^synthetic$/i.test(text) ? text : null;
}
