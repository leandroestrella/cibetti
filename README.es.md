<img src="assets/cibetti.gif" alt="mascota de cibetti" width=15%>

🇬🇧 [English](README.md) · 🇮🇹 [Italiano](README.it.md) · 🇪🇸 Español

# cibetti

una web app para el ciclo cotidiano de la comida — guardar recetas, saber qué hay en la cocina y responder a la única pregunta que de verdad importa a las siete de la tarde: **¿qué comemos?**

**cibetti** suena a apellido, y es a propósito. debajo está el *cibo*, y está la *civetta* — el mochuelo que la tradición italiana convirtió en la que observa y sabe. así que la app lleva el nombre de una persona que podría ser un mochuelo, o de un mochuelo que podría ser una persona. en cualquier caso sabe lo que hay en tu cocina, se acuerda de lo que llevas meses posponiendo, y tiene sus opiniones.

## ¿cómo funciona?

recetas, ingredientes, despensa y lista de la compra viven en una pequeña base de datos detrás de un cloudflare worker, y en una hoja de google que la refleja: un cambio en la app llega a la hoja en segundos, y una edición en la hoja llega a la app. las recetas son públicas — comparte el enlace de una y se abre para cualquiera. tu cocina no: la despensa, la lista y el menú semanal, junto con cada escritura, se verifican contra un token de google y una lista de autorizados antes de que el backend responda.

```mermaid
%%{init: {'theme': 'dark'}}%%
flowchart LR
    V[cualquiera] -->|mira una receta| SPA[web app cibetti]
    Y[tú] -->|inicio de sesión google| SPA
    SPA -->|recetas, lectura pública| API[cloudflare worker + base de datos]
    SPA -->|despensa · lista · menú, con token| API
    API --> SHEET[(hoja de google privada)]
```

## funcionalidades

- 🍅 **cantidades, no solo nombres** — cada línea de una receta y cada fila de la despensa lleva una cantidad y una unidad: `2 zanahorias`, `300 g de pasta`, `1 cucharada de aceite`. lo escribes todo en un solo campo, en inglés, italiano o español, y cibetti descubre sola cuál es el número, cuál la unidad y cuál el ingrediente
- 🧮 **¿qué me falta?** — abres una receta y cibetti la compara con lo que hay de verdad en tu cocina, línea por línea: suficiente, no llega, falta, o *no sabría decir*. un toque y en la lista aparece exactamente lo que falta — los 200 g que te faltan, no los 500 g enteros
- 🦉 **dice cuándo no lo sabe** — comparar `2 piezas` con `300 g` exige saber cuánto pesa una de las dos. si el ingrediente no lo lleva anotado, cibetti responde *no sabría decir* en vez de adivinar. una respuesta equivocada sobre la cena es peor que un encogimiento de hombros honesto, y para arreglarlo basta un número en la ficha del ingrediente
- ⏱️ **los tiempos** — preparación, cocción y reposo de la receta entera, y los minutos de cada paso donde hagan falta, con un temporizador de verdad para los que se lo merecen ("hervir a fuego lento 20 min") y una simple estimación para los que no ("picar las cebollas, ~5 min")
- 🍽️ **cambia las raciones** — una receta escrita para 4 reescalada a 6, con las cantidades y las faltas siguiéndola. las pizcas y los *al gusto* siguen siendo pizcas y al gusto, porque no se reescalan
- 🧺 **una despensa que sigue siendo honesta** — qué tienes, dónde está, cuándo lo abriste, cuándo se está acabando. se actualiza sola mientras compras y mientras cocinas, y marca las filas en las que tuvo que decidir por su cuenta
- 🛒 **una lista que conoce la tienda** — agrupada por pasillo en el orden en que los recorres de verdad, con botones lo bastante grandes para usarlos con una mano y la cesta en la otra. marcas algo y aterriza en la despensa — con la cantidad que *realmente compraste*, porque 400 g pedidos vuelven a casa casi siempre como un paquete de 500
- 📅 **planifica la semana** — asignas recetas a los días y generas una sola lista para todo. los dos platos que quieren cebolla producen una línea con el total, no dos líneas que comprarías por separado
- 🍳 **modo cocina** — los pasos, a pantalla completa, con sus temporizadores, y al final un "saca esto de la cocina" opcional que resta lo que has usado. nunca resta lo que no sabe medir, y nunca deja que una fila de la despensa baje de cero
- 🥕 **un catálogo de ingredientes trilingüe** — cada ingrediente lleva su nombre en inglés, italiano y español más todos los sinónimos que le enseñes, así una receta escrita en italiano encaja con una despensa llevada en inglés. cibetti nunca adivina un parecido; pregunta una vez, aprende la palabra, y a partir de ahí la conoce en los tres idiomas
- 🍷 **la botella que les gustó** — guarda un producto concreto como tipo de un ingrediente (ese salice salentino es un vino tinto), con 👍 o 👎, el negocio y más o menos cuánto costó. el ingrediente muestra lo que les gustó, y la lista de compras dice cuál llevar, y cuál no volver a comprar
- 🔗 **links a recetas en otros sitios** — ¿la encontraste en un blog o en un video y no tienes ganas de escribirla? guarda el link. aparece entre las recetas con una cadena, los filtros y los favoritos también funcionan, y cuando la cocines de verdad "escribirla en cibetti" la convierte en una receta de verdad sin perder la foto ni el número
- 🪄 **importar desde un enlace o un texto pegado** — dale la dirección de una página con la receta, o pégala desde un mensaje o un pdf, y un modelo de ia la lee en el editor para que la revises antes de guardar. puede pasar por el plan gratuito de gemini de google, o copias el prompt en el asistente que ya usas y pegas la respuesta: sin claves, sin cuentas
- 📷 **una foto que se queda** — sácala con el móvil, elígela del dispositivo, o pega un enlace y pulsa "guarda una copia": la imagen acaba en tu propio hosting, con el nombre de la receta, y sigue viéndose años después de que la página donde la encontraste haya desaparecido
- 🕘 **un registro de actividad** — cada cambio anotado con quién, cuándo, y qué era exactamente antes
- ⚙️ **las listas las alargas tú** — tiempos, cocinas, etiquetas, categorías, momentos de comida y lugares de la despensa salen todos de una pestaña de la hoja. una página de ajustes los agrega, y quita los que ya nada usa, desde dentro de la app, así que archivar una receta bajo una cocina que nadie ha escrito todavía ya no significa abrir la hoja de cálculo
- 🌍 **interfaz en english, italiano y español** — las recetas se quedan en el idioma en que las escribiste; nadie debería traducir tres veces la letra de su abuela. elige el idioma en tu cuenta y cibetti se abre en ese en cada dispositivo donde inicies sesión

## stack tecnológico

- [vite](https://vitejs.dev/) + [react](https://react.dev/) + [typescript](https://www.typescriptlang.org/) — frontend estático
- [tailwind css](https://tailwindcss.com/) + [shadcn/ui](https://ui.shadcn.com/) — estilos y componentes, compartidos con sus apps hermanas a través de [pomuku](https://github.com/leandroestrella/pomuku)
- [react-i18next](https://react.i18next.com/) — internacionalización (english / italiano / español)
- [cloudflare workers](https://developers.cloudflare.com/workers/) + [d1](https://developers.cloudflare.com/d1/) — api de backend y base de datos, sobre [pomuku](https://github.com/leandroestrella/pomuku)
- [google apps script](https://developers.google.com/apps-script) + [clasp](https://github.com/google/clasp) — construye las pestañas de la hoja y añade su menú de sincronización
- [google identity services](https://developers.google.com/identity) — inicio de sesión
- [google sheets](https://www.google.com/sheets/about/) — una copia editable de todo, sincronizada en los dos sentidos
- [ftp-deploy-action](https://github.com/SamKirkland/FTP-Deploy-Action) — publica en cpanel por ftps en cada push a `master`

## estructura del repositorio

```
web/          la spa (vite + react)
server/       la api de backend (cloudflare worker)
apps-script/  el script de la hoja (sincronizado con clasp)
docs/         guías de mantenimiento (hoja, unidades, ids de recetas, traducciones, despliegue, copias de seguridad, importar recetas)
cpanel/       el receptor de fotos, para el hosting del propio sitio
assets/       material de marca
```

## crea tu propia instancia

con cuentas tuyas, todas gratuitas, la guía de pomuku [instala la tuya](https://github.com/leandroestrella/pomuku/blob/master/docs/deploy-your-own.es.md) lleva cibetti de un fork a una app que funciona: qué hacer en cada paso, cómo comprobar que funcionó y qué suele fallar.

estos son los pasos en corto; [docs/deployment.md](docs/deployment.md) los explica uno a uno, con una forma de comprobar que funcionaron.

cibetti es una plantilla para cualquiera que cocine con sus propias recetas y prefiera no llevar la lista de la compra en la cabeza:

1. crea una hoja de google — cibetti usa `Ingredients` (el catálogo trilingüe), `Recipes`, `RecipeIngredients`, `RecipeSteps`, `Pantry`, `Grocery`, `MealPlan`, `Products` y `Lists` (categorías, pasillos, tiempos de comida, etiquetas). la estructura exacta de columnas está en [docs/sheet-setup.md](docs/sheet-setup.md), y `setupSheets` construye cada pestaña por ti desde el editor de apps script (paso 2). mantén la hoja **privada** — la app la lee a través del backend, así que nunca hace falta compartirla por enlace
2. crea un apps script vinculado a tu hoja (Extensiones → Apps Script), copia su script id en `apps-script/.clasp.json` (mira `.clasp.example.json`), luego `cd apps-script`, `npm install`, `npm run login`, `npm run push`, y ejecuta `setupSheets` una vez desde el menú Ejecutar del editor — hay que activar una vez la api de apps script en [script.google.com/home/usersettings](https://script.google.com/home/usersettings)
3. crea un client id de oauth de google (aplicación web) para el botón de inicio de sesión; añade el origen de tu sitio a sus orígenes de javascript autorizados
4. rellena la pestaña `Users` (`Email`, `Name`, una fila por cada persona autorizada a escribir), luego publica el worker y conéctale la hoja: los pasos están en [server/README.md](server/README.md)
5. copia `web/.env.example` a `web/.env.local` y rellena `VITE_API_URL` (la dirección de tu worker) y `VITE_GOOGLE_CLIENT_ID` — los dos son públicos, así que también pueden vivir en los secrets del repositorio de github para la action de despliegue
6. `npm install && npm run build` dentro de `web/`, y aloja la carpeta `dist/` en cualquier sitio que sirva archivos estáticos (`web/public/.htaccess` va incluido, y le da a apache/cpanel el enrutado de la spa y las cabeceras de seguridad)

los dos valores de configuración se pueden publicar sin problema — el client id de oauth es público por diseño, y todo lo privado está protegido en el servidor por la verificación del token de google contra la lista de `Users`. en el repositorio nunca acaba nada secreto.

## guías de mantenimiento

- [hoja de cálculo](docs/sheet-setup.md) — cada pestaña, cada columna, y cuáles rellena el backend por ti
- [unidades](docs/units.md) — la tabla de unidades, qué se convierte en qué, y por qué a veces cibetti responde "no sabría decir"
- [ids de recetas](docs/recipe-ids.md) — cómo una receta consigue su número, y qué hacer cuando editas uno a mano
- [traducciones](docs/translations.md) — añadir un idioma, o cambiar las palabras de uno que ya está
- [despliegue](docs/deployment.md) — la separación entre desarrollo y producción, los secrets del repositorio, y cómo publicar los cambios
- [copias de seguridad](docs/backups.md) — la copia diaria de la hoja guardada en el hosting, cómo probar una ejecución, y cómo restaurar una
- [importar recetas](docs/recipe-import.md) — la clave de gemini, el camino de copiar el prompt, qué pide el prompt, y qué pasa cuando un sitio no se deja leer

## desarrollo

```bash
cd web && npm install && npm run dev
```

sin `VITE_API_URL` configurado, la spa funciona en **mock mode** — una copia en memoria de los datos de prueba de `web/src/api/mock.ts`, así toda la interfaz funciona sin cuenta de google y sin backend, y las escrituras se mantienen durante la sesión. pon la dirección de un worker en `web/.env.local` para trabajar contra un backend de verdad.

el motor de cantidades — la interpretación del texto, la conversión entre unidades, la comparación con la despensa, la agregación de una semana en una sola lista — es puro y está cubierto por tests:

```bash
cd web && npm test
```

y también el backend, entero, sobre una base de datos local y una hoja en memoria, sin necesidad de cuenta de google ni de cloudflare (los tests de la web app también lo usan, así que ejecuta antes `npm install` ahí):

```bash
cd server && npm test
```

se trabaja en la rama `develop`; el merge a `master` dispara la compilación y el despliegue por ftp a cpanel vía github actions. desarrollo y producción usan hojas separadas — mira [docs/deployment.md](docs/deployment.md).

## licencia

[mit](LICENSE)
