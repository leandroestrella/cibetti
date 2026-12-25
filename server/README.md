# cibetti's backend

a [cloudflare worker](https://developers.cloudflare.com/workers/) with a d1 (sqlite) database, built on [pomuku](https://github.com/leandroestrella/pomuku)'s server package. the app reads and writes only this database, so it answers in a fraction of a second; the kitchen spreadsheet stays a complete, editable copy, kept in sync in both directions.

```
src/schema.ts          the data model: every tab of the sheet as a table, Users as the allowlist
src/shapes.ts          rows turned into what the web app reads
src/units.ts, ids.ts   the unit table and the id rules; the web app imports both
src/transaction.ts     several rows saved as one, with one entry in the activity log
src/worker.ts          the app: pomuku's routes plus cibetti's own
src/checks.ts          what deserves a look in the data
src/importer.ts        reading a recipe page, and asking the ai model
src/images.ts          handing a photo to the image host
src/testing.ts         the backend as tests run it; the web app's tests use it too
migrations/            the database's tables, generated from the schema
scripts/move-sheet.ts    gets a spreadsheet ready for the sync
scripts/move-history.ts  carries the old backend's activity log into the database
```

## what it answers

everything is under `/api/v1`, as json shaped `{ ok: true, … }` or `{ ok: false, error }`, with real http status codes. the cookbook is public; everything else needs someone from the `Users` tab.

| route | who | what |
| --- | --- | --- |
| `GET /health` | anyone | name and version; doesn't touch the database |
| `POST /session` | anyone | trades a google id token for a session |
| `GET /bootstrap` | anyone | recipe cards, ingredients and lists |
| `GET /cookbook/:id` | anyone | one recipe with its lines and steps, or `null` |
| `POST /cookbook`, `DELETE /cookbook/:id` | signed in | saves or removes a recipe with its lines and steps, as one transaction |
| `POST /cookbook/:id/archive`, `/favorite`, `/cooked`, `/image` | signed in | one thing about a recipe |
| `POST /catalog`, `/catalog/:id/archive` | signed in | an ingredient |
| `GET /kitchen` | signed in | pantry, shopping list, plan and products |
| `POST /kitchen/pantry`, `/pantry/deduct`, `/pantry/remove` | signed in | the pantry |
| `POST /kitchen/grocery`, `/grocery/clear`, `/grocery/:id/check`, `/grocery/:id/uncheck` | signed in | the shopping list; checking a line off also fills the pantry |
| `POST /kitchen/plan`, `/plan/remove` | signed in | the week |
| `POST /kitchen/products`, `/products/:id/archive`, `/products/:id/image` | signed in | the products |
| `POST /lists`, `/lists/remove` | signed in | a term of a list |
| `GET /activity` | signed in | the log of every write, newest first |
| `GET /check` | signed in | what deserves a look in the data |
| `POST /import/page`, `/import/recipe` | signed in | reads a recipe from a page or a text |
| `POST /sync/visit` | anyone | looks at the sheet if the last look is a few minutes old |
| `POST /sync` | the sync secret | the sheet's "Sync now" |

only a person's name is ever sent to a browser, never an email. when two people save the same thing at once, the second gets a `409` and tries again on fresh data.

## deploy your own

you need a cloudflare account (the free plan is enough) and node 22.

```bash
cd server && npm install
cp wrangler.jsonc wrangler.local.jsonc      # your instance's settings; gitignored
npx wrangler login
npx wrangler d1 create cibetti              # prints a database_id
```

fill in `wrangler.local.jsonc`; each value is explained there. then:

```bash
npm run migrate     # creates the database's tables
npm run deploy      # prints the worker's address
```

to keep development away from the real kitchen, run a second instance against a copy of the spreadsheet: another settings file (say `wrangler.dev.local.jsonc`, also gitignored) with its own worker name, database and `SHEET_ID`, and `IMAGE_UPLOAD_PREFIX` set to `dev-`. pass it to wrangler with `-c`.

### connecting the sheet

1. **a service account.** in google cloud, a project with the **google sheets api** and the **google drive api** enabled, and a service account with a json key. share the spreadsheet with its email as an **editor**.
2. **get the sheet ready.** the sync needs an `ID` on every row and the lists one term a row, which `setupSheets` doesn't make:

   ```bash
   node scripts/move-sheet.ts --sheet <id> --key <service-account.json> --save ../.temp/tabs            # lists what it would do
   node scripts/move-sheet.ts --sheet <id> --key <service-account.json> --save ../.temp/tabs --apply    # does it
   ```

   `--save` keeps a copy of every tab as it was. it adds columns and a `Terms` tab, and replaces the cells of `Lists` with formulas that show those terms. it refuses to run twice.
3. **the worker's secrets:**

   ```bash
   npx wrangler secret put GOOGLE_SERVICE_ACCOUNT -c wrangler.local.jsonc   # the key file's whole json
   npx wrangler secret put SYNC_SECRET -c wrangler.local.jsonc              # a long random text
   ```

   optional: `IMAGE_UPLOAD_SECRET` for [recipe photos](../cpanel/README.md), `GEMINI_API_KEY` for [importing a recipe](../docs/recipe-import.md).
4. **the sheet's script.** [`../apps-script/sync.js`](../apps-script/sync.js) adds a **Sync** menu. push it (`cd ../apps-script && npm run push`), then set two script properties (project settings → script properties): `SYNC_URL` (`https://<the worker's address>/api/v1/sync`) and `SYNC_SECRET` (the same text as the worker's). reload the sheet; the first use asks for permission.
5. **Sync → Sync now.** the first time, this brings the whole sheet into the database.

6. **only when moving from the apps script backend: its activity log.** this keeps the household's history, and keeps the number of a recipe deleted in the past from being given to a new one, which an old link would then open:

   ```bash
   node scripts/move-history.ts --sheet <id> --key <service-account.json> --out ../.temp/history.sql
   npx wrangler d1 execute DB --remote -c wrangler.local.jsonc --file ../.temp/history.sql
   ```

   do it before anyone adds a recipe on the new backend. running it again replaces what it brought.

from then on a save in the app reaches the sheet a few seconds later, and an edit in the sheet reaches the app on the next "Sync now" or when someone next opens the app. a value the app can't take is listed on a `Sync problems` tab until it's fixed.

## what it costs on the free plan

cloudflare's free plan allows 10 ms of cpu per request. measured on the development worker from cloudflare's own logs, a few requests of each kind, with 10 recipes, 162 ingredients and 43 pantry rows:

| request | cpu, typical | at most |
| --- | --- | --- |
| the cookbook, the kitchen, one recipe, the activity log | 2–6 ms | 7 ms |
| the data check | 9 ms | 12 ms |
| a pantry save, with the push to the sheet that follows it | 14 ms | 32 ms |
| one round of a sync (a full one takes about 15) | 6 ms | 16 ms |

saves and some sync rounds take more than the plan allows; cloudflare let every one finish, since it tolerates occasional overruns. if they start failing, the paid plan is the way out.

## commands

```bash
npm run dev          # the worker on localhost:8787, with a local database (run `npm run migrate:local` first)
npm test             # the whole backend on a local d1, against a spreadsheet kept in memory
npm run typecheck
npm run migrations   # after changing src/schema.ts: writes the next migration file
npm run migrate      # applies migrations to the deployed database
npm run deploy
```
