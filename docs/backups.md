# spreadsheet backups

the google sheet is the only copy of every recipe and the kitchen: nothing else snapshots it. a cpanel **cron job** runs [`cpanel/backup/run-backup.php`](../cpanel/backup/run-backup.php) once a day. it exports the sheet to xlsx and keeps the file on the host, in `private/backups/` inside the docroot, where a deny-all `.htaccess` stops it from ever being served. old copies rotate out: the last 14 daily backups stay, plus the last backup of each of the 6 months before those.

```
cron on cpanel  ──▶  google (service account token)  ──▶  drive export (xlsx)
      │
      └──▶  private/backups/backup-<utc date>_<time>.xlsx   (rotation: 14 daily + 6 monthly)
```

## why a cron *pull*

the obvious design is an apps script time trigger that exports the sheet and posts it to a php endpoint on the host. on this hosting that doesn't work: an inbound waf answers 403 to every request from google's servers, whatever the payload or user agent, and the cpanel account has no panel to add an exception. a sibling app on the same hosting hit exactly that.

pulling turns it around. the script runs **on** cpanel and reaches out to google; nothing from google reaches in, so there's no request for a waf to block and no public endpoint to protect.

## why a service account

not the app's own google sign-in. the `cibetti` oauth client is in *testing*, and a testing app's refresh tokens expire after 7 days: a backup built on one would work for a week and then stop without a word. a service account signs its own tokens with a key and has no such expiry. it can only read what's shared with it, so it gets **viewer** on the sheet and nothing else.

mint one for cibetti; don't reuse a sibling app's. a leaked key then reaches one sheet, not all of them.

## why these folders

- `private/` sits **inside** the docroot, not above it. the `.htaccess` deny-all is what keeps it private, and it works the same whatever cpanel puts above the docroot.
- `run-backup.php` lives in its own `backup/` folder, not next to `index.html`. on this hosting, a cron script placed directly in a domain's docroot failed every run with a bare `Status: 500` and no output, before any of its own code ran; the same script one folder down worked. the likely cause is the per-domain php dispatcher routing a docroot script as a web request. not proven, but the subfolder costs nothing.
- neither is in the build, so the deploy's `exclude` list names `**/private/**` and `**/backup/**` (see [deployment](deployment.md#files-on-the-server-the-deploy-must-not-touch)). without that, the next deploy would delete both, backups included.

the script also refuses to run over http: `https://<your-host>/backup/run-backup.php` answers "This script only runs from cron, not the web." it checks for an http request method rather than `PHP_SAPI === 'cli'`, because some cpanel php setups run cron through a cgi binary that doesn't call itself `cli`.

## setup

do it for production; development is optional (see step 4). each step ends with a check.

**1. create the service account**, in the [google cloud console](https://console.cloud.google.com/), project `cibetti` (the one holding the sign-in client):

1. **apis & services → library** → *google drive api* → **enable**. the app itself never needed it; the export call does.
2. **iam & admin → service accounts → create service account**, named e.g. `cibetti-backup`. skip the project role: it only needs one file, shared next.
3. open it → **keys** → **add key → create new key → json** and download it. it holds a `client_email` and a `private_key`; both go into the config file in step 4. keep the json out of the repo and delete the download once the config is on the host.

*check:* the service account's page shows one key.

**2. share the sheet with it.** open the production sheet → **share** → paste the `client_email` (`cibetti-backup@<project>.iam.gserviceaccount.com`) → **viewer** (or **editor**, if the worker's sync uses the same account) → untick *notify* → share. the sheet stays private to everyone else.

the spreadsheet id is the part of the url between `/d/` and `/edit`.

**3. put the script on the host.** over sftp or the cpanel file manager, create `backup/` in the cibetti docroot (the folder holding `index.html`) and copy `cpanel/backup/run-backup.php` into it.

**4. create `private/` and the config**, as a sibling of `backup/` (in the docroot, not inside `backup/`). first the lock:

```apache
# private/.htaccess — blocks every request under this folder, whatever the
# filename, regardless of apache version.
<IfModule mod_authz_core.c>
  Require all denied
</IfModule>
<IfModule !mod_authz_core.c>
  Order deny,allow
  Deny from all
</IfModule>
```

then the config, `private/cibetti-backup-config.php`:

```php
<?php
return [
  'spreadsheetId' => 'THE_SPREADSHEET_ID_FROM_STEP_2',
  'serviceAccountEmail' => 'cibetti-backup@<project>.iam.gserviceaccount.com',
  'serviceAccountPrivateKey' => "-----BEGIN PRIVATE KEY-----\nPASTE...\n-----END PRIVATE KEY-----\n",
  // absolute path; created on the first run. cpanel's file manager shows the docroot's full path.
  'backupsDir' => '/home/<account>/<docroot>/private/backups',
  'dailyKeep' => 14,
  'monthlyKeep' => 6,
];
```

the json's `private_key` pastes in as-is, `\n`s and all: inside a php double-quoted string they become real newlines, same as in the json. this file holds a real private key; it never goes into git (`.gitignore` lists it as a safety net against a local draft).

backing up the development sheet too? there's one cpanel account for both, so give each its own file, e.g. `cibetti-backup-config-prod.php` and `cibetti-backup-config-dev.php`, each with its own `spreadsheetId` and its own `backupsDir` (`private/backups-dev`), and pass the filename as the script's argument in step 5. share the development sheet with the same service account.

*check:* both of these should refuse:

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://<your-host>/private/cibetti-backup-config.php
# 403 — the .htaccess is blocking it
curl -s https://<your-host>/backup/run-backup.php
# This script only runs from cron, not the web.
```

**5. add the cron job.** cpanel → **cron jobs** → **add new cron job**:

| field | value |
| --- | --- |
| minute | `0` |
| hour | `3` |
| day / month / weekday | `*` |
| command | `php /home/<account>/<docroot>/backup/run-backup.php cibetti-backup-config-prod.php > /home/<account>/<docroot>/private/last-run.log 2>&1` |

without an argument the script reads `cibetti-backup-config.php`. the cron page shows which `php` to call if plain `php` doesn't resolve (sometimes a versioned path like `/usr/local/bin/ea-php82`). the redirect keeps the last run's output in `private/last-run.log`, behind the same lock, as a "did last night's backup work" check; without it cpanel emails every run's output to the account's contact address.

## trying a run by hand

don't wait for 3 am. with ssh or cpanel's terminal, run the command from step 5 without the redirect:

```bash
php /home/<account>/<docroot>/backup/run-backup.php cibetti-backup-config-prod.php
# Backup stored: backup-2026-09-19_150212.xlsx
```

without shell access, set the cron's minute to `*/5` for a moment, wait, read `private/last-run.log`, then put `0` back.

then download the new file from `private/backups/` and open it: every tab of the sheet should be there. the time in the filename is utc.

on this hosting, cron's `php` is the cgi binary, so the log may start with a `Content-type: text/html` header line and a blank line. that's harmless; the line after it is the result:

- `Backup stored: backup-<date>_<time>.xlsx` — done, followed by `(deleted: …)` when rotation removed older files.
- `Backup not configured — missing …` — the config file isn't at that path, or the argument names the wrong file.
- `Backup failed: Failed to sign JWT …` — the private key in the config is mangled; paste the json's `private_key` again.
- `Backup failed: Token exchange failed: HTTP …` — google refused the token: the email and key don't belong to the same service account, or the key was deleted.
- `Backup failed: Spreadsheet export failed: HTTP 403/404 …` — the sheet isn't shared with the service account, the id is wrong, or the drive api isn't enabled yet (the message says which).
- a bare `Status: 500` with nothing else — the script is sitting in the docroot instead of `backup/`.

## restoring

a backup is plain data. the apps script lives in the repo and is pushed with clasp, not stored in the sheet, and the app reads its own database, which the sheet is kept in sync with. so restore **into the existing sheet** whenever you can: the bound script and its properties stay put, and the worker keeps syncing with the same sheet.

1. download the backup you want from `private/backups/` and upload it to google drive.
2. in the live sheet, **file → import** → pick the xlsx → *replace current sheet* to restore one tab (with that tab open), or *replace spreadsheet* to restore everything. the import brings values only; the header rows and ids come back exactly as they were exported.
3. **Sync → Sync now** brings the restored values into the app. rows the backup doesn't have stay in the app; *Sync now, removing rows deleted here* removes them too. then look at `Sync problems` and at the ingredients page for anything that no longer lines up.

to restore just a few rows (a recipe deleted by mistake), open the xlsx in drive as its own sheet and copy those rows across instead: a whole-tab import also throws away everything added since the backup.

if the sheet itself is gone, open the xlsx with google sheets to get a new spreadsheet, bind a script to it and push ([deployment](deployment.md#first-time-setup), steps 1–2), and set its script properties again. share it with the service account as an editor, put its id in the worker's `SHEET_ID` and in the backup config, and deploy the worker. the app's address doesn't change.
