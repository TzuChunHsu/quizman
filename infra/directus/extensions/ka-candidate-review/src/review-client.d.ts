export function createReviewClient(api: { post(path: string, body: unknown): Promise<{ data: { data: unknown } }> }): {
  list(status?: string): Promise<unknown[]>;
  exportReviewed(
    categoryId?: string,
  ): Promise<{ candidates: { state: string }[]; currentVersions: Record<string, number | null> }>;
  review(candidate: unknown, action: unknown): Promise<unknown>;
};
export function exportSummary(
  data: { candidates: { state: string }[]; currentVersions: Record<string, number | null> },
  generatedAt?: string,
): { counts: Record<string, number>; file: string };
