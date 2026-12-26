# TS-360 Suite

Sales, invoicing and accounting in one web app, so a business does not have to enter the same sale in three places.

**Live site:** https://teamsourc-e-invoice.vercel.app

## What it does

- **CRM:** track deals and customers through a sales pipeline
- **Invoicing:** create invoices with VAT worked out
- **Accounting:** chart of accounts, journal entries and reports
- **Teams:** each company has its own workspace, users and roles
- **Audit log:** a record of important actions
- **E-invoicing workflow:** a server-side workflow for submitting invoices to the Nigeria Revenue Service

## Built with

| Part | Technology |
| --- | --- |
| Frontend | React, TypeScript, Vite, Tailwind CSS, shadcn/ui |
| Backend | Supabase (PostgreSQL, Auth, Edge Functions) and server API routes |
| Hosting | Vercel |
| Tests | Vitest, plus database access tests that run on pull requests |

## Run it locally

```bash
git clone https://github.com/NwankwoDave01/teamsourcE-invoice.git
cd teamsourcE-invoice
npm install
cp .env.example .env   # fill in your own values
npm run dev
```

Use your own Supabase project for local work, never the live one.

```bash
npm run typecheck
npm test
```

## Security notes

- Access to company data is enforced in the database, not only in the screens.
- Sign-in uses Cloudflare Turnstile through Supabase Auth. Set the public `VITE_TURNSTILE_SITE_KEY` for each Vercel environment, and list your production, preview and local hostnames in the Cloudflare widget.
- The Turnstile **secret** key stays on the server side: in the Supabase Auth CAPTCHA settings, and in `TURNSTILE_SECRET_KEY` for the server API. Never put it in a `VITE_` variable.
- Public signup depends on the Supabase project settings. Invited users verify their email, set a password and then join the company.

## How it was built

The first version was started in Lovable, then extended with database rules, server functions and automated tests.
