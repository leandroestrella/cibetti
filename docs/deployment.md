# deployment

cibetti is two things that ship separately:

- **the backend**, a cloudflare worker with a database, kept in sync with a spreadsheet. you deploy it by hand from `server/`.
- **the frontend**, a static build of `web/`. github actions builds it and uploads it over ftps on every push to `master`.

a small apps script stays bound to the spreadsheet: it builds the tabs, and adds the menu that starts a sync.

## two environments

development and production share nothing, so trying something out can never touch the real kitchen.

| | development | production |
| --- | --- | --- |
| spreadsheet | a test copy | the real, private sheet |
| worker settings | `server/wrangler.dev.local.jsonc` | `server/wrangler.local.jsonc` |
| clasp config | `apps-script/.clasp.dev.json` | `apps-script/.clasp.prod.json` |
| `VITE_API_URL` | `web/.env.local` | github repo secret |
| where the app runs | `npm run dev`, localhost | your site |

all of these files are gitignored: they hold your own ids. `server/wrangler.jsonc` and `.clasp.example.json` show their shape.

clasp always works on whatever `apps-script/.clasp.json` points at. switch it with `npm run use:dev` or `npm run use:prod`, and check `npm run target` before every push.

## first-time setup

do this once per environment. each step ends with a way to check it worked; don't move on until it does.

1. **turn on the apps script api** for your google account at [script.google.com/home/usersettings](https://script.google.com/home/usersettings), then `cd apps-script && npm install && npm run login`.
2. **create the sheet and its script.** either make a sheet, open Extensions → Apps Script and copy the script id from Project Settings, or let clasp create both: `npx clasp create --type sheets --title "cibetti (dev)"`. put the script id in `.clasp.dev.json` (or `.clasp.prod.json`), select it with `npm run use:dev`, and `npm run push`.
   *check:* `npm run target` names the environment you meant, and `npm run open` shows the code in the editor.
3. **build the tabs.** in the editor, run `setupSheets` from the Run menu and click through the consent screen.
   *check:* the sheet has every tab from [sheet setup](sheet-setup.md), and `Lists` and `Ingredients` have rows.
4. **create the sign-in client** in the [google cloud console](https://console.cloud.google.com/apis/credentials): an oauth client id of type *web application*, with your site's origin (and `http://localhost:5173` for development) under authorized javascript origins. the consent screen only needs the basic sign-in scopes. while it's in *testing*, only the test users you list can sign in; add everyone on your `Users` tab, or publish it.
5. **deploy the worker and connect the sheet**: [server/README.md](../server/README.md) has the steps.
   *check:* `curl https://<the worker's address>/api/v1/health` answers `{"ok":true,…}`, and after **Sync → Sync now** the app lists your ingredients.
6. **allow people in.** add a row per person to the `Users` tab: `Email` (their google account) and `Name`, then sync.
   *check:* sign in on the app; the pantry opens instead of the sign-in wall.

## shipping backend changes

```bash
cd server
npm test
npm run migrate    # production; only when there's a new file in migrations/
npm run deploy     # production
```

for development, pass the other settings file: `npx wrangler deploy -c wrangler.dev.local.jsonc`, and `npx wrangler d1 migrations apply DB --remote -c wrangler.dev.local.jsonc`.

ship the backend before a frontend that needs it.

## moving from the apps script backend

cibetti first ran on an apps script web app that read the sheet on every request. its code is still in `apps-script/`, for sites that haven't moved. to move one:

**before the day**, with the old app still running and nobody noticing:

1. **rehearse.** `move-sheet.ts` without `--apply` only reads: it lists what it would change and anything odd it found. fix those in the sheet first.
2. **set up the worker** as above, with settings of its own. `GOOGLE_CLIENT_ID` has to be the client your live site already signs people in with, and `ALLOWED_ORIGINS` your site's address. leave `SHEET_ID` empty until the day: a sync that reads the sheet before it's converted would only report problems on it.
3. **note the way back**: the address in the `VITE_API_URL` secret (github never shows it again; `npx clasp deployments` lists it) and the commit `master` is on.

**on the day**, with nobody using the app for about half an hour:

4. **take a backup** of the spreadsheet, then run `move-sheet.ts --apply`. it turns `Lists` into formulas, so from here the old app can't edit the lists; everything else in it keeps working.
5. **sync**: put the sheet's id in `SHEET_ID`, deploy the worker, and use **Sync → Sync now**. then bring the old activity log over with `move-history.ts` (it also keeps old recipe numbers from being reused).
   *check:* `/api/v1/bootstrap` on the worker has the same recipes and ingredients as `?action=bootstrap` on the old address, and the database's pantry has as many rows as the sheet's.
6. **switch.** change the `VITE_API_URL` secret to the worker's address and merge into `master`. the deploy refuses an apps script address, so the new app can't go out pointing at the old backend.
   *check:* sign in on the live site, change something in the pantry, and find it in the sheet. everyone signs in once more.

**going back** is possible for as long as the old web app stays deployed: put the old address back in the secret, revert the merge on `master`, and empty `SHEET_ID` in the worker's settings and redeploy it, so that it leaves the sheet alone. nothing saved meanwhile is lost, as long as it had reached the sheet. to edit the lists in the old app again, put the cells of `Lists` back from the copy `move-sheet.ts --save` kept.

when a week or so has gone by without needing that, undeploy the old web app.

## shipping frontend changes

work happens on `develop`. merging into `master` runs the deploy workflow (`.github/workflows/deployTocPanel.yml`):

```bash
git checkout master
git merge develop
git push
git checkout develop   # go straight back; never commit on master
```

the workflow installs, runs the web tests (a failing test stops the deploy), builds with the secrets below and uploads `web/dist/` over ftps. `web/public/.htaccess` ships with the build and gives apache the spa routing and security headers. watch it with `gh run watch` or in the repo's Actions tab; it can also be re-run by hand from there.

### repo secrets

set under Settings → Secrets and variables → Actions, or with `gh secret set <NAME>`:

| secret | what it is |
| --- | --- |
| `VITE_API_URL` | the **production** worker's address, without `/api/v1` |
| `VITE_GOOGLE_CLIENT_ID` | the oauth client id |
| `FTP_SERVER` | the ftp host |
| `FTP_USERNAME` | an ftp account scoped to the site's folder |
| `FTP_PASSWORD` | that account's password |

neither `VITE_*` value is really secret: the client id is public by design, and every private read and write is checked on the server against a google-verified token and the `Users` tab. they live in secrets so the repo stays free of any one instance's config.

### the mock-mode guard

a build with no `VITE_API_URL` doesn't fail on its own: it runs in **mock mode**, on the sample data in `web/src/api/mock.ts`. that's what you want locally with no backend, and never what you want on the live site. so the workflow's "check backend config" step stops the deploy when either `VITE_*` secret is empty, and an emptied secret can't quietly replace the real app with sample data.

### files on the server the deploy must not touch

the ftp action syncs `web/dist/` and deletes whatever isn't in it, except the paths under `exclude`. `private/` and `backup/` are listed there for the [spreadsheet backups](backups.md) kept on the server; anything else you put on the server by hand needs adding to that list, or the next deploy removes it.

## recipe photos on your own host

a recipe's photo can be a link to any site, and that's all the app needs. the
three buttons in the recipe editor — camera, upload, and "save a copy" of the
link — do something more: they put the picture in `recipe-images/` on this
site's own hosting, so the recipe stops depending on a page that may vanish.

that needs a small php receiver in the docroot, one worker setting and one secret;
[cpanel/README.md](../cpanel/README.md) is the whole setup, and it is optional —
without it those three buttons refuse with "image hosting is not configured" and
nothing else changes.

two things not to lose sight of:

- `upload-image.php` and `recipe-images/**` are in the deploy's `exclude` list.
  they live on the server and not in the build, so without that the next deploy
  deletes them.
- the secret is per site. don't reuse the one another app on the same hosting
  account uses.

## spreadsheet backups

the sheet is the copy of the kitchen you can read and keep. a daily cpanel cron job pulls an xlsx export of it into `private/backups/` on the host, behind a deny-all `.htaccess`, keeping 14 daily and 6 monthly copies. [backups](backups.md) is the whole setup — a service account, the script, the cron entry — plus how to try a run by hand and how to restore.

## local development against a sheet

put the **development** worker's address and the client id in `web/.env.local` and run `npm run dev`. with `VITE_API_URL` empty you get mock mode instead. `npm test` always runs in mock mode whatever `.env.local` says (see `web/vitest.config.ts`), so tests never reach a deployed backend.
