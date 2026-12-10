# ADR 0012 — Windows development login

Status proposed. Applies to T01-02 and T02B-01 local integration.

The official standalone Supabase Auth image correctly issued game sessions in the initial integration trial. OSV-Scanner found 24 vulnerabilities in the v2.199.0 image, including one Critical and 12 High, so the candidate's dependency gate excludes it from the development stack. The full Supabase CLI stack would also introduce the Auth image as a dependency.

The Windows Node development process verifies two generated sandbox passwords with scrypt and issues short-lived JWTs that the existing Game API verifies. It implements the small set of Supabase client endpoints required for local password login, refresh, and logout. The scripts generate salts, account UUIDs, passwords, and the local signing key on each machine. Refresh sessions live in the process and expire or rotate. The Worker keeps the hosted Auth/JWKS flow for production and staging. A static fixture JWT was considered and would leave password and session transitions untested.

The implementation uses Node's crypto module and the repo's pinned jose package. Maintain the local compatibility boundary through password, JWT verification, refresh, and logout tests. See [dependency review](../DEPENDENCY_REVIEW.md) for the image scan and [Windows setup](../LOCAL_SETUP_WINDOWS.md) for device testing.
