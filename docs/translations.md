# translations

the interface ships in english, italiano and español. there are two different jobs here: changing what the interface *says*, which is a json edit, and adding a whole *language*, which touches the quantity parser and the sheet as well.

recipes are never translated. a recipe stays in the language it was written in (its `Language` column), and that's also the language its ingredient lines are parsed in. what does work across languages is the **ingredient catalog**: every ingredient has a name per language plus aliases, so `cipolle` in an italian recipe and `onion` in an english pantry are the same thing.

## where things live

| path | what it is |
| --- | --- |
| `web/src/i18n/index.ts` | hands cibetti's strings to pomuku's i18next setup |
| [`@lndrstrll/pomuku-i18n`](https://github.com/leandroestrella/pomuku/tree/master/packages/i18n) | the setup itself: the `LANGUAGES` list (code, label, flag), how the language is picked, and the strings every app shares (loading, save, cancel, sign in, try again) |
| `web/src/i18n/locales/en.json` | the reference locale: add new keys here first |
| `web/src/i18n/locales/it.json`, `es.json` | the translations |
| `web/src/lib/parse.ts` | the quantity parser's words per language (`UNIT_ALIASES`), the connector words it skips (`1 cucchiaio di olio`), and how units are written back (`DISPLAY_UNIT`) |
| `web/src/lib/format.ts` | unit labels in running text (`UNIT_LABEL`) |

the language is picked in this order: `?lng=es` in the url (handy for sharing a link in a given language), then the choice saved in the browser, then the browser's own language. when someone signs in and their row on the `Users` tab has a `Language`, that one takes over, unless the url asked for a language. `it-IT` and `it-CH` both count as `it`; anything unknown falls back to `en`.

## changing the wording

edit the value in all three locale files. a string that isn't there (`common.save`, `auth.signIn`…) is one every pomuku app shares: give the same key in cibetti's files to reword it here only. keys are grouped by area (`nav`, `pantry`, `grocery`, `recipe`, `cook`, `owl`…) and used in components as `t('grocery.add')`, so the three files must keep the same keys; `npm test` checks that, and that every string a page asks for exists.

- **plurals** use i18next's suffixes: `count_one` and `count_other`, picked by the `count` you pass.
- **lowercase.** the interface is lowercase throughout, and the page shows it that way whatever the copy says (a `lowercase` transform on `body`, which also covers names and titles from the sheet). write the copy in lowercase anyway: some of it is shown as written (below). what's typed into a field, code, and anything marked `normal-case` (a course's code, a web address, the hint tooltips and the sheet-check notice, which quote `PRI` or `validateSheet`) keep their case.
- **second person, short.** the app talks to you, and a phone screen is narrow.
- **the owl** (`owl.*`) says one true thing at a time. keep it dry, never cute.
- **field hints** (`hint_*`) are the "?" beside a form field: one sentence on what goes in that field, and what the app does with it. they live in the same area as the label they explain, so `editor.title` is explained by `editor.hint_title`.

## adding a language

a language is more than a locale file, because people type quantities in it. say you're adding french, `fr`:

1. **the interface.** the list of languages is pomuku's, shared by its apps: add `{ code: 'fr', label: 'français', flag: '🇫🇷' }` to `LANGUAGES` in its `packages/i18n`, with a translation of the shared strings, publish it and update the package here. then copy `en.json` to `fr.json`, translate it, and add `fr` to `resources` in `web/src/i18n/index.ts`. add `editor.lang_fr` to every locale, so the recipe editor can offer it.
2. **the parser.** add `'fr'` to `LangCode` and `LANG_CODES` in `web/src/lib/parse.ts`, then give it an entry in `UNIT_ALIASES` (`cuillère à soupe`, `pincée`, `selon le goût`…) and in `DISPLAY_UNIT`, add its connector words (`de`, `du`, `d'`) to `CONNECTORS`, and add it to `UNIT_LABEL` in `format.ts`. typescript points at every table still missing the new code. a word that now means different units in two languages stops parsing when the language isn't known, so check the new aliases against the existing tables, then run `npm test`.
3. **the backend.** in `server/src/schema.ts`, add `'fr'` to `LANG_CODES` and a `Name (fr)` column to `ingredients` and `terms`; read and write it next to the others in `shapes.ts` and `worker.ts`. run `npm run migrations` and `npm test` in `server/`. check that `ARTICLES` in `server/src/ids.ts` covers the language's articles (they're skipped when a recipe id takes its letters from the title; see [recipe ids](recipe-ids.md); french's already are).
4. **the sheet.** add a `Name (fr)` column to `Ingredients` and `Terms`, then migrate and deploy the backend. fill them in as you go; a blank translation falls back to the name in another language.
5. **the docs.** the unit table in [units](units.md) is generated: run `UPDATE_DOCS=1 npm test` in `web/`. add a `README.fr.md` and link it from the language line at the top of the other readmes.

the privacy notice link in the header has its own per-language addresses (`privacyHref` in `web/src/App.tsx`), since that page lives on another site.
