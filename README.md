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

## Owner app and background booking alerts

The authenticated owner dashboard offers an install prompt for the BIG-SHOT owner web app. To enable push alerts after the browser is closed, apply the new `20261228` migrations in timestamp order, generate VAPID keys with `npx web-push generate-vapid-keys`, and set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` on the API service. Keep the private key only in the API environment; the API exposes the public key to the authenticated owner dashboard.

Restart the API, sign in to `/admin`, install the owner app, then click **Enable background alerts** and allow notifications. The always-running Express API checks confirmed timed bookings every 30 seconds and sends each overdue alert once per subscribed device. The API host must run continuously (not scale to zero); browser/OS notification settings and network connectivity must also allow push delivery.

## Commands

- `npm run dev` — start client and API together
- `npm run build` — build the client
- `npm test` — run API/shared unit tests
- `npm start` — run the API in production mode

Set `CLIENT_ORIGIN` to the deployed UI origin and configure the hosting platform to serve the built `client/dist` directory. Run the Express API as a separate service.
