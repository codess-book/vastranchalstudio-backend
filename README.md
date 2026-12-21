# Vastranchal Studio: API

Node 22 + Express 5 + MongoDB (Mongoose) + Zod + Pino.

## Getting started

```bash
nvm use                 # Node 22
npm install
cp .env.example .env    # then fill in the secrets
npm run dev             # http://localhost:5000/api/v1/health
npm test                # all tests, on a throwaway in-memory database
npm run seed:dev        # local owner login + sample catalog (photos to Cloudinary dev folder)
```

Local MongoDB must run as a replica set (`replSetName: rs0` in `mongod.cfg`, then
`rs.initiate()` once): orders, stock and payments use transactions.

## Environments

| Branch        | Runs on        | Config from          | Database      |
| ------------- | -------------- | -------------------- | ------------- |
| `development` | Your laptop    | `.env` (git-ignored) | Local MongoDB |
| `main`        | Hosting server | Dashboard env vars   | MongoDB Atlas |

Same keys everywhere (see `.env.example`); only the values differ. Production
secrets never live in a file. `src/config/env.js` validates everything at startup
and refuses to boot with unsafe production settings.

## Admin team and sign-in

- **First owner** (and only way to add one without the admin): `npm run create-owner -- --name "Full Name" --email owner@example.com`.
  It prints a one-time link (valid 7 days) where the owner chooses their password, so no
  password is typed in a terminal. In production run it from the hosting shell.
- Everyone else is invited from the admin's Team page; the email link works once.
- Sessions are server-side: the `vs_admin` cookie (httpOnly, path `/api/v1/admin`) holds a
  random token and only its sha256 is stored. 8 hours, or 7 days with "remember me".
  Signing out, a password reset or turning sign-in off deletes the sessions at once.
- Passwords: scrypt (Node built-in), at least 10 characters, never the email. 5 wrong
  passwords lock that email for 15 minutes; reset links last 30 minutes.
- Only the admin website (`ADMIN_URL`) may call `/api/v1/admin` from a browser, and every
  change must carry its Origin header (blocks cross-site request forgery).
- Emailed links put the secret after `#`, so it never reaches server logs.

## Photos and videos (Cloudinary)

- The admin uploads straight to Cloudinary with a signature from `POST /admin/media/sign`;
  files never pass through the API. Everything lives under `CLOUDINARY_FOLDER`
  (`vastranchal/dev` or `vastranchal/prod`), one sub-folder per use.
- Saved photos must come from that folder (`mediaImage` schema), so no outside image can be
  put on the store. Store `{ url, publicId, width, height }`; screens ask Cloudinary for the
  size and format they need (`f_auto,q_auto,w_...`).
- A file is deleted from Cloudinary when nothing uses it any more (`releaseMedia`), never
  while another product still does (duplicates share photos).
- Reel videos (up to 60 s, 100 MB): Cloudinary makes a phone-sized copy on upload
  (`REEL_VIDEO`: 720 px wide, compressed MP4), and the store plays that copy. The cover is
  a frame from the video, uploaded as a photo.
- At launch: a new API key for production, and delete the `vastranchal/dev` folder.

## Website content

- Home banners, the lookbook and the pages (about, FAQs, policies) are one document each in
  `sitecontents`, saved whole from the admin. Reels have their own collection.
- Until the team first saves a part, the API sends its starting wording
  (`src/modules/content/defaults/`): policies and FAQs are ready, photos are empty, and the
  lookbook stays off until it has three looks. **Policies are drafts**: the client (ideally
  with a lawyer) reviews them before launch.
- Sample photos, videos and content are only added by `npm run seed:dev`, never in production.

## Shop website API (`/api/v1/store`)

- Public, no sign-in. Shows only **live** products in **visible** categories; drafts, hidden
  products and hidden categories answer 404.
- Collections: `all`, `ethnic`, `western`, `new-arrivals` (added in the last 30 days),
  `bestsellers`, `sale` (20%+ off), or a category id. Rules and wording: `src/config/store.js`.
- Filters (`size`, `color`, `price`, `discount`, `sort`) ignore unknown values, since shoppers
  share and edit links. A size filter only matches sizes in stock.
- Reviews are saved as `pending` and shown only once approved (the admin screen comes later).
  Back-in-stock requests are kept once per phone and size.

## Structure

```
src/
  server.js        Startup, graceful shutdown, crash handlers
  app.js           Express app: security, CORS, logging, routes, errors
  config/          env (validated), logger, database, permissions (roles)
  middlewares/     errorHandler, notFound, rateLimiter, validate, requireAdmin,
                   requirePermission, adminOrigin
  modules/<name>/  One folder per feature: routes, controller, service, model, schema
  routes/index.js  Mounts every module under API_PREFIX
  services/email/  sendEmail(): console (dev), memory (tests), brevo (real delivery)
  utils/           AppError, response, schemas, pagination, transaction, crypto
scripts/           create-owner (first owner), seed-dev (local sample data)
tests/             Vitest + Supertest; setup/ starts the in-memory replica set
```

## API conventions

- Success: `{ success: true, data, meta? }`. Lists: `data: { items, pagination: { page, pageSize, total, pageCount } }`
  from `paginate()` / `paginateArray()`, with `?page=&pageSize=` read by `pageQuery`.
- Error: `{ success: false, error: { code, message, field?, params?, details? }, requestId }`.
  Clients show `code` in the reader's language (the admin's `errors.json`) filled in with
  `params`; `field` puts it under the right form field. `message` is English, for logs.
- Throw `AppError` from anywhere, always with a code:
  `AppError.conflict('COUPON_CODE_TAKEN', 'Coupon code already exists', { field: 'code', params: { code } })`.
  Express 5 forwards async errors, so no try/catch or asyncHandler is needed.
- Validate every input with `validate({ body, params, query })` and a Zod schema built from
  `src/utils/schemas.js`. Schema messages are codes (`text(120)` fails with `TEXT_TOO_LONG`,
  `params: { max: 120 }`); a failure answers 422 with the first problem as `code`/`field`.
- Money is whole rupees (`rupees`). Emails are stored lowercase; phones as 10 digits.
- Admin routes check `requirePermission(PERMISSIONS.X)`; roles live in `src/config/permissions.js`
  and must match the admin's copy.
- Writes that must happen together (an order and its stock) go in `withTransaction()`;
  send emails and call payment APIs after it, never inside.
- Record team and order actions with `recordActivity(req, { action, target, data })`: people
  are stored by id, never by name.
- Emails only through `sendEmail()`.
- Never use `console.log`; use `req.log` in requests, `logger` elsewhere.

## Tests

`npm test` runs every test against an in-memory MongoDB replica set (transactions included);
each test file gets its own empty database. On Windows the installed MongoDB is used when
present (the Windows download is ~900 MB); set `MONGOMS_SYSTEM_BINARY` to point elsewhere.
Every endpoint ships with tests: success, refusals (with their codes) and permissions.

## Backup and launch clean-up

Each command asks for the database address and never reads it from `.env`.

- `npm run backup`: saves the whole database to `vastranchal-backups` in your user folder and
  checks it. The files hold customers' details: keep them private.
- `npm run backup:restore -- "<folder>"`: puts a backup into an **empty** database.
- `npm run launch:clean`: lists the test orders, shoppers and sample products. Nothing changes until
  it is run with `-- --delete` and the typed confirmation. Take a backup first.
- `ALERT_EMAIL` (hosting settings): this address gets an email when the API has an unexpected error.
