/**
 * Cibetti — seed data (plain data, no SpreadsheetApp).
 *
 * What `setupSheets` writes into an empty sheet: the unit table for the Units
 * tab, the Lists taxonomy, and a starter ingredient catalog in English, Italian
 * and Spanish. seed.test.js checks the shape of all of it (unique slugs, valid
 * unit codes, every name present, no name shared by two ingredients).
 *
 * `Grams per piece` and `Grams per ml` are filled in ONLY where the value is
 * well established. A blank is deliberate: it makes cibetti answer "can't
 * tell" when a recipe asks for grams and the pantry holds pieces, instead of
 * guessing. Fill a blank from real weighings, never from a hunch.
 *
 * Loaded by Apps Script (every declaration becomes a global) and by Node (via
 * the guarded `module.exports` at the bottom).
 */

/**
 * The unit table, mirroring `UNITS` in web/src/lib/units.ts (seed.test.js
 * compares the two). Written to the Units tab as a dropdown source and a human
 * lookup; the backend never reads it back, so editing that tab changes nothing.
 * `base` is how many g / ml / pcs one unit is; null for vague units.
 */
var UNIT_TABLE = [
  { code: 'mg', family: 'mass', base: 0.001, note: 'milligram' },
  { code: 'g', family: 'mass', base: 1, note: 'gram' },
  { code: 'kg', family: 'mass', base: 1000, note: 'kilogram' },
  { code: 'oz', family: 'mass', base: 28.349523125, note: 'ounce (mass, not fluid ounce)' },
  { code: 'lb', family: 'mass', base: 453.59237, note: 'pound' },
  { code: 'ml', family: 'volume', base: 1, note: 'millilitre' },
  { code: 'cl', family: 'volume', base: 10, note: 'centilitre' },
  { code: 'dl', family: 'volume', base: 100, note: 'decilitre' },
  { code: 'l', family: 'volume', base: 1000, note: 'litre' },
  { code: 'tsp', family: 'volume', base: 5, note: 'teaspoon' },
  { code: 'tbsp', family: 'volume', base: 15, note: 'tablespoon' },
  { code: 'cup', family: 'volume', base: 240, note: 'cup (240 ml)' },
  { code: 'floz', family: 'volume', base: 29.5735295625, note: 'fluid ounce (volume)' },
  { code: 'pcs', family: 'count', base: 1, note: 'pieces; converts to grams only with Grams per piece' },
  { code: 'pinch', family: 'vague', base: null, note: 'a pinch: a real, tiny amount, never converted' },
  { code: 'qb', family: 'vague', base: null, note: 'quanto basta / to taste: an instruction, not an amount' },
]

/**
 * The Lists taxonomy. Categories carry the aisle they are shelved in, and each
 * aisle's position in the shop; courses carry the 3-letter code recipe ids are
 * minted from. `en` is the canonical name the other tabs store.
 */
var SEED_LISTS = {
  categories: [
    { en: 'vegetables', it: 'verdura', es: 'verdura', aisle: 'produce', aisleOrder: 1 },
    { en: 'fruit', it: 'frutta', es: 'fruta', aisle: 'produce', aisleOrder: 1 },
    { en: 'herbs', it: 'erbe aromatiche', es: 'hierbas', aisle: 'produce', aisleOrder: 1 },
    { en: 'bakery', it: 'panetteria', es: 'panadería', aisle: 'bakery', aisleOrder: 2 },
    { en: 'meat', it: 'carne', es: 'carne', aisle: 'butcher', aisleOrder: 3 },
    { en: 'fish', it: 'pesce', es: 'pescado', aisle: 'fishmonger', aisleOrder: 4 },
    { en: 'dairy', it: 'latticini e uova', es: 'lácteos y huevos', aisle: 'dairy', aisleOrder: 5 },
    { en: 'dry goods', it: 'dispensa', es: 'almacén', aisle: 'pantry', aisleOrder: 6 },
    { en: 'tinned', it: 'conserve', es: 'conservas', aisle: 'pantry', aisleOrder: 6 },
    { en: 'oils', it: 'oli e aceti', es: 'aceites y vinagres', aisle: 'pantry', aisleOrder: 6 },
    { en: 'seasoning', it: 'spezie e condimenti', es: 'especias y condimentos', aisle: 'pantry', aisleOrder: 6 },
    { en: 'frozen', it: 'surgelati', es: 'congelados', aisle: 'frozen', aisleOrder: 7 },
    { en: 'drinks', it: 'bevande', es: 'bebidas', aisle: 'drinks', aisleOrder: 8 },
  ],
  courses: [
    { en: 'antipasti', it: 'antipasti', es: 'entrantes', code: 'ANT' },
    { en: 'primi', it: 'primi', es: 'primeros', code: 'PRI' },
    { en: 'secondi', it: 'secondi', es: 'segundos', code: 'SEC' },
    { en: 'contorni', it: 'contorni', es: 'guarniciones', code: 'CON' },
    { en: 'dolci', it: 'dolci', es: 'postres', code: 'DOL' },
    { en: 'basics', it: 'basi', es: 'bases', code: 'BAS' },
  ],
  cuisines: ['italian', 'argentine', 'spanish', 'french'],
  tags: [
    { en: 'quick', it: 'veloce', es: 'rápido' },
    { en: 'comfort', it: 'conforto', es: 'reconfortante' },
    { en: 'vegetarian', it: 'vegetariano', es: 'vegetariano' },
    { en: 'vegan', it: 'vegano', es: 'vegano' },
    { en: 'sunday', it: 'domenica', es: 'domingo' },
    { en: 'leftovers', it: 'avanzi', es: 'sobras' },
    { en: 'freezes well', it: 'si congela bene', es: 'se congela bien' },
  ],
  slots: [
    { en: 'breakfast', it: 'colazione', es: 'desayuno' },
    { en: 'lunch', it: 'pranzo', es: 'almuerzo' },
    { en: 'snack', it: 'merenda', es: 'merienda' },
    { en: 'dinner', it: 'cena', es: 'cena' },
  ],
  locations: [
    { en: 'fridge', it: 'frigo', es: 'heladera' },
    { en: 'freezer', it: 'congelatore', es: 'congelador' },
    { en: 'pantry', it: 'dispensa', es: 'despensa' },
  ],
}

/**
 * One row per ingredient:
 * [id, en, it, es, category, defaultUnit, gramsPerPiece, gramsPerMl, staple, aliases]
 * `null` for an unknown conversion — see the note at the top of this file.
 */
var SEED_INGREDIENT_ROWS = [
  // vegetables
  ['onion', 'onion', 'cipolla', 'cebolla', 'vegetables', 'pcs', 110, null, false, ['onions', 'cipolle', 'cebollas']],
  ['red-onion', 'red onion', 'cipolla rossa', 'cebolla morada', 'vegetables', 'pcs', null, null, false, ['cipolla di tropea', 'cebolla roja']],
  ['shallot', 'shallot', 'scalogno', 'chalota', 'vegetables', 'g', null, null, false, ['shallots', 'scalogni', 'echalote']],
  ['spring-onion', 'spring onion', 'cipollotto', 'cebolla de verdeo', 'vegetables', 'g', null, null, false, ['scallion', 'cipollotti', 'cebolleta', 'verdeo']],
  ['leek', 'leek', 'porro', 'puerro', 'vegetables', 'g', null, null, false, ['leeks', 'porri', 'puerros']],
  ['garlic', 'garlic', 'aglio', 'ajo', 'vegetables', 'pcs', 5, null, false, ['garlic clove', 'spicchio d’aglio', 'diente de ajo']],
  ['carrot', 'carrot', 'carota', 'zanahoria', 'vegetables', 'pcs', 80, null, false, ['carrots', 'carote', 'zanahorias']],
  ['celery', 'celery', 'sedano', 'apio', 'vegetables', 'pcs', 60, null, false, ['celery stalk', 'coste di sedano']],
  ['potato', 'potato', 'patata', 'papa', 'vegetables', 'pcs', 170, null, false, ['potatoes', 'patate', 'patatas', 'papas']],
  ['sweet-potato', 'sweet potato', 'patata dolce', 'batata', 'vegetables', 'g', null, null, false, ['patata americana', 'boniato', 'camote']],
  ['tomato', 'tomato', 'pomodoro', 'tomate', 'vegetables', 'pcs', 120, null, false, ['tomatoes', 'pomodori', 'tomates']],
  ['cherry-tomato', 'cherry tomatoes', 'pomodorini', 'tomates cherry', 'vegetables', 'g', null, null, false, ['datterini', 'pomodori ciliegino']],
  ['bell-pepper', 'bell pepper', 'peperone', 'morrón', 'vegetables', 'g', null, null, false, ['peperoni', 'pimiento', 'pimiento morrón']],
  ['chili-pepper', 'chili pepper', 'peperoncino fresco', 'ají picante', 'vegetables', 'g', null, null, false, ['chilli', 'guindilla', 'chile']],
  ['zucchini', 'zucchini', 'zucchina', 'zapallito', 'vegetables', 'g', null, null, false, ['courgette', 'zucchine', 'calabacín']],
  ['eggplant', 'eggplant', 'melanzana', 'berenjena', 'vegetables', 'g', null, null, false, ['aubergine', 'melanzane', 'berenjenas']],
  ['pumpkin', 'pumpkin', 'zucca', 'calabaza', 'vegetables', 'g', null, null, false, ['butternut squash', 'zapallo', 'anco']],
  ['cucumber', 'cucumber', 'cetriolo', 'pepino', 'vegetables', 'g', null, null, false, ['cetrioli', 'pepinos']],
  ['lettuce', 'lettuce', 'lattuga', 'lechuga', 'vegetables', 'g', null, null, false, ['insalata verde']],
  ['rocket', 'rocket', 'rucola', 'rúcula', 'vegetables', 'g', null, null, false, ['arugula', 'rughetta', 'rúgula']],
  ['spinach', 'spinach', 'spinaci', 'espinaca', 'vegetables', 'g', null, null, false, ['espinacas']],
  ['cavolo-nero', 'black kale', 'cavolo nero', 'col negra', 'vegetables', 'g', null, null, false, ['lacinato kale', 'kale toscano']],
  ['cabbage', 'cabbage', 'cavolo cappuccio', 'repollo', 'vegetables', 'g', null, null, false, ['verza', 'col']],
  ['broccoli', 'broccoli', 'broccoli', 'brócoli', 'vegetables', 'g', null, null, false, ['brocoli', 'cime di rapa']],
  ['cauliflower', 'cauliflower', 'cavolfiore', 'coliflor', 'vegetables', 'g', null, null, false, []],
  ['fennel', 'fennel', 'finocchio', 'hinojo', 'vegetables', 'g', null, null, false, ['finocchi']],
  ['artichoke', 'artichoke', 'carciofo', 'alcaucil', 'vegetables', 'pcs', null, null, false, ['artichokes', 'carciofi', 'alcachofa']],
  ['asparagus', 'asparagus', 'asparagi', 'espárragos', 'vegetables', 'g', null, null, false, ['asparago']],
  ['green-beans', 'green beans', 'fagiolini', 'chauchas', 'vegetables', 'g', null, null, false, ['judías verdes', 'ejotes']],
  ['peas', 'peas', 'piselli', 'arvejas', 'vegetables', 'g', null, null, false, ['guisantes', 'chícharos']],
  ['mushroom', 'mushrooms', 'funghi', 'hongos', 'vegetables', 'g', null, null, false, ['champignon', 'champiñones', 'setas']],
  ['porcini', 'porcini', 'funghi porcini', 'boletus', 'vegetables', 'g', null, null, false, ['porcini secchi', 'hongos de pino']],
  ['corn', 'sweetcorn', 'mais', 'choclo', 'vegetables', 'g', null, null, false, ['corn', 'maíz', 'elote']],
  ['beetroot', 'beetroot', 'barbabietola', 'remolacha', 'vegetables', 'g', null, null, false, ['beet', 'rapa roja']],
  ['radish', 'radish', 'ravanello', 'rabanito', 'vegetables', 'g', null, null, false, ['radishes', 'ravanelli', 'rábano']],

  // herbs
  ['parsley', 'parsley', 'prezzemolo', 'perejil', 'herbs', 'g', null, null, false, []],
  ['basil', 'basil', 'basilico', 'albahaca', 'herbs', 'g', null, null, false, []],
  ['rosemary', 'rosemary', 'rosmarino', 'romero', 'herbs', 'g', null, null, false, []],
  ['sage', 'sage', 'salvia', 'salvia', 'herbs', 'g', null, null, false, []],
  ['thyme', 'thyme', 'timo', 'tomillo', 'herbs', 'g', null, null, false, []],
  ['oregano', 'oregano', 'origano', 'orégano', 'herbs', 'g', null, null, false, []],
  ['mint', 'mint', 'menta', 'menta', 'herbs', 'g', null, null, false, ['hierbabuena']],
  ['bay-leaf', 'bay leaf', 'alloro', 'laurel', 'herbs', 'pcs', null, null, false, ['bay leaves', 'foglie di alloro', 'hojas de laurel']],
  ['cilantro', 'cilantro', 'coriandolo fresco', 'cilantro fresco', 'herbs', 'g', null, null, false, ['coriander leaves', 'culantro']],
  ['dill', 'dill', 'aneto', 'eneldo', 'herbs', 'g', null, null, false, []],
  ['chives', 'chives', 'erba cipollina', 'ciboulette', 'herbs', 'g', null, null, false, ['cebollino']],

  // fruit
  ['lemon', 'lemon', 'limone', 'limón', 'fruit', 'pcs', 100, null, false, ['lemons', 'limoni', 'limones']],
  ['lime', 'lime', 'lime', 'lima', 'fruit', 'pcs', null, null, false, ['limes', 'limas']],
  ['orange', 'orange', 'arancia', 'naranja', 'fruit', 'pcs', null, null, false, ['oranges', 'arance', 'naranjas']],
  ['apple', 'apple', 'mela', 'manzana', 'fruit', 'pcs', null, null, false, ['apples', 'mele', 'manzanas']],
  ['pear', 'pear', 'pera', 'pera', 'fruit', 'pcs', null, null, false, ['pears', 'pere', 'peras']],
  ['banana', 'banana', 'banana', 'banana', 'fruit', 'pcs', null, null, false, ['bananas', 'plátano']],
  ['strawberries', 'strawberries', 'fragole', 'frutillas', 'fruit', 'g', null, null, false, ['fresas']],
  ['blueberries', 'blueberries', 'mirtilli', 'arándanos', 'fruit', 'g', null, null, false, []],
  ['raspberries', 'raspberries', 'lamponi', 'frambuesas', 'fruit', 'g', null, null, false, []],
  ['grapes', 'grapes', 'uva', 'uvas', 'fruit', 'g', null, null, false, []],
  ['peach', 'peach', 'pesca', 'durazno', 'fruit', 'pcs', null, null, false, ['peaches', 'pesche', 'melocotón']],
  ['apricot', 'apricot', 'albicocca', 'damasco', 'fruit', 'pcs', null, null, false, ['apricots', 'albicocche', 'albaricoque']],
  ['avocado', 'avocado', 'avocado', 'palta', 'fruit', 'pcs', null, null, false, ['aguacate']],
  ['raisins', 'raisins', 'uvetta', 'pasas de uva', 'fruit', 'g', null, null, false, ['uva passa', 'pasas']],

  // dairy & eggs
  ['egg', 'egg', 'uovo', 'huevo', 'dairy', 'pcs', 58, null, false, ['eggs', 'uova', 'huevos']],
  ['milk', 'milk', 'latte', 'leche', 'dairy', 'ml', null, 1.03, false, ['latte intero', 'leche entera']],
  ['butter', 'butter', 'burro', 'manteca', 'dairy', 'g', null, null, false, ['mantequilla']],
  ['cream', 'cream', 'panna', 'crema de leche', 'dairy', 'ml', null, null, false, ['heavy cream', 'panna fresca', 'nata']],
  ['yogurt', 'yogurt', 'yogurt', 'yogur', 'dairy', 'g', null, null, false, ['yoghurt', 'yogurt greco']],
  ['parmesan', 'parmesan', 'parmigiano', 'parmesano', 'dairy', 'g', null, null, false, ['parmigiano reggiano', 'grana', 'grana padano']],
  ['pecorino', 'pecorino', 'pecorino', 'pecorino', 'dairy', 'g', null, null, false, ['pecorino romano']],
  ['mozzarella', 'mozzarella', 'mozzarella', 'mozzarella', 'dairy', 'g', null, null, false, ['fior di latte', 'muzzarella']],
  ['mascarpone', 'mascarpone', 'mascarpone', 'mascarpone', 'dairy', 'g', null, null, false, []],
  ['ricotta', 'ricotta', 'ricotta', 'ricota', 'dairy', 'g', null, null, false, []],
  ['gorgonzola', 'gorgonzola', 'gorgonzola', 'gorgonzola', 'dairy', 'g', null, null, false, ['blue cheese', 'queso azul']],
  ['feta', 'feta', 'feta', 'queso feta', 'dairy', 'g', null, null, false, []],
  ['goat-cheese', 'goat cheese', 'formaggio di capra', 'queso de cabra', 'dairy', 'g', null, null, false, ['caprino', 'chèvre']],
  ['provolone', 'provolone', 'provolone', 'provoleta', 'dairy', 'g', null, null, false, []],

  // meat
  ['guanciale', 'guanciale', 'guanciale', 'guanciale', 'meat', 'g', null, null, false, ['cured pork cheek', 'papada de cerdo']],
  ['pancetta', 'pancetta', 'pancetta', 'panceta', 'meat', 'g', null, null, false, []],
  ['bacon', 'bacon', 'bacon', 'panceta ahumada', 'meat', 'g', null, null, false, ['pancetta affumicata', 'beicon', 'tocino']],
  ['beef-milanesa', 'thin beef steaks', 'fettine di manzo', 'milanesas de carne', 'meat', 'pcs', null, null, false, ['bistecche sottili', 'filetes finos']],
  ['ground-beef', 'ground beef', 'carne macinata', 'carne picada', 'meat', 'g', null, null, false, ['minced beef', 'macinato', 'carne molida']],
  ['chicken', 'chicken', 'pollo', 'pollo', 'meat', 'g', null, null, false, ['whole chicken', 'pollo intero', 'pollo entero']],
  ['chicken-breast', 'chicken breast', 'petto di pollo', 'pechuga de pollo', 'meat', 'g', null, null, false, ['chicken breasts', 'suprema']],
  ['pork-loin', 'pork loin', 'lonza di maiale', 'lomo de cerdo', 'meat', 'g', null, null, false, ['lombata di maiale', 'bondiola']],
  ['sausage', 'sausage', 'salsiccia', 'salchicha parrillera', 'meat', 'g', null, null, false, ['sausages', 'salsicce', 'salchichas']],
  ['chorizo', 'chorizo', 'chorizo', 'chorizo', 'meat', 'g', null, null, false, []],
  ['prosciutto', 'cured ham', 'prosciutto crudo', 'jamón crudo', 'meat', 'g', null, null, false, ['prosciutto', 'jamón serrano']],
  ['cooked-ham', 'cooked ham', 'prosciutto cotto', 'jamón cocido', 'meat', 'g', null, null, false, ['jamón york']],
  ['lamb', 'lamb', 'agnello', 'cordero', 'meat', 'g', null, null, false, []],
  ['veal', 'veal', 'vitello', 'ternera', 'meat', 'g', null, null, false, []],
  ['beef', 'beef', 'manzo', 'carne vacuna', 'meat', 'g', null, null, false, ['beef steak', 'bistecca', 'bife']],

  // fish
  ['salmon', 'salmon', 'salmone', 'salmón', 'fish', 'g', null, null, false, []],
  ['tuna', 'tuna', 'tonno fresco', 'atún fresco', 'fish', 'g', null, null, false, ['fresh tuna']],
  ['cod', 'cod', 'merluzzo', 'bacalao', 'fish', 'g', null, null, false, ['baccalà', 'merluza']],
  ['anchovies', 'anchovies', 'acciughe', 'anchoas', 'fish', 'g', null, null, false, ['alici', 'boquerones']],
  ['shrimp', 'shrimp', 'gamberi', 'langostinos', 'fish', 'g', null, null, false, ['prawns', 'gamberetti', 'gambas', 'camarones']],
  ['mussels', 'mussels', 'cozze', 'mejillones', 'fish', 'g', null, null, false, ['muscoli']],
  ['clams', 'clams', 'vongole', 'almejas', 'fish', 'g', null, null, false, []],
  ['squid', 'squid', 'calamari', 'calamar', 'fish', 'g', null, null, false, ['calamaretti', 'calamares']],

  // dry goods
  ['pasta', 'pasta', 'pasta', 'fideos', 'dry goods', 'g', null, null, false, ['spaghetti', 'rigatoni', 'penne', 'pasta seca']],
  ['rice', 'rice', 'riso', 'arroz', 'dry goods', 'g', null, null, false, ['long grain rice', 'arroz largo fino']],
  ['rice-carnaroli', 'carnaroli rice', 'riso carnaroli', 'arroz carnaroli', 'dry goods', 'g', null, null, false, ['risotto rice', 'riso arborio', 'arroz arborio']],
  ['flour', 'flour', 'farina', 'harina', 'dry goods', 'g', null, null, false, ['plain flour', 'farina 00', 'harina 0000']],
  ['semolina', 'semolina', 'semola', 'sémola', 'dry goods', 'g', null, null, false, ['semola rimacinata']],
  ['polenta', 'polenta', 'polenta', 'polenta', 'dry goods', 'g', null, null, false, ['cornmeal', 'farina di mais', 'harina de maíz']],
  ['breadcrumbs', 'breadcrumbs', 'pangrattato', 'pan rallado', 'dry goods', 'g', null, null, false, []],
  ['sugar', 'sugar', 'zucchero', 'azúcar', 'dry goods', 'g', null, null, false, ['white sugar', 'zucchero semolato']],
  ['brown-sugar', 'brown sugar', 'zucchero di canna', 'azúcar negra', 'dry goods', 'g', null, null, false, ['azúcar moreno', 'mascabo']],
  ['icing-sugar', 'icing sugar', 'zucchero a velo', 'azúcar impalpable', 'dry goods', 'g', null, null, false, ['powdered sugar', 'azúcar glas']],
  ['yeast', 'yeast', 'lievito di birra', 'levadura', 'dry goods', 'g', null, null, false, ['fresh yeast', 'levadura fresca']],
  ['baking-powder', 'baking powder', 'lievito per dolci', 'polvo de hornear', 'dry goods', 'g', null, null, false, ['polvo leudante']],
  ['lentils', 'lentils', 'lenticchie', 'lentejas', 'dry goods', 'g', null, null, false, []],
  ['chickpeas', 'chickpeas', 'ceci', 'garbanzos', 'dry goods', 'g', null, null, false, []],
  ['oats', 'rolled oats', 'fiocchi d’avena', 'avena arrollada', 'dry goods', 'g', null, null, false, ['oats', 'copos de avena']],
  ['couscous', 'couscous', 'cuscus', 'cuscús', 'dry goods', 'g', null, null, false, ['cous cous']],
  ['almonds', 'almonds', 'mandorle', 'almendras', 'dry goods', 'g', null, null, false, []],
  ['walnuts', 'walnuts', 'noci', 'nueces', 'dry goods', 'g', null, null, false, ['gherigli di noce']],
  ['pine-nuts', 'pine nuts', 'pinoli', 'piñones', 'dry goods', 'g', null, null, false, []],
  ['hazelnuts', 'hazelnuts', 'nocciole', 'avellanas', 'dry goods', 'g', null, null, false, []],
  ['dark-chocolate', 'dark chocolate', 'cioccolato fondente', 'chocolate amargo', 'dry goods', 'g', null, null, false, ['chocolate negro']],
  ['cocoa', 'cocoa powder', 'cacao amaro', 'cacao amargo', 'dry goods', 'g', null, null, false, ['cacao in polvere', 'cacao en polvo']],
  ['coffee', 'coffee', 'caffè', 'café', 'dry goods', 'ml', null, 1, false, ['espresso']],
  ['tea', 'tea', 'tè', 'té', 'dry goods', 'g', null, null, false, []],
  ['honey', 'honey', 'miele', 'miel', 'dry goods', 'g', null, 1.42, false, []],

  // tinned
  ['cannellini', 'cannellini beans', 'fagioli cannellini', 'porotos blancos', 'tinned', 'g', null, null, false, ['white beans', 'alubias']],
  ['black-beans', 'black beans', 'fagioli neri', 'porotos negros', 'tinned', 'g', null, null, false, ['frijoles negros']],
  ['passata', 'passata', 'passata di pomodoro', 'puré de tomate', 'tinned', 'ml', null, 1.04, false, ['tomate triturado', 'passata rustica']],
  ['peeled-tomatoes', 'peeled tomatoes', 'pelati', 'tomates pelados', 'tinned', 'g', null, null, false, ['tinned tomatoes', 'pomodori pelati', 'tomate perita en lata']],
  ['tomato-paste', 'tomato paste', 'concentrato di pomodoro', 'extracto de tomate', 'tinned', 'g', null, null, false, ['doble concentrado', 'tomate concentrado']],
  ['stock', 'stock', 'brodo', 'caldo', 'tinned', 'ml', null, 1, false, ['broth', 'brodo vegetale', 'caldo de verduras']],
  ['tinned-tuna', 'tinned tuna', 'tonno in scatola', 'atún en lata', 'tinned', 'g', null, null, false, ['tuna in oil', "tonno sott'olio"]],
  ['capers', 'capers', 'capperi', 'alcaparras', 'tinned', 'g', null, null, false, []],
  ['olives', 'olives', 'olive', 'aceitunas', 'tinned', 'g', null, null, false, ['olive taggiasche', 'olivas']],
  ['coconut-milk', 'coconut milk', 'latte di cocco', 'leche de coco', 'tinned', 'ml', null, null, false, []],

  // bakery
  ['bread', 'bread', 'pane', 'pan', 'bakery', 'g', null, null, false, ['stale bread', 'pane raffermo', 'pan duro']],
  ['savoiardi', 'ladyfingers', 'savoiardi', 'vainillas', 'bakery', 'pcs', 10, null, false, ['bizcochos de soletilla']],
  ['puff-pastry', 'puff pastry', 'pasta sfoglia', 'masa de hojaldre', 'bakery', 'g', null, null, false, ['hojaldre']],

  // oils & vinegars
  ['olive-oil', 'olive oil', 'olio d’oliva', 'aceite de oliva', 'oils', 'ml', null, 0.91, true, ['extra virgin olive oil', 'olio', 'olio extravergine', 'aceite']],
  ['sunflower-oil', 'sunflower oil', 'olio di semi di girasole', 'aceite de girasol', 'oils', 'ml', null, 0.92, false, ['vegetable oil', 'olio di semi', 'aceite neutro']],
  ['vinegar', 'wine vinegar', 'aceto di vino', 'vinagre de vino', 'oils', 'ml', null, null, false, ['vinegar', 'aceto', 'vinagre']],
  ['balsamic-vinegar', 'balsamic vinegar', 'aceto balsamico', 'aceto balsámico', 'oils', 'ml', null, null, false, ['vinagre balsámico']],

  // seasoning
  ['salt', 'salt', 'sale', 'sal', 'seasoning', 'g', null, null, true, ['sea salt', 'sale grosso', 'sal gruesa']],
  ['pepper', 'black pepper', 'pepe nero', 'pimienta negra', 'seasoning', 'g', null, null, true, ['pepper', 'pepe', 'pimienta']],
  ['chili-flakes', 'chili flakes', 'peperoncino secco', 'ají molido', 'seasoning', 'g', null, null, false, ['red pepper flakes', 'peperoncino', 'peperoncino in fiocchi']],
  ['nutmeg', 'nutmeg', 'noce moscata', 'nuez moscada', 'seasoning', 'g', null, null, false, []],
  ['cinnamon', 'cinnamon', 'cannella', 'canela', 'seasoning', 'g', null, null, false, []],
  ['paprika', 'paprika', 'paprika', 'pimentón', 'seasoning', 'g', null, null, false, ['pimentón dulce', 'paprika dolce']],
  ['cumin', 'cumin', 'cumino', 'comino', 'seasoning', 'g', null, null, false, []],
  ['vanilla', 'vanilla', 'vaniglia', 'vainilla', 'seasoning', 'g', null, null, false, ['vanilla extract', 'esencia de vainilla']],
  ['saffron', 'saffron', 'zafferano', 'azafrán', 'seasoning', 'g', null, null, false, []],
  ['soy-sauce', 'soy sauce', 'salsa di soia', 'salsa de soja', 'seasoning', 'ml', null, null, false, ['salsa de soya']],
  ['mustard', 'mustard', 'senape', 'mostaza', 'seasoning', 'g', null, null, false, ['dijon']],
  ['stock-cube', 'stock cube', 'dado da brodo', 'caldo en cubo', 'seasoning', 'pcs', 10, null, false, ['bouillon cube', 'dado', 'cubito']],

  // drinks
  ['water', 'water', 'acqua', 'agua', 'drinks', 'ml', null, 1, true, []],
  ['white-wine', 'white wine', 'vino bianco', 'vino blanco', 'drinks', 'ml', null, 0.99, false, []],
  ['red-wine', 'red wine', 'vino rosso', 'vino tinto', 'drinks', 'ml', null, 0.99, false, []],
  ['beer', 'beer', 'birra', 'cerveza', 'drinks', 'ml', null, 1.01, false, []],
]

/**
 * The seed rows as Ingredient objects (without the derived `aisle`, which the
 * sheet mapping fills in from the Lists tab).
 * @return {Object[]}
 */
function seedIngredients() {
  return SEED_INGREDIENT_ROWS.map(function (r) {
    return {
      id: r[0],
      names: { en: r[1], it: r[2], es: r[3] },
      aliases: r[9].slice(),
      category: r[4],
      aisle: '',
      defaultUnit: r[5],
      gramsPerPiece: r[6],
      gramsPerMl: r[7],
      staple: r[8],
      notes: '',
      archived: false,
    }
  })
}

// Node-only export (skipped in Apps Script, where `module` is undefined).
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    UNIT_TABLE: UNIT_TABLE,
    SEED_LISTS: SEED_LISTS,
    SEED_INGREDIENT_ROWS: SEED_INGREDIENT_ROWS,
    seedIngredients: seedIngredients,
  }
}
