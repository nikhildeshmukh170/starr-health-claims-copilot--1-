# Starr Health Claims Copilot Architecture

This repository contains two independently deployed applications:

| App | Location | Hosting | Purpose |
|---|---|---|---|
| Frontend | Repository root (`src/`, `index.html`, `vite.config.ts`) | Vercel | React + TypeScript user interface |
| Backend | [`server/`](server/) | Render | Express API, authentication, claim processing, storage, and background jobs |

## Request flow

```text
Browser
  └── Vercel frontend
        └── HTTPS requests to VITE_API_URL
              └── Render API (/api/...)
                    ├── Auth and role checks
                    ├── Claims, documents, policy and audit APIs
                    ├── Processing queue and worker
                    └── Backend-only integrations (Gemini, SOAP, database)
```

The frontend never contains backend secrets. It uses `VITE_API_URL` as the Render API base URL; the API appends `/api` to its requests.

## Frontend deployment (Vercel)

- **Root Directory:** repository root
- **Build Command:** `npm run build`
- **Output Directory:** `dist`
- **Environment:** `VITE_API_URL=https://<your-render-service>.onrender.com`

Redeploy Vercel after changing a `VITE_*` build variable.

## Backend deployment (Render)

- **Root Directory:** `server`
- **Build Command:** `npm ci && npm run build`
- **Start Command:** `npm start`
- **Health Check Path:** `/healthz`
- **CORS environment variable:** `APP_URL` must be the exact Vercel site origin, without a path or trailing slash.
- Add `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `AUTH_SECRET`, and required integration/database settings as Render environment secrets. Never put these in the frontend or this document.

The backend root (`/`) and `/healthz` respond with JSON. API endpoints are under `/api`; for example, login is `POST /api/auth/login`.

## Local development

Install dependencies separately:

```sh
npm ci
cd server
npm ci
cd ..
```

Copy `.env.example` to `.env` for frontend settings and `server/.env.example` to `server/.env` for backend settings. Start both processes in separate terminals from the repository root:

```sh
npm run dev:api
npm run dev
```

The Vite development server runs on port `3000` and proxies `/api` to the backend on port `3001`.

## Backend structure

- `server/index.ts`: Express app, CORS, health endpoint, API mount, and startup.
- `server/api/`: HTTP routes and request validation.
- `server/auth.ts`: password hashing, session tokens, and role-based authorization.
- `server/jobs/` and `server/workers/`: asynchronous claim-processing queue and worker.
- `server/ingestion/`, `server/fraud/`, `server/rules/`, `server/policy/`: claim intake and decision logic.
- `server/store.ts`: local transactional JSON persistence; `server/database/` contains SQL migrations and seeds.
- `server/integrations/` and `server/providers/`: external SOAP and AI providers.
- `server/tests/`: backend unit and integration tests.

See [`docs/architecture/architecture.md`](docs/architecture/architecture.md) for detailed domain and data-flow architecture.
