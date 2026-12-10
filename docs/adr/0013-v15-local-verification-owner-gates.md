# ADR 0013 — v1.5 rules and permissions under Owner review

Status proposed. Relevant to T02A-02, T04-04, T05-02 and T05-06.

The v1.5 source is a candidate. During handoff the original working tree contained proposed changes to leaderboard eligibility, pressure-trial eligibility and friend-room scoring. The repo requires separate Owner approval for ranking and permissions. This integration branch uses the rules at the existing baseline and the original checkout retains the proposals for review. The full downloaded plan stays outside the public repository.

Directus Administrator access and independent approval can be exercised locally. The staff role descriptions in `infra/directus/schema/roles.json` require an approved permission matrix and positive and negative policy tests before they can count as verified. Keep the application licence and staffing review with T00-08.

Record Owner decisions for the scoring, leaderboard and role proposals, then implement them in their respective task groups with regression and device evidence.
