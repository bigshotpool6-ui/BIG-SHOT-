# BIG-SHOT Pool Hall

A React/Vite booking experience, Express API, and Supabase/PostgreSQL backend for a ten-table pool hall.

## Requirements

- Node.js 20+
- A Supabase project
- Supabase Auth email/password enabled for the hall owner

## Setup

1. Copy `server/.env.example` to `server/.env` and set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `CLIENT_ORIGIN`.
2. Copy `client/.env.example` to `client/.env` and set `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and the Zaad/eDahab merchant numbers.
3. Apply the SQL migrations in `supabase/migrations/` to the Supabase project using the SQL editor or Supabase CLI.
4. In Supabase Auth, create the owner account and assign `app_metadata.role = "owner"` using a trusted admin method. Never set owner privileges through client-side user metadata.
5. Run `npm install`, then `npm run dev`. The UI is served at `http://localhost:5173` and the API at `http://localhost:3001`.

The service-role key is only used by the server and must never be added to a `VITE_` variable. The browser uses the anon key for owner sign-in; API admin routes verify the access token and owner app-metadata role.
During development, local API URLs in `VITE_API_URL` are routed through Vite's same-origin proxy. If the API uses a non-default port, set `API_PROXY_TARGET` (for example, `API_PROXY_TARGET=http://localhost:3002`) when starting Vite.

## Commands

- `npm run dev` — start client and API together
- `npm run build` — build the client
- `npm test` — run API/shared unit tests
- `npm start` — run the API in production mode

Set `CLIENT_ORIGIN` to the deployed UI origin and configure the hosting platform to serve the built `client/dist` directory. Run the Express API as a separate service.
