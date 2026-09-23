# deployment

cibetti is two things that ship separately:

- **the backend**, a google apps script web app bound to a spreadsheet. you push it with clasp and redeploy it by hand.
- **the frontend**, a static build of `web/`. github actions builds it and uploads it over ftps on every push to `master`.

## two environments

development and production use **separate spreadsheets**, each with its own bound apps script project and its own `/exec` url. nothing is shared, so trying something out locally can never touch the real kitchen.

| | development | production |
| --- | --- | --- |
| spreadsheet | a test copy | the real, private sheet |
| clasp config | `apps-script/.clasp.dev.json` | `apps-script/.clasp.prod.json` |
| `VITE_API_URL` | `web/.env.local` | github repo secret |
| where the app runs | `npm run dev`, localhost | your site |

all clasp config files are gitignored: they hold your own script ids. `.clasp.example.json` shows the shape.

clasp always works on whatever `apps-script/.clasp.json` points at. switch it with:

```bash
npm run use:dev    # copies .clasp.dev.json over .clasp.json
npm run use:prod   # copies .clasp.prod.json over .clasp.json
npm run target     # says which one is active
```

check `npm run target` before every push. pushing half-finished code to production is the easy mistake here.

## first-time setup

do this once per environment. each step ends with a way to check it worked; don't move on until it does.

1. **turn on the apps script api** for your google account at [script.google.com/home/usersettings](https://script.google.com/home/usersettings), then `cd apps-script && npm install && npm run login`.
2. **create the sheet and its script.** either make a sheet, open Extensions → Apps Script and copy the script id from Project Settings, or let clasp create both: `npx clasp create --type sheets --title "cibetti (dev)"`. put the script id in `.clasp.dev.json` (or `.clasp.prod.json`) and select it with `npm run use:dev`.
   *check:* `npm run target` names the environment you meant.
3. **push the code**: `npm run push`.
   *check:* `npm run open` shows `Code.gs`, `sheets.gs`, `writes.gs` and the rest in the editor.
4. **build the tabs.** in the editor, run `setupSheets` from the Run menu and click through the consent screen (the script asks for "this spreadsheet only" and "connect to an external service", the latter to verify sign-in tokens).
   *check:* the sheet has every tab from [sheet setup](sheet-setup.md), and `Lists` and `Ingredients` have rows.
5. **deploy the web app**: `npm run deploy`. the first time there's no deployment to update, so clasp creates one and prints its id. add it to `.clasp.dev.json` (and `.clasp.json`) as `"deploymentId"`. the manifest already sets "execute as: me" and "who has access: anyone".
   *check:* `curl -sL "https://script.google.com/macros/s/<deployment id>/exec?action=health"` answers `{"ok":true,…}`.
6. **create the sign-in client** in the [google cloud console](https://console.cloud.google.com/apis/credentials): an oauth client id of type *web application*, with your site's origin (and `http://localhost:5173` for development) under authorized javascript origins. the consent screen only needs the basic sign-in scopes. while it's in *testing*, only the test users you list can sign in; add everyone on your `Users` tab, or publish it.
7. **tell the backend about it.** in the editor, Project Settings → Script Properties, add `OAUTH_CLIENT_ID` with the client id. without it every sign-in is refused.
   optional: `GEMINI_API_KEY` there too lets **import a recipe** ask gemini to read a recipe; without it the copy-the-prompt route still works. see [recipe import](recipe-import.md).
8. **allow people in.** add a row per person to the `Users` tab: `Email` (their google account) and `Name`.
   *check:* sign in on the app; the pantry opens instead of the sign-in wall.

## shipping backend changes

pushing is not deploying. `npm run push` updates the script's code, but the `/exec` url keeps serving the version it was deployed with until you deploy again:

```bash
npm test          # in apps-script/
npm run target    # the right environment?
npm run push
npm run deploy    # updates the pinned deployment in place
```

`npm run deploy` passes the `deploymentId` from `.clasp.json` to `clasp deploy -i`, so the existing deployment gets the new code and its url stays the same. a bare `clasp deploy` creates a *second* deployment with a new url, which the app never talks to, and nothing tells you so.

**symptom of a forgotten deploy:** the app gets `unknown action: …` for something you just added, or old behaviour for something you changed. give a fresh deploy a minute before deciding it didn't work: google takes a moment to serve the new version.

if a change needs new tabs or columns, run `setupSheets` again after deploying, then `validateSheet` to see whether any existing rows need attention.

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
| `VITE_API_URL` | the **production** script's `/exec` url |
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

that needs a small php receiver in the docroot and two script properties;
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

the sheet is the only copy of the kitchen. a daily cpanel cron job pulls an xlsx export of it into `private/backups/` on the host, behind a deny-all `.htaccess`, keeping 14 daily and 6 monthly copies. [backups](backups.md) is the whole setup — a service account, the script, the cron entry — plus how to try a run by hand and how to restore.

## local development against a sheet

put the **development** `/exec` url and the client id in `web/.env.local` and run `npm run dev`. with `VITE_API_URL` empty you get mock mode instead. `npm test` always runs in mock mode whatever `.env.local` says (see `web/vitest.config.ts`), so tests never write to a real sheet.
