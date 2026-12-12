# Vastranchal Studio: API

Node 22 + Express 5 + MongoDB (Mongoose) + Zod + Pino.

## Getting started

```bash
nvm use                 # Node 22
npm install
cp .env.example .env    # then fill in the secrets
npm run dev             # http://localhost:5000/api/v1/health
npm test                # all tests, on a throwaway in-memory database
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

## Structure

```
src/
  server.js        Startup, graceful shutdown, crash handlers
  app.js           Express app: security, CORS, logging, routes, errors
  config/          env (validated), logger, database, permissions (roles)
  middlewares/     errorHandler, notFound, rateLimiter, validate, requirePermission
  modules/<name>/  One folder per feature: routes, controller, service, model, schema
  routes/index.js  Mounts every module under API_PREFIX
  services/email/  sendEmail(): console in development, memory in tests
  utils/           AppError, response, schemas, pagination, transaction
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
