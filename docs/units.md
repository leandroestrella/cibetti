# units

every amount in cibetti is a number and a unit code: `300 g`, `2 pcs`, `qb`. the codes are the ones below and nothing else. the sheet's unit dropdowns come from the `Units` tab, which `setupSheets` rewrites from the same table, so editing that tab by hand changes nothing.

## the table

<!-- unit table: generated from web/src/lib/units.ts and parse.ts -->

| code | family | one is | typed as |
| --- | --- | --- | --- |
| `mg` | mass | 0.001 g | `mg`, `milligram (en)`, `milligrams (en)`, `milligrammo (it)`, `milligrammi (it)`, `miligramo (es)`, `miligramos (es)` |
| `g` | mass | 1 g | `g`, `gr`, `grs`, `gram (en)`, `grams (en)`, `gramme (en)`, `grammes (en)`, `grammo (it)`, `grammi (it)`, `gramo (es)`, `gramos (es)` |
| `kg` | mass | 1000 g | `kg`, `kgs`, `kilogram (en)`, `kilograms (en)`, `kilo (en)`, `kilos (en)`, `chilo (it)`, `chili (it)`, `chilogrammo (it)`, `chilogrammi (it)`, `kilogramo (es)`, `kilogramos (es)` |
| `oz` | mass | 28.35 g | `oz`, `ounce (en)`, `ounces (en)` |
| `lb` | mass | 453.592 g | `lb`, `lbs`, `pound (en)`, `pounds (en)` |
| `ml` | volume | 1 ml | `ml`, `millilitre (en)`, `millilitres (en)`, `milliliter (en)`, `milliliters (en)`, `millilitro (it)`, `millilitri (it)`, `mililitro (es)`, `mililitros (es)` |
| `cl` | volume | 10 ml | `cl` |
| `dl` | volume | 100 ml | `dl` |
| `l` | volume | 1000 ml | `l`, `lt`, `lts`, `litre (en)`, `litres (en)`, `liter (en)`, `liters (en)`, `litro (it)`, `litri (it)`, `litro (es)`, `litros (es)` |
| `tsp` | volume | 5 ml | `teaspoon (en)`, `teaspoons (en)`, `tsp (en)`, `tsps (en)`, `cucchiaino (it)`, `cucchiaini (it)`, `cdt (it)`, `cucharadita (es)`, `cucharaditas (es)`, `cdta (es)` |
| `tbsp` | volume | 15 ml | `tablespoon (en)`, `tablespoons (en)`, `tbsp (en)`, `tbsps (en)`, `tbs (en)`, `cucchiaio (it)`, `cucchiai (it)`, `cda (it)`, `cucch (it)`, `cucharada (es)`, `cucharadas (es)`, `cda (es)` |
| `cup` | volume | 240 ml | `cup (en)`, `cups (en)`, `tazza (it)`, `tazze (it)`, `taza (es)`, `tazas (es)` |
| `floz` | volume | 29.574 ml | `fl oz`, `floz`, `fl.oz`, `fluid ounce (en)`, `fluid ounces (en)` |
| `pcs` | count | 1 pcs | `pcs`, `pz`, `ud`, `uds`, `piece (en)`, `pieces (en)`, `pc (en)`, `unit (en)`, `units (en)`, `clove (en)`, `cloves (en)`, `slice (en)`, `slices (en)`, `sprig (en)`, `sprigs (en)`, `stalk (en)`, `stalks (en)`, `pezzo (it)`, `pezzi (it)`, `spicchio (it)`, `spicchi (it)`, `fetta (it)`, `fette (it)`, `rametto (it)`, `rametti (it)`, `foglia (it)`, `foglie (it)`, `pieza (es)`, `piezas (es)`, `unidad (es)`, `unidades (es)`, `diente (es)`, `dientes (es)`, `rodaja (es)`, `rodajas (es)`, `rama (es)`, `ramas (es)`, `hoja (es)`, `hojas (es)` |
| `pinch` | vague | — | `pinch (en)`, `pinches (en)`, `dash (en)`, `pizzico (it)`, `pizzichi (it)`, `pizca (es)`, `pizcas (es)` |
| `qb` | vague | — | `qb`, `q b`, `to taste (en)`, `as needed (en)`, `q.b. (it)`, `quanto basta (it)`, `a piacere (it)`, `al gusto (es)`, `a gusto (es)`, `c/n (es)`, `cantidad necesaria (es)`, `chorrito (es)`, `un chorrito (es)` |

<!-- end of unit table -->

"typed as" is what the quantity parser recognises when you type a line like `2 cucchiai di olio`. the symbols (`g`, `ml`, `fl oz`…) and the codes themselves work in any language. when the language of the line is known (a recipe's `Language`), only that language's words count; otherwise all three are tried, and a word that would mean different units in two of them is refused rather than guessed.

this table is generated. if you add or change a unit in `web/src/lib/units.ts` or an alias in `web/src/lib/parse.ts`, run `UPDATE_DOCS=1 npm test` in `web/` to rewrite it; plain `npm test` fails while the doc is out of date. the backend keeps its own copy in `apps-script/seed.js` (`UNIT_TABLE`), and a test there fails if the two disagree.

## families

- **mass** (`g`) and **volume** (`ml`) convert freely inside the family: `1 kg` and `1000 g` are the same thing, and so are `1 tbsp` and `15 ml`.
- **count** (`pcs`) is pieces: two carrots, three cloves of garlic, one egg.
- **vague** (`pinch`, `qb`) never converts, never scales and never adds up.

crossing families needs something the units can't know: what the *ingredient* weighs. that's what the `Grams per piece` and `Grams per ml` columns on the `Ingredients` tab are for. with `Grams per piece` = 80 on carrots, `2 pcs` can be compared with `300 g`; without it, it can't.

## a few decisions worth knowing

- **`oz` is mass, `floz` is volume.** they are separate codes with separate aliases, and nothing ever guesses between them. mixing them up is the classic silent recipe-app bug.
- **`cup` is 240 ml**, the metric cup, not the 236.6 ml US customary one. nobody measuring a cup of flour means the extra decimals.
- **`pinch` and `qb` are different.** a pinch is a real, tiny amount you can run out of. `qb` (*quanto basta*, to taste, *al gusto*) is an instruction, not an amount, so it always has no number.
- **scaling** a recipe from 4 to 6 portions multiplies every amount except the vague ones.

## why "can't tell"

when a comparison needs a conversion the sheet doesn't have — a recipe asks for `200 g` of mushrooms and the pantry holds `1 pcs`, with no `Grams per piece` — cibetti answers **can't tell** instead of estimating. there is no "a medium mushroom is probably 20 g" table anywhere in the code, on purpose: a confident wrong answer about whether you can cook dinner is worse than an honest shrug, and the fix is one number on the ingredient.

to find the gaps, filter the ingredients page by **needs data**, or run `validateSheet` (see [sheet setup](sheet-setup.md)): both list the ingredients a recipe or the pantry uses that have neither conversion. staples (salt, oil, water) are left out, since they're assumed to be in the house.
