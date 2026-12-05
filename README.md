# BIG-SHOT Pool Hall

A React/Vite booking experience, Express API, and Supabase/PostgreSQL backend for a ten-table pool hall.

## Requirements

- Node.js 20+
- A Supabase project
- Supabase Auth email/password enabled for the hall owner

## Setup

1. Copy `server/.env.example` to `server/.env` and set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `CLIENT_ORIGIN`.
2. Copy `client/.env.example` to `client/.env` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
3. Apply the SQL migrations in `supabase/migrations/` to the Supabase project using the SQL editor or Supabase CLI.
4. In Supabase Auth, create the owner account and assign `app_metadata.role = "owner"` using a trusted admin method. Never set owner privileges through client-side user metadata.
5. Run `npm install`, then `npm run dev`. The UI is served at `http://localhost:5173` and the API at `http://localhost:3001`.
6. Sign in to the owner dashboard to set the hall-wide USD and SLSH hourly rates manually, plus the Zaad/eDahab merchant numbers and USSD formats for each currency. SLSH bookings remain unavailable until an SLSH hourly rate is configured.

The latest migration adds global per-currency pricing, currency-specific payment details, and Open Table sessions. It seeds the USD rate from Table 1's existing rate and applies it to every table; review the hall-wide rates in the dashboard after migrating. For an Open Table booking, the customer pays a one-hour deposit; confirm the payment and select **Start Session** when play begins. The dashboard tracks elapsed time until **End Session & Set Final Total** records the final total, including the deposit already paid.

Zaad and eDahab use separate editable USSD formats for each USD/SLSH combination. Defaults are `*880*{merchant}*{amount}#` for Zaad and `*110*{merchant}*{amount}#` for eDahab; each currency/provider setting can be customized independently (the defaults use the provider's standard code). Formats accept only digits, `*`, `#`, and exactly one `{merchant}` and `{amount}` placeholder. Checkout identifies the selected provider and currency and shows its configured merchant number, amount, instructions, and resulting dial code. Configure the merchant number for each currency/provider pair in the owner dashboard.

The service-role key is only used by the server and must never be added to a `VITE_` variable. The browser uses the anon key for owner sign-in; API admin routes verify the access token and owner app-metadata role.
During development, local API URLs in `VITE_API_URL` are routed through Vite's same-origin proxy. If the API uses a non-default port, set `API_PROXY_TARGET` (for example, `API_PROXY_TARGET=http://localhost:3002`) when starting Vite.

## Commands

- `npm run dev` — start client and API together
- `npm run build` — build the client
- `npm test` — run API/shared unit tests
- `npm start` — run the API in production mode

Set `CLIENT_ORIGIN` to the deployed UI origin and configure the hosting platform to serve the built `client/dist` directory. Run the Express API as a separate service.
