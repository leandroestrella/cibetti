# sheet setup

cibetti keeps everything in one private google sheet. you don't build the tabs by hand: open the bound apps script editor (Extensions → Apps Script), pick `setupSheets` in the Run menu and run it. it creates every tab below with its header row, freezes the headers, adds the dropdowns and checkboxes, formats the date columns as plain text, and fills `Lists` and `Ingredients` with a starter set if they're empty.

running it again is safe. it adds tabs and columns that are missing, re-applies the formatting, and never clears, reorders or overwrites a row you wrote.

then `server/scripts/move-sheet.ts` gets the sheet ready for the sync with the app's database (see [server/README.md](../server/README.md)). it adds:

- an `ID` column on `RecipeIngredients`, `RecipeSteps`, `Pantry` and `MealPlan`. leave it blank on a row you add by hand; the sync fills it in.
- a `Role` column on `Users`: blank for a member, `admin` for someone who manages the instance.
- a `Terms` tab, one row per term of a list. **from then on lists are edited there** or on the app's settings page, and `Lists` shows them through formulas, so the dropdowns keep working.

two tabs belong to the sync: `Sync problems` lists values the app couldn't take, and `Validation` is still `validateSheet`'s.

## the rules that matter

- **columns are found by header name, never by position.** reorder them, insert your own columns between them, hide them: everything keeps working, and the app leaves your extra columns alone when it writes a row. rename a header and the app stops seeing that column.
- **some columns are derived.** the backend fills them in on every write, from other cells. they're marked *derived* below. editing one by hand does nothing useful: it gets overwritten the next time the app saves that row, and until then `validateSheet` reports it as stale.
- **blank means "don't know", not zero.** that matters most for `Grams per piece` and `Grams per ml`: leave them blank when you don't know, and cibetti says "can't tell" instead of pretending. see [units](units.md).
- **dates are text**, `YYYY-MM-DD` (timestamps are ISO, `2026-09-16T10:00:00.000Z`). a date cell reads back shifted by the timezone of whoever opened the sheet, and the meal plan is keyed by its date, so `setupSheets` formats those columns as plain text. if sheets turns one into a date anyway, retype it.
- **ids are minted once.** recipes, ingredients and grocery rows get their id when they're created and keep it forever. see [recipe ids](recipe-ids.md).
- **dropdowns warn, they don't block.** a value that isn't in the list gets a red corner, so a typo is visible, but the cell still takes it.
- **keep the sheet private.** the app reads it through the backend; nobody needs a link to it.

## the tabs

### `Ingredients` — the catalog

one row per ingredient, named in every language, so a recipe written in italian matches a pantry kept in english.

| column | what goes in it |
| --- | --- |
| `ID` | kebab slug of the english name, `olive-oil`. minted by the app |
| `Name`, `Name (it)`, `Name (es)` | the name in each language. `Name` is english |
| `Aliases` | other words for it, comma-separated, any language: `spaghetti, rigatoni, penne` |
| `Category` | from `Lists` → `Categories` |
| `Aisle` | *derived* from `Category` through `Lists` |
| `Default unit` | the unit the editor suggests, from the `Units` tab |
| `Grams per piece` | what one piece weighs. blank when you don't know |
| `Grams per ml` | density, e.g. 0.91 for olive oil. blank when you don't know |
| `Staple` | checkbox: always in the house (salt, oil, water) |
| `Notes` | anything |
| `Archived` | checkbox: hidden from pickers, kept for old recipes |

a word (name or alias, ignoring case and accents) must belong to one ingredient only. when two share it, the app refuses to guess between them and lists the word on the ingredients page.

### `Recipes` — one row per recipe

| column | what goes in it |
| --- | --- |
| `ID` | `PRI-RIS-043`. minted by the app, never changed |
| `Title` | as you'd say it |
| `Course` | from `Lists` → `Courses` |
| `Cuisine` | from `Lists` → `Cuisines` |
| `Servings` | how many it's written for |
| `Prep min`, `Cook min`, `Rest min` | minutes, blank when it doesn't apply |
| `Total min` | *derived*: prep + cook + rest |
| `Difficulty` | `easy`, `medium` or `hard` |
| `Tags` | comma-separated, from `Lists` → `Tags` |
| `Language` | `en`, `it` or `es`: the language the recipe is written in. recipes are never translated |
| `Source`, `Source URL` | where it came from |
| `Image URL` | a picture, if you have one |
| `Summary`, `Notes` | anything |
| `Ingredient IDs` | *derived*: the catalog ids its lines use, so "what can I cook" works without loading every recipe |
| `Times cooked`, `Last cooked` | updated by cook mode |
| `Favorite`, `Archived` | checkboxes |
| `Bookmark` | checkbox: a recipe that lives on another site. `Source URL` is its page; it has no lines or steps, so it's never matched against the pantry, suggested or planned. the app adds this column the first time you save a link, if `setupSheets` hasn't |

recipes are public: anyone with a link to one can open it.

### `RecipeIngredients` — one row per line of a recipe

| column | what goes in it |
| --- | --- |
| `Recipe ID` | the recipe it belongs to |
| `Sort` | its position in the recipe, unique within the recipe |
| `Ingredient ID` | the catalog ingredient, or blank for a free-text line that matches nothing |
| `Item` | the line as written in the recipe: `spaghetti` |
| `Qty` | the amount, blank for `qb` and `pinch` |
| `Unit` | a unit code |
| `Prep note` | `finely chopped` |
| `Optional` | checkbox |
| `Group` | a heading lines are grouped under: `for the sauce` |

### `RecipeSteps` — one row per step

| column | what goes in it |
| --- | --- |
| `Recipe ID` | the recipe it belongs to |
| `Step` | its number, unique within the recipe |
| `Text` | the instruction |
| `Minutes` | how long it takes, if it matters |
| `Timer` | checkbox: cook mode offers a countdown for it |
| `Group` | a heading steps are grouped under |

### `Pantry` — what's in the kitchen

one row per ingredient (or per free-text item). the app adds to an existing row instead of creating a second one.

| column | what goes in it |
| --- | --- |
| `Ingredient ID` | the catalog ingredient, or blank for a free-text item |
| `Item` | the name as you wrote it |
| `Qty`, `Unit` | how much there is |
| `Location` | from `Lists` → `Locations` |
| `Opened`, `Best before`, `Last bought` | dates, text |
| `Low threshold` | below this amount (in the row's unit), it counts as running out |
| `Needs review` | checkbox the app ticks when checking something off the list had to replace an amount instead of adding to it: the pantry said `2 pcs`, `300 g` came home, and there's no weight per piece to add them up. untick it once you've checked the amount |
| `Notes` | anything |

### `Grocery` — the shopping list

| column | what goes in it |
| --- | --- |
| `ID` | `G-20260916-0001`. minted by the app |
| `Ingredient ID`, `Item`, `Qty`, `Unit` | what to buy and how much |
| `Category` | from `Lists` → `Categories` |
| `Aisle` | *derived* from `Category` |
| `Source` | `manual`, `recipe`, `plan` or `restock` |
| `Source ID` | the recipe or week it came from |
| `Added`, `Added by` | timestamp and name |
| `Checked`, `Checked at` | checkbox and timestamp |
| `Bought qty`, `Bought unit` | what actually came home, which lands in the pantry |
| `Notes` | anything |

### `MealPlan` — the week

| column | what goes in it |
| --- | --- |
| `Date` | `YYYY-MM-DD`, text |
| `Slot` | from `Lists` → `Slots` |
| `Recipe ID` | the recipe, or blank for a free-text meal |
| `Title` | the meal's name (a copy of the recipe's, or your own: `leftovers`) |
| `Servings` | how many it's for |
| `Note` | anything |
| `Status` | `planned`, `cooked` or `skipped` |
| `Added by` | name |

### `Products` — what to buy again, and what not to

a specific product the household liked or didn't: a wine by producer and vintage, a brand of olive oil, a cheese from a particular shop. each one is a kind of one catalog ingredient, which is how it shows up on that ingredient (the ingredients page's 🍷 tab) and next to its row on the shopping list: 👍 what to pick up, 👎 what not to. the backend creates this tab with the first product saved, if `setupSheets` hasn't already; re-running `setupSheets` adds its dropdown and checkbox.

| column | what goes in it |
| --- | --- |
| `ID` | `PRD-001`, minted on save, never reused |
| `Name` | as on the label: `Solemoro Salice Salentino` |
| `Brand` | producer or brand, optional |
| `Ingredient ID` | the ingredient it's a kind of (`red-wine`). required: `validateSheet` flags a product without one, or with one that isn't in `Ingredients` |
| `Verdict` | `liked` or `disliked` |
| `Shop` | where it was bought, optional |
| `Price` | roughly what it cost, as text: `€9`, `about 12` |
| `Notes` | anything |
| `Image URL` | its photo; the app's 📷 📁 🌐 put it on your own host, named after the id |
| `Link` | a page about it, optional |
| `Archived` | checkbox: hidden from the list and the hints, kept |

### `Lists` — the vocabularies

each column is its own list, read top to bottom; blank cells are skipped. `Categories`, `Courses`, `Tags`, `Slots` and `Locations` each have `(it)` and `(es)` siblings for their translations; the plain column is the english name the other tabs store. `Cuisines` isn't translated.

two pairs are read **by row**:

- a row's `Categories` belongs to the `Aisle` on the same row, and `Aisle order` is where that aisle is in the shop (the list is sorted by it). several categories can share an aisle.
- a row's `Courses` has the `Course code` on the same row: the three letters recipe ids start with.

`Cuisines`, `Tags`, `Slots` and `Locations` are plain lists.

the app's settings page edits these lists: it adds a term to any of these lists, and changes a term's translations, its aisle or its course code. it never renames the plain column, because that's the name the other tabs store — renaming a term here doesn't rename it on rows that already use it. add the new one, change the rows, then remove the old one from the same page. it refuses to remove a term any recipe, ingredient, pantry row, shopping line or planned meal still uses, and says how many; a category takes its aisle out of the shopping-mode order when it was the last one in it.

### `Users` — who may sign in

| column | what goes in it |
| --- | --- |
| `Email` | the google account, one row per person |
| `Name` | how they appear in the activity log |
| `Language` | their preferred interface language, optional. the settings page writes it, and each person can only write their own row |

anyone not on this tab can still open a shared recipe, but can't see the kitchen or change anything.

### `History` — the activity log

written by the apps script backend, which cibetti first ran on; the app now keeps its log in its database, and shows it on the activity page. each row is a change: `Timestamp`, `Actor`, `Action`, `Entity`, `Entity ID`, `Label` and `Changes` (what each changed field was before and after). it's append-only; don't edit it.

### `Units`

a reference list of unit codes that the unit dropdowns point at. `setupSheets` rewrites it from the code every time, so hand edits there are lost. see [units](units.md).

## checking the sheet: `validateSheet`

the sheet is edited by hand, so it drifts. run `validateSheet` from the Run menu whenever you've been editing directly. it writes every problem it finds to a `Validation` tab (tab, row, problem, suggested fix), rewritten on each run, and to the execution log. it **never changes anything else**: fixing is your call, because the right fix depends on what you meant.

it looks for:

- recipe lines and steps whose recipe doesn't exist, or that share a `Sort` / `Step` within one recipe
- ingredient ids that aren't in the catalog, and words that name two different ingredients
- a second pantry row for the same thing
- empty or unknown unit codes
- stale derived columns (`Aisle`, `Total min`, `Ingredient IDs`) and plan dates that aren't `YYYY-MM-DD` text
- recipe ids that aren't in the minted format (reported, never renamed)
- ingredients in use with no `Grams per piece` or `Grams per ml` (listed as *data*, not errors)

a freshly set-up sheet reports nothing. the ingredients page also shows a warning when the check finds errors.
