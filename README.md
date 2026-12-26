<img src="assets/cibetti.gif" alt="cibetti mascot" width=15%>

🇬🇧 English · 🇮🇹 [Italiano](README.it.md) · 🇪🇸 [Español](README.es.md)

# cibetti

a web app for the everyday cycle of food — saving recipes, knowing what's in the kitchen, and answering the only question that really matters at seven in the evening: **what are we eating?**

**cibetti** sounds like a surname, and it's meant to. underneath it there's *cibo*, and there's the *civetta* — the little owl that italian tradition casts as the watchful, knowing one. so the app is named after a person who might be an owl, or an owl who might be a person. either way it knows what's in your kitchen, it remembers what you keep meaning to cook, and it has opinions.

## how it works?

recipes, ingredients, pantry and shopping list live in a small database behind a cloudflare worker, and in one google sheet that mirrors it: a change in the app reaches the sheet in seconds, and an edit in the sheet reaches the app. recipes are public — share a link to one and it opens for anyone. your kitchen is not: the pantry, the shopping list and the meal plan, along with every write, are verified against a google id token and an allowlist before the backend answers.

```mermaid
%%{init: {'theme': 'dark'}}%%
flowchart LR
    V[anyone] -->|browse a recipe| SPA[cibetti web app]
    Y[you] -->|google sign-in| SPA
    SPA -->|recipes, public read| API[cloudflare worker + database]
    SPA -->|pantry · list · plan, token-verified| API
    API --> SHEET[(private google sheet)]
```

## features

- 🍅 **quantities, not just names** — every recipe line and every pantry row carries an amount and a unit: `2 carrots`, `300 g pasta`, `1 tbsp olive oil`. type it in one field, in english, italiano or español, and cibetti works out which part is the number, which is the unit and which is the ingredient
- 🧮 **what am I missing?** — open a recipe and cibetti compares it against what's actually in your kitchen, line by line: enough, not enough, missing, or *can't tell*. one tap puts exactly the shortfall on the shopping list — the 200 g you're short, not the whole 500 g
- 🦉 **it says when it doesn't know** — comparing `2 pieces` against `300 g` needs to know what one of them weighs. if the ingredient doesn't carry that, cibetti reports `can't tell` instead of guessing. a wrong answer about dinner is worse than an honest shrug, and the fix is one number on the ingredients tab
- ⏱️ **timings** — prep, cook and rest for the whole recipe, and minutes on individual steps where they matter, with a real countdown for the ones that deserve one ("simmer 20 min") and a plain estimate for the ones that don't ("chop the onions, ~5 min")
- 🍽️ **scale the portions** — a recipe written for 4 rescaled to 6, quantities and shortfalls following along. pinches and *q.b.* stay pinches and *q.b.*, because they don't scale
- 🧺 **a pantry that stays honest** — what you have, where it lives, when you opened it, when it's about to run out. it updates itself as you shop and as you cook, and flags the rows where it had to make a judgement call
- 🛒 **a shopping list that knows the shop** — grouped by aisle in the order you actually walk them, big enough to tap with one hand and a basket in the other. check something off and it lands in the pantry — with the amount you *actually bought*, since a 400 g ask usually comes home as a 500 g box
- 📅 **plan the week** — assign recipes to days, then generate one list for all of it. the two meals that both want onions produce one line for the total, not two lines you'll each buy separately
- 🍳 **cook mode** — the steps, full screen, with their timers, and at the end an optional "take these out of the kitchen" that subtracts what you used. it never deducts what it can't measure, and never lets a pantry row go negative
- 🥕 **a trilingual ingredient catalog** — every ingredient carries its english, italian and spanish names plus however many aliases you teach it, so a recipe written in italian matches a pantry kept in english. cibetti never guesses at a near-match; it asks once, learns the word, and knows it in all three languages from then on
- 🍷 **the bottle you liked** — save a specific product as a kind of an ingredient (that salice salentino is a red wine), with 👍 or 👎, the shop and roughly what it cost. the ingredient shows what you liked, and the shopping list says which one to pick up, and which one not to buy again
- 🔗 **links to recipes elsewhere** — found one on a blog or in a video and not ready to type it out? save the link. it sits in the recipe list with a chain on it, filters and favourites work on it, and when you do cook it, "write it out in cibetti" turns it into a real recipe without losing its photo or its number
- 🪄 **import from a link or a paste** — give it a recipe page's address, or paste the recipe from a message or a pdf, and an ai model reads it into the editor for you to check before saving. it can go through google's free gemini tier, or you copy the prompt into whatever assistant you already use and paste the answer back: no key, no account
- 📷 **a photo that stays** — take one with the phone, pick one from the device, or paste a link and press "save a copy": the picture lands on your own hosting, named after the recipe, so it keeps showing years after the page you found it on is gone
- 🕘 **an activity log** — every change recorded with who, when, and exactly what it was before
- ⚙️ **the lists are yours to extend** — courses, cuisines, tags, categories, meal slots and pantry places all come from one tab of the sheet. a settings page adds to them and removes what nothing uses any more from inside the app, so filing a recipe under a cuisine nobody has typed yet no longer means opening the spreadsheet
- 🌍 **interface in english, italiano and español** — recipes stay in whichever language you wrote them; nobody should have to translate their grandmother's handwriting three times. pick the language on your account and cibetti opens in it on every device you sign in on

## tech stack

- [vite](https://vitejs.dev/) + [react](https://react.dev/) + [typescript](https://www.typescriptlang.org/) — static frontend
- [tailwind css](https://tailwindcss.com/) + [shadcn/ui](https://ui.shadcn.com/) — styling and components, shared with its sibling apps through [pomuku](https://github.com/leandroestrella/pomuku)
- [react-i18next](https://react.i18next.com/) — internationalization (english / italiano / español)
- [cloudflare workers](https://developers.cloudflare.com/workers/) + [d1](https://developers.cloudflare.com/d1/) — backend api and database, built on [pomuku](https://github.com/leandroestrella/pomuku)
- [google apps script](https://developers.google.com/apps-script) + [clasp](https://github.com/google/clasp) — builds the sheet's tabs and adds its sync menu
- [google identity services](https://developers.google.com/identity) — sign-in
- [google sheets](https://www.google.com/sheets/about/) — an editable copy of everything, in sync both ways
- [ftp-deploy-action](https://github.com/SamKirkland/FTP-Deploy-Action) — deploys to cpanel over ftps on push to `master`

## repository layout

```
web/          the spa (vite + react)
server/       the backend api (cloudflare worker)
apps-script/  the sheet's own script (synced with clasp)
docs/         maintainer guides (sheet setup, units, recipe ids, translations, deployment, backups, recipe import)
cpanel/       the recipe photo receiver that runs on the site's own hosting
assets/       brand art
```

## run your own instance

on accounts of your own, all of them free, pomuku's [deploy your own](https://github.com/leandroestrella/pomuku/blob/master/docs/deploy-your-own.md) guide takes cibetti from a fork to a working app: what to do at each step, how to check it worked, and what usually goes wrong.

the steps below are the short version; [docs/deployment.md](docs/deployment.md) walks through each one with a way to check it worked.

cibetti is a template for anyone who cooks from their own recipes and would rather not keep the shopping list in their head:

1. create a google sheet — cibetti uses `Ingredients` (the trilingual catalog), `Recipes`, `RecipeIngredients`, `RecipeSteps`, `Pantry`, `Grocery`, `MealPlan`, `Products` and `Lists` (categories, aisles, courses, tags). the exact column layout is in [docs/sheet-setup.md](docs/sheet-setup.md), and `setupSheets` builds every tab for you from the apps script editor (step 2). keep the sheet **private** — the app reads it through the backend, so it never needs to be link-shared
2. create a bound apps script on your sheet (Extensions → Apps Script), copy its script id into `apps-script/.clasp.json` (see `.clasp.example.json`), then `cd apps-script`, `npm install`, `npm run login`, `npm run push`, and run `setupSheets` once from the editor's Run menu — this needs the apps script api switched on once at [script.google.com/home/usersettings](https://script.google.com/home/usersettings)
3. create a google oauth client id (web application) for the sign-in button; add your site's origin to its authorized javascript origins
4. fill in the `Users` tab (`Email`, `Name`, one row per person who's allowed to write), then deploy the worker and connect the sheet to it: [server/README.md](server/README.md) has the steps
5. copy `web/.env.example` to `web/.env.local` and fill in `VITE_API_URL` (your worker's address) and `VITE_GOOGLE_CLIENT_ID` — both are public, so they can also live in github repo secrets for the deploy action
6. `npm install && npm run build` in `web/`, and host the `dist/` folder anywhere static files live (`web/public/.htaccess` ships with it, giving apache/cpanel spa routing + security headers)

both config values are safe to publish — the oauth client id is public by design, and everything private is gated server-side by google id-token verification against the `Users` allowlist. nothing secret ever lands in the repo.

## maintainer guides

- [sheet setup](docs/sheet-setup.md) — every tab, every column, and which ones the backend fills in for you
- [units](docs/units.md) — the unit table, what converts into what, and why cibetti sometimes answers "can't tell"
- [recipe ids](docs/recipe-ids.md) — how a recipe gets its number, and what to do when you edit one by hand
- [translations](docs/translations.md) — adding a language, or changing the wording of an existing one
- [deployment](docs/deployment.md) — the dev/production split, repo secrets, and how to ship frontend and backend changes
- [backups](docs/backups.md) — the daily copy of the sheet kept on the host, how to try a run, and how to restore one
- [recipe import](docs/recipe-import.md) — the gemini key, the copy-the-prompt route, what the prompt asks for, and what happens when a site won't be read

## development

```bash
cd web && npm install && npm run dev
```

with no `VITE_API_URL` set, the spa runs in **mock mode** — an in-memory copy of the fixtures in `web/src/api/mock.ts`, so the whole ui works with no google account and no backend, and writes persist for the session. put a worker's address in `web/.env.local` to work against a real backend instead.

the quantity engine — parsing, unit conversion, the comparison against the pantry, aggregating a week's plan into one list — is pure and unit-tested:

```bash
cd web && npm test
```

so is the backend, whole, on a local database and a spreadsheet kept in memory, with no google or cloudflare account needed (the web app's tests use it too, so run `npm install` there first):

```bash
cd server && npm test
```

work happens on the `develop` branch; merging to `master` triggers the build and ftp deploy to cpanel via github actions. development and production use separate spreadsheets — see [docs/deployment.md](docs/deployment.md).

## license

[mit](LICENSE)
