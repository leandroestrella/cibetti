# recipe image hosting on cPanel

lets a signed-in cook **put a recipe's photo on your own host**: taken with the
phone camera, picked from the device, or copied from a link found elsewhere. the
stored url is written back into the `Image URL` column, so the recipe stops
depending on whatever site the picture came from.

```
browser  ──▶  apps script (sign-in checked)  ──▶  upload-image.php (shared secret)  ──▶  recipe-images/<id>.jpg
                writes Image URL  ◀───────────────  returns the public url
```

the browser never talks to the php endpoint and never holds the secret. apps
script does, after it has verified the sign-in and that the recipe exists.

this directory also holds [`backup/run-backup.php`](backup/run-backup.php), the
daily spreadsheet-backup cron script. it's a different setup with the opposite
data flow — it *pulls* from google instead of being called — so it has its own
guide, [docs/backups.md](../docs/backups.md).

## one-time setup

### 1. put the endpoint on the host

copy [`upload-image.php`](upload-image.php) into the **cibetti docroot** (the
folder holding the app's `index.html`), over sftp or the cpanel file manager. it
creates `recipe-images/` next to itself on first use.

photos are then served as static files at
`https://<your-host>/recipe-images/<recipe id>.jpg`. the app's `.htaccess`
serves real files before the spa fallback, so those paths resolve.

the deploy **deletes whatever is on the server and not in the build**, so both
`upload-image.php` and `recipe-images/**` are listed in the workflow's `exclude`
list. if that list is ever rewritten, keep them: without them the first deploy
afterwards takes every recipe photo with it.

uploads are validated as real images and stored with a forced image extension,
so nothing executable can land in that folder — and there is deliberately no
`.htaccess` inside it, since directives like `php_flag` return 500 under
cpanel's php-fpm.

### 2. set the shared secret

pick a long random string — its own, not one reused from another app on the same
hosting account. set it in **two** places to the same value:

- **on the host** — as the `RECIPE_IMAGE_UPLOAD_SECRET` environment variable
  (cpanel → multiphp ini / "environment variables"), or, if that is awkward,
  edit the `$SECRET = ...` line in `upload-image.php`.
- **in apps script** — project settings → script properties →
  `IMAGE_UPLOAD_SECRET`.

### 3. point apps script at the endpoint

one more script property:

- `IMAGE_UPLOAD_URL` = `https://<your-host>/upload-image.php`

and, on the **development** script only:

- `IMAGE_UPLOAD_PREFIX` = `dev-`

both sheets upload to the same folder, and each mints its own recipe ids, so
the development sheet's `PRI-RIS-002` is a different recipe from production's.
without the prefix, trying the feature on development replaces a real recipe's
photo. production has no prefix, so its files are exactly `<recipe id>.jpg`.

without both properties the app refuses the three buttons with "image hosting is
not configured", and nothing else changes: a pasted link still works as before.

### 4. deploy the backend

the `saveRecipeImage` action has to be live:

```bash
cd apps-script
npm run target     # dev first
npm run push
npm run deploy
```

no re-authorisation is needed — the upload uses `UrlFetchApp`, the scope the
sign-in check already holds.

## trying it

with the dev sheet selected, open a saved recipe's editor and use *take a photo*
(phone), *upload a photo*, or paste a link and press *save a copy*. each one
should replace the image link with a `https://<your-host>/recipe-images/…?v=…`
url and show the photo. then repeat on production with the production secret.

if the host answers `bad secret`, the two values differ (a trailing newline in
the cpanel field counts). `not an image` means the file never decoded — a heic
picked on a desktop browser is the usual cause; the app converts what it can
decode to jpeg before sending.
