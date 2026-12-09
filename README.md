# Vastranchal Studio: API

Node 22 + Express 5 + MongoDB (Mongoose) + Zod + Pino.

## Getting started

```bash
nvm use                 # Node 22
npm install
cp .env.example .env    # then fill in the secrets
npm run dev             # http://localhost:5000/api/v1/health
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
  config/          env (validated), logger, database
  middlewares/     errorHandler, notFound, rateLimiter, validate
  modules/<name>/  One folder per feature: routes, controller, service, model, schema
  routes/index.js  Mounts every module under API_PREFIX
  utils/           AppError, response helpers
```

## API conventions

- Success: `{ success: true, data, meta? }`
- Error: `{ success: false, error: { code, message, details? }, requestId }`
- Throw `AppError` (e.g. `AppError.notFound()`) from anywhere; Express 5 forwards
  async errors, so no try/catch or asyncHandler is needed.
- Validate every input with `validate({ body, params, query })` and a Zod schema.
- Never use `console.log`; use `req.log` in requests, `logger` elsewhere.
