# TS360 MFA recovery and verification

## Environment status

The Supabase ref `nsfkeojunstyzueguzxx` is connected to the live Vercel application. Do not call it a development project based on its Supabase display name. This branch's SQL and Edge Function changes were applied to that project before the production connection was discovered. The live rollout phase is still `off`, no MFA factors or recovery assignments exist, and the new Vercel MFA frontend/API code is not deployed. Do not perform destructive testing, change the rollout phase, enable the recovery flag, or apply these migrations again until management explicitly approves an isolated staging arrangement.

## MFA rollout and request coverage

TOTP is the only supported TS360 MFA method in the initial rollout. A verified TOTP factor or an applicable server-owned rollout assignment/phase requires AAL2. The `private.enforce_mfa_for_data_api` PostgREST pre-request hook is required to protect direct RPC and table requests as well as Vercel proxy requests. It allows only `current_mfa_access_state()` to be queried at AAL1 so the application can route users to step-up. Auth endpoints and privileged Edge Functions use their own guards. Storage currently has no buckets; if buckets are introduced, add equivalent Storage RLS rules before enabling MFA enforcement.

The pre-request hook is not configured on the live project yet. The migration that configures it must be reviewed and exercised on isolated staging before any production application.

## Two-person administrative recovery

Super administrators are the people on the `software_owners` list. They ask for and approve a reset on the super admin dashboard ("Lost phone"), which is served on its own address and needs `ADMIN_SITE_URL` set server side.

The recovery API is disabled unless `MFA_ADMIN_RECOVERY_ENABLED=true` is set server side. It requires a recently TOTP-verified AAL2 super administrator for every action. A request must record a support case ID and an out-of-band identity-verification method; never place identity documents, passwords, TOTP secrets, access tokens, or recovery codes in the request.

1. A super administrator other than the target creates a request.
2. A second, different, recently AAL2-verified super administrator approves it. Both administrators must still be on the super admin list (`software_owners`) and have joined at approval time.
3. For a super administrator target, both administrators must be separate from the target. This requires at least two active super administrators besides the target.
4. If there are too few independent super administrators, the endpoint records a `blocked` request with reason `insufficient_independent_superadmins` and performs no factor or session change. Do not override the block or approve it as a single administrator. Escalate to the Supabase organization owner and TS360 security management using a separately approved two-person process. Until that process is authorized, no automatic recovery exists for a sole remaining super administrator.
5. Once approved, the server first assigns mandatory MFA for the target, then deletes all TOTP factors through Supabase Auth Admin. The user must enroll a new TOTP factor before accessing ERP data. Factor-removal errors remain audited as failed; the mandatory assignment stays in place so a partial deletion cannot unlock the account.

Supabase documents that deleting a verified factor revokes all of that user's active sessions. The code must still be integration-tested to confirm that the target's old cookies and requests are rejected, all browser authorization state is cleared, the approvers remain signed in, and a fresh AAL1 login cannot access protected data.

## Required isolated-staging tests

Use a separate Supabase staging project with synthetic data only and an app configured to that ref. Do not run these tests against `e-invoicing.teamsource.net` or the live Supabase project. Create a disposable target user, two disposable super administrators, and a synthetic company. Never use real user accounts for destructive recovery tests.

- Enroll a primary TOTP factor and a separate backup factor; verify both enrollment challenges.
- Sign in and complete AAL2 with each factor independently. Simulate losing the primary device and confirm the backup factor works.
- Request recovery as administrator A; confirm A cannot approve. Approve as B and confirm both remain independently authenticated and recent TOTP challenges are required.
- Confirm an ordinary target and a super administrator target require two distinct approvers other than the target. With fewer than two available independent super administrators, confirm the request is blocked and no assignment or factor deletion occurs.
- Confirm replay, self-approval, an expired request, changed approver roles, and an account without a verified TOTP factor cannot delete factors.
- Confirm successful recovery assigns MFA before deletion, removes every primary and backup TOTP factor, revokes all active target sessions, and cannot be replayed.
- Before re-enrollment, test AAL1 denial over direct PostgREST table, view, and security-definer RPC routes, the Vercel proxy, and every privileged Edge Function. Confirm `current_mfa_access_state()` remains available at AAL1.
- Confirm fresh AAL1 access stays blocked after password sign-in, then enroll a replacement TOTP factor and verify ERP access only at AAL2.
- Confirm rollout-off behavior allows an unassigned user with no TOTP factor to continue existing access. Confirm service-role-only workflows remain gated at their authenticated Edge/Vercel entry points.
- Verify revoked/failed refresh paths clear all HttpOnly cookie chunks and the frontend clears roles, active company, membership, and user state. Confirm transient network errors do not destroy a still-valid session.
- Review logs for accidental disclosure of factors, codes, tokens, identity documents, or personal recovery details.

The direct RPC integration test is opt-in and refuses the known live project ref. It requires disposable staging tokens and does not run when staging variables are absent.
