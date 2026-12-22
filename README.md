# TwinOxis SportsOS

Academy management platform by **TwinOxis**: students, batches, fees, attendance, performance, tournaments, and separate portals for the academy team, coaches, and parents.

This repository is set up as a client demo. It boots with a complete sample academy and shared demo logins. No email or SMS provider is needed.

## Demo logins

Every login uses PIN **1234**. The login screens show these and have a one-click demo sign-in button.

| Portal | URL | Mobile number |
| --- | --- | --- |
| Team (admin console) | `/app/login` | 9000000001 |
| Coach (head coach) | `/coach/login` | 9000000002 |
| Parent (two children) | `/parent/login` | 9000000101 |

Other seeded coaches (9000000003 to 9000000007) and parents also sign in with PIN 1234.

## Sample data

On first boot against an empty database the API seeds:

- 6 coaches and 4 batches (High Performance, U-16 Elite, U-14 Development, U-12 Foundation)
- 52 students with assessments, bowling speeds, and medical notes
- Six months of fee plans and payments, with some families overdue
- About 60 days of attendance, topped up to today on every restart
- Coach notes, enquiries, academy closures, and three tournaments with match stats

## Deploy on Railway

1. Create a Railway project and link this repository.
2. Deploy. Railway builds the root `Dockerfile` (see `railway.toml`) and runs one service that serves both the app and the API.
3. Open **Settings, Networking, Generate Domain** on the service to get a public URL.

No variables are required. Without `DATABASE_URL` the container starts its own Postgres and seeds it. That data resets on every redeploy, which keeps the demo clean.

To keep data across redeploys, add a Railway PostgreSQL database and set `DATABASE_URL` on the app service to `${{Postgres.DATABASE_URL}}`. The schema is migrated and seeded on first boot.

Optional variables:

| Variable | Purpose |
| --- | --- |
| `JWT_SECRET` | Fixed signing secret. Without it, a random one is generated per boot and users sign in again after a restart |
| `DEMO_MODE` | Set to `false` to turn off seeding, demo logins, and the PIN-change lock |

## Develop locally

```bash
npm install
cd server && npm install && cp .env.example .env   # set DATABASE_URL
npx prisma migrate deploy
npm run dev                                        # API on :4000, seeds an empty database
cd .. && npm run dev                               # app on :8080
```

For local development set `VITE_API_URL=http://localhost:4000` in `.env.local` at the repo root.

## Stack

React, Vite, TypeScript, Tailwind CSS, shadcn/ui, Recharts. API: Express 5, Prisma 6, PostgreSQL.
