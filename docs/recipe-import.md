# importing a recipe

typing a recipe in field by field is slow. **import a recipe** (🪄 next to 📖 on the recipe list) starts one from something you already have: a link to a recipe page, or the recipe pasted from a message, a note or a pdf. an ai model reads it, and the result opens in the editor **unsaved**, so nothing reaches the sheet until you've checked it and pressed 💾.

a saved link can be imported the same way: on its page, **import it from its link** reads the page and opens the link as a recipe to write out. it keeps its own id, title and photo, and takes everything else from the import. **write it out in cibetti** still opens it empty, with no model involved.

there are two ways to have the recipe read. they build the same prompt, and their answers go through the same parser.

## 1. read it with ai (gemini, free tier)

the backend sends the prompt to google's gemini and hands the answer back to the app. it needs a google ai studio key, which comes with **no credit card and no billing account**: sign in at [aistudio.google.com](https://aistudio.google.com), create a key, and add it to the apps script project under Project Settings → Script Properties:

| property | |
|---|---|
| `GEMINI_API_KEY` | the ai studio key. without it this button answers "no ai model is set up", and the other route still works |
| `GEMINI_MODEL` | optional. defaults to `gemini-3.5-flash-lite` |

the key stays in the script: the browser never sees it, and it travels to google in a header, not in the address.

free-tier model ids change more often than the code does. 2.0 flash was shut down in june 2026, and 2.5 flash lite answers 404 to free-tier keys even though it's still listed as stable. if an import fails with `Gemini model "…" not found`, set `GEMINI_MODEL` to a current flash model; your account's own free-tier list is at [aistudio.google.com/rate-limit](https://aistudio.google.com/rate-limit). no deploy is needed, since the property is read on every call. the free tier allows around 10–15 requests a minute, far more than a kitchen needs; past that the app says the model is busy.

**privacy.** google may use free-tier inputs and outputs to improve its models. what goes out is the recipe you're importing, plus the names of the ingredients in your catalog and your lists of courses, cuisines and tags. none of that is personal, but if you'd rather not send it, use the second route.

## 2. copy the prompt (any assistant, no key)

the app shows the whole prompt, recipe included, to copy into whichever ai assistant you already use (claude.ai, chatgpt…). paste its entire answer back and press ✅. no key, no model call from cibetti, and nothing sent anywhere you didn't choose.

for a link, the app still asks the backend to fetch the page, since a browser can't read other sites; the model is never called.

## what the prompt asks for

the prompt is built in the app ([`web/src/lib/recipeImport.ts`](../web/src/lib/recipeImport.ts)). it asks for a json object with the title, language, servings, prep/cook/rest minutes, course, cuisine, tags, a one-line summary, the photo's address, the ingredient lines and the steps. it tells the model:

- to leave out anything the source doesn't state rather than guess, and never invent quantities, times or steps;
- to keep the recipe in its own language;
- to write each ingredient the way you'd type it in the editor (`2 onions, finely chopped`), and to use your catalog's name when the ingredient is one you have. the prompt lists the catalog in all three languages for that;
- to write an ingredient with no amount as "to taste", with no comma before the marker (`sale q.b.`). if a comma slips in anyway (`pepe, q.b.`), the parser still reads it as "to taste", as it does for a typed line. a line that still comes back with no amount at all (`burro`) is turned into "to taste" in the recipe's language, rather than read as one piece;
- to set the course, cuisine and tags only when the source states them, and only from your lists. a salad isn't filed as a first course because it looks like one;
- to put a part's name ("for the sauce:") before its lines.

## reading the answer

the parser is forgiving: bare json, json in a code fence, or json with chatter around it ("sure! here you go:") all work. then:

- course, cuisine and tags are kept only when they're on your lists (in any of the three languages); anything else is dropped rather than added to the lists behind your back;
- ingredient lines and steps go through the same splitting as **paste a whole list** and **paste a whole method**: a heading becomes a group, numbering is dropped, and a step's minutes come from a duration in its text;
- a line naming an ingredient the catalog doesn't know stays as it is, with **this is…** under it to link it, as with a typed line.

an answer with no json in it, or json with no title, ingredients or steps, is refused with a message, and nothing opens.

## reading a link

the backend fetches the page (`readRecipePage`, and inside `importRecipe`). when the page carries schema.org `Recipe` data, which most recipe sites include for search engines, that's what goes to the model: it's already structured and small. otherwise the page's text goes, with scripts, styles and markup stripped.

the photo the recipe data names is read by the backend itself and sent back alongside the answer, so the recipe gets it even when the model leaves it out; without one there, the page's share photo (`og:image`) stands in. a pasted text has no photo; add one in the editor.

some sites write their recipe data with a raw line break inside a text value, which isn't valid json. the backend retries such a block with those characters turned into spaces, so the recipe data is still used rather than the whole page's text (cucchiaio.it does this).

- **size:** at most 20,000 characters of source go to the model. recipe data is a few kb; a page's text is cut there.
- **time:** apps script gives a fetch about a minute and has no shorter timeout to set. the app waits up to two minutes for the whole import.
- **refusals:** a site that answers with an error, isn't a web page, can't be reached, or only shows its content through javascript is reported as "that page couldn't be read", with the site's own answer underneath (`the site answered HTTP 403`), a link to open the page, and a button to paste its text instead. a 403 usually means the site refuses requests from google's servers, whatever they look like; fatto in casa da benedetta does, for one. those sites need the text pasted. pasted text always wins over a link, so the link can stay filled in as the recipe's source.

## demo mode

with no backend, both routes use a sample: **read it with ai** answers with a made-up lentil soup, and **copy the prompt** builds the real prompt and offers **fill in a sample answer**. nothing is sent anywhere.
