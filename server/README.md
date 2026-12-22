# TwinOxis SportsOS API

Express 5 API. Prisma 6 and PostgreSQL. In production the root `Dockerfile` builds the frontend into `dist/` and this API serves it, so the app and API share one origin.

## Boot sequence

1. `scripts/docker-start.sh` starts a bundled Postgres when `DATABASE_URL` is not set.
2. `scripts/start-prod.ts` runs `prisma migrate deploy`.
3. `src/index.ts` runs the demo data step (`src/lib/demoSeed.ts`) when `DEMO_MODE` is not `false`, then starts listening.

The demo data step seeds only when there are no students. On every boot it also resets the three shared demo logins to PIN 1234 and fills attendance up to today.

## Local setup

```bash
cp .env.example .env      # set DATABASE_URL
npm install
npx prisma migrate deploy
npm run dev               # seeds an empty database, listens on :4000
```

`npm run db:seed` runs the same demo data step without starting the API.

## Environment

| Variable | Notes |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string. Optional in the Docker image |
| `PORT` | Defaults to 4000. Railway sets it |
| `JWT_SECRET` | Optional in demo mode. Required when `DEMO_MODE=false` in production |
| `DEMO_MODE` | `false` turns off demo seeding, demo logins, and the PIN-change lock |
| `DEFAULT_PIN` | Starting PIN for new portal users. Defaults to 1234 |
| `CORS_ORIGINS` | Only needed if the frontend is hosted on a different origin |

Email (Resend) and SMS (MSG91 or Twilio) variables are listed in `.env.example`. The demo does not use them.

## Maintenance scripts

`npm run db:maintain` lists actions such as `sync-portal-users` and `recompute-attendance`. Writes require `MAINTAIN_CONFIRM=yes`.
