# recipe ids

every recipe has an id like `PRI-RIS-043`, a nod to the numbered recipes in artusi's *la scienza in cucina*. it's in the recipe's link, so it's what people share.

## the format

`COURSE-TTL-NNN`

- **`COURSE`**: the three-letter `Course code` of the recipe's course, from the `Lists` tab (`PRI` for primi, `DOL` for dolci…). a recipe with no course, or whose course has no valid code, gets `MIS`.
- **`TTL`**: three letters from the title, as below.
- **`NNN`**: a serial counted **per course code**: one more than the highest serial any recipe under that code already has, whatever its title letters. a deleted recipe still counts, through its History entry, so its number is never given to another recipe and an old shared link can't open the wrong dish. three digits, zero-padded; after `999` it simply grows to four.

so the first primo is `PRI-…-001`, the next one `PRI-…-002`, and the first dolce `DOL-…-001`.

## the title letters

the title is lowercased, accents are stripped (`ù` → `u`), anything that isn't a letter or digit becomes a space, and articles are dropped wherever they appear (english, italian, spanish and french: `the`, `a`, `an`, `il`, `lo`, `la`, `i`, `gli`, `le`, `l`, `un`, `una`, `uno`, `el`, `los`, `las`, `les`, `une`, `des`). the remaining words are joined and the first three characters uppercased; a title that's too short is padded with `X`.

| title | letters |
| --- | --- |
| risotto alla milanese | `RIS` |
| il ragù | `RAG` |
| tiramisù | `TIR` |
| la torta di mele | `TOR` |
| tè | `TEX` |

## ids never change

once minted, an id is permanent. renaming the recipe or moving it to another course keeps the old id, because links people already have must keep working. a `SEC-…` id on what is now a primo is fine.

## adding or editing a recipe by hand in the sheet

the easy way is to add recipes in the app, which mints the id for you. if you add one directly in the sheet:

1. look at the existing ids under the course code you want and take the next serial.
2. write the id following the format above in `Recipes` → `ID`.
3. use exactly that id in `Recipe ID` on its `RecipeIngredients` and `RecipeSteps` rows.
4. run `validateSheet`: it tells you about lines pointing at a recipe that doesn't exist, duplicate positions, a stale `Ingredient IDs` and ids that don't follow the format. saving the recipe once from the app fills in the derived columns.

a recipe row with an empty `ID` is ignored by the app.

avoid changing an existing id by hand. if you must, change it everywhere it's used: `RecipeIngredients`, `RecipeSteps`, `MealPlan` → `Recipe ID` and `Grocery` → `Source ID`. any link shared before the change stops working.

## the other ids

- **ingredients** are a kebab slug of the english name: `olive-oil`, `red-onion`. articles are kept, so the slug still reads as the name. if the slug is taken, `-2`, `-3`… is added.
- **grocery rows** are `G-YYYYMMDD-NNNN`: the day the row was added and a serial counted per day. ids of rows that were cleared from the list are remembered through the `History` tab, so the same id is never handed out twice.

the backend (`apps-script/ids.js`) and the web app's mock mode (`web/src/api/ids.ts`) mint ids the same way, and both test suites run the same cases from `apps-script/ids.vectors.json`. change one, change the other, and add a case.
