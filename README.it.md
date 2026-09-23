<img src="assets/cibetti.gif" alt="mascotte di cibetti" width=15%>

🇬🇧 [English](README.md) · 🇮🇹 Italiano · 🇪🇸 [Español](README.es.md)

# cibetti

una web app per il ciclo quotidiano del cibo — salvare ricette, sapere cosa c'è in cucina e rispondere all'unica domanda che conta davvero alle sette di sera: **cosa mangiamo?**

**cibetti** suona come un cognome, ed è voluto. sotto ci sta il *cibo*, e ci sta la *civetta* — l'uccello che la tradizione italiana ha eletto a osservatrice che sa. l'app porta quindi il nome di una persona che potrebbe essere una civetta, o di una civetta che potrebbe essere una persona. in ogni caso sa cosa c'è nella tua cucina, si ricorda cosa continui a rimandare, e ha le sue opinioni.

## come funziona?

ricette, ingredienti, dispensa e lista della spesa vivono tutti in un unico foglio google. una web app statica li legge attraverso un backend google apps script collegato a quel foglio. le ricette sono pubbliche — condividi il link di una e si apre per chiunque. la tua cucina no: dispensa, lista della spesa e menù settimanale, insieme a ogni scrittura, vengono verificati contro un token google e una lista di autorizzati prima che il backend tocchi una cella.

```mermaid
%%{init: {'theme': 'dark'}}%%
flowchart LR
    V[chiunque] -->|sfoglia una ricetta| SPA[web app cibetti]
    Y[tu] -->|accesso google| SPA
    SPA -->|ricette, lettura pubblica| GAS[api apps script]
    SPA -->|dispensa · lista · menù, con token| GAS
    GAS --> SHEET[(foglio google privato)]
```

## funzionalità

- 🍅 **quantità, non solo nomi** — ogni riga di una ricetta e ogni riga della dispensa porta con sé una quantità e un'unità: `2 carote`, `300 g di pasta`, `1 cucchiaio di olio`. scrivi tutto in un campo solo, in inglese, italiano o spagnolo, e cibetti capisce da sola qual è il numero, qual è l'unità e qual è l'ingrediente
- 🧮 **cosa mi manca?** — apri una ricetta e cibetti la confronta con quello che hai davvero in cucina, riga per riga: basta, non basta, manca, oppure *non saprei*. un tocco e sulla lista finisce esattamente quello che manca — i 200 g che ti mancano, non i 500 g interi
- 🦉 **dice quando non lo sa** — confrontare `2 pezzi` con `300 g` richiede di sapere quanto pesa uno dei due. se l'ingrediente non lo porta scritto, cibetti risponde *non saprei* invece di tirare a indovinare. una risposta sbagliata sulla cena è peggio di un'alzata di spalle onesta, e per rimediare basta un numero sulla scheda dell'ingrediente
- ⏱️ **i tempi** — preparazione, cottura e riposo per la ricetta intera, e i minuti sui singoli passaggi dove servono, con un timer vero per quelli che se lo meritano ("sobbollire 20 min") e una semplice stima per gli altri ("tritare le cipolle, ~5 min")
- 🍽️ **cambia le porzioni** — una ricetta scritta per 4 riscalata a 6, con quantità e mancanze che seguono. i pizzichi e i q.b. restano pizzichi e q.b., perché non si riscalano
- 🧺 **una dispensa che resta onesta** — cosa hai, dove sta, quando l'hai aperto, quando sta per finire. si aggiorna mentre fai la spesa e mentre cucini, e segnala le righe su cui ha dovuto decidere da sola
- 🛒 **una lista che conosce il negozio** — raggruppata per reparto nell'ordine in cui li percorri davvero, con tasti abbastanza grandi da usarli con una mano sola e il cestino nell'altra. spunta una voce e finisce in dispensa — con la quantità che hai *davvero comprato*, visto che 400 g richiesti tornano a casa quasi sempre come una confezione da 500
- 📅 **organizza la settimana** — assegna le ricette ai giorni, poi genera una lista sola per tutto. i due piatti che vogliono entrambi le cipolle producono una riga con il totale, non due righe che compreresti separatamente
- 🍳 **modalità cucina** — i passaggi, a tutto schermo, con i loro timer, e alla fine un "togli questo dalla cucina" facoltativo che scala quello che hai usato. non scala mai quello che non sa misurare, e non lascia mai andare una riga della dispensa sotto zero
- 🥕 **un catalogo di ingredienti trilingue** — ogni ingrediente porta il suo nome inglese, italiano e spagnolo più tutti i sinonimi che gli insegni, così una ricetta scritta in italiano si aggancia a una dispensa tenuta in inglese. cibetti non tira mai a indovinare su una somiglianza; chiede una volta, impara la parola, e da lì in poi la conosce in tutte e tre le lingue
- 🍷 **la bottiglia che vi è piaciuta** — salva un prodotto preciso come tipo di un ingrediente (quel salice salentino è un vino rosso), con 👍 o 👎, il negozio e più o meno quanto costava. l'ingrediente mostra cosa vi è piaciuto, e la lista della spesa dice quale prendere, e quale non ricomprare
- 🔗 **link a ricette altrove** — trovata su un blog o in un video e non hai voglia di trascriverla? salva il link. sta tra le ricette con una catena, filtri e preferiti funzionano anche lì, e quando la cucini davvero "trascrivila in cibetti" la trasforma in una ricetta vera senza perdere foto né numero
- 🪄 **importa da un link o da un testo incollato** — dai l'indirizzo di una pagina con la ricetta, o incollala da un messaggio o da un pdf, e un modello di ia la legge nell'editor, da controllare prima di salvare. può passare dal piano gratuito di gemini di google, oppure copi il prompt nell'assistente che usi già e incolli la risposta: niente chiavi, niente account
- 📷 **una foto che resta** — scattala col telefono, prendila dal dispositivo, oppure incolla un link e premi "salvane una copia": l'immagine finisce sul tuo hosting, col nome della ricetta, e si vede ancora anni dopo che la pagina dove l'avevi trovata è sparita
- 🕘 **un registro delle attività** — ogni modifica annotata con chi, quando, e cos'era esattamente prima
- ⚙️ **le liste le allunghi tu** — portate, cucine, etichette, categorie, momenti del pasto e posti in dispensa vengono tutti da una scheda del foglio. una pagina di impostazioni li aggiunge, e toglie quelli che non usa più niente, da dentro l'app, così archiviare una ricetta sotto una cucina che nessuno ha ancora digitato non vuol più dire aprire il foglio di calcolo
- 🌍 **interfaccia in english, italiano ed español** — le ricette restano nella lingua in cui le hai scritte; nessuno dovrebbe tradurre tre volte la calligrafia di sua nonna. scegli la lingua sul tuo account e cibetti si apre in quella su ogni dispositivo in cui accedi

## stack tecnologico

- [vite](https://vitejs.dev/) + [react](https://react.dev/) + [typescript](https://www.typescriptlang.org/) — frontend statico
- [tailwind css](https://tailwindcss.com/) + [shadcn/ui](https://ui.shadcn.com/) — stile e componenti
- [react-i18next](https://react.i18next.com/) — internazionalizzazione (english / italiano / español)
- [google apps script](https://developers.google.com/apps-script) + [clasp](https://github.com/google/clasp) — api di backend collegata al foglio
- [google identity services](https://developers.google.com/identity) — accesso
- [google sheets](https://www.google.com/sheets/about/) — il database
- [ftp-deploy-action](https://github.com/SamKirkland/FTP-Deploy-Action) — pubblica su cpanel via ftps a ogni push su `master`

## struttura del repository

```
web/          la spa (vite + react)
apps-script/  l'api di backend (sincronizzata con clasp)
docs/         guide per chi mantiene (foglio, unità, id ricette, traduzioni, deploy, backup, importazione ricette)
cpanel/       il ricevitore delle foto, da mettere sull'hosting del sito
assets/       materiale di brand
```

## crea la tua istanza

questi sono i passi in breve; [docs/deployment.md](docs/deployment.md) li spiega uno per uno, con un modo per verificare che abbiano funzionato.

cibetti è un template per chiunque cucini con le proprie ricette e preferisca non tenersi la lista della spesa in testa:

1. crea un foglio google — cibetti usa `Ingredients` (il catalogo trilingue), `Recipes`, `RecipeIngredients`, `RecipeSteps`, `Pantry`, `Grocery`, `MealPlan`, `Products` e `Lists` (categorie, reparti, portate, tag). la struttura esatta delle colonne è in [docs/sheet-setup.md](docs/sheet-setup.md), e `setupSheets` costruisce ogni scheda al posto tuo dall'editor apps script (punto 2). tieni il foglio **privato** — l'app lo legge attraverso il backend, quindi non serve mai condividerlo con un link
2. crea uno script apps script collegato al foglio (Estensioni → Apps Script), copia il suo script id in `apps-script/.clasp.json` (vedi `.clasp.example.json`), poi `cd apps-script`, `npm install`, `npm run login`, `npm run push` — serve attivare una volta l'api di apps script su [script.google.com/home/usersettings](https://script.google.com/home/usersettings). pubblicalo con `npm run deploy` (il manifest imposta già "esegui come: me" e "chi ha accesso: chiunque") ed esegui `setupSheets` una volta dal menu Esegui dell'editor per concedere gli ambiti, passando dalla schermata di consenso — le funzioni che finiscono con `_` sono private di apps script e non compaiono in quel menu
3. crea un client id oauth di google (applicazione web) per il pulsante di accesso; aggiungi l'origine del tuo sito alle sue origini javascript autorizzate
4. compila la scheda `Users` (`Email`, `Name`, una riga per ogni persona autorizzata a scrivere) e aggiungi una proprietà di script `OAUTH_CLIENT_ID` (Impostazioni progetto → Proprietà script) con il client id del punto 3, così il backend può verificare i token di accesso
5. copia `web/.env.example` in `web/.env.local` e compila `VITE_API_URL` (il tuo url `/exec`) e `VITE_GOOGLE_CLIENT_ID` — sono entrambi pubblici, quindi possono stare anche nei secret del repository github per l'action di deploy
6. `npm install && npm run build` dentro `web/`, e ospita la cartella `dist/` ovunque si possano mettere file statici (`web/public/.htaccess` viene incluso, e dà a apache/cpanel il routing della spa e gli header di sicurezza)

entrambi i valori di configurazione si possono pubblicare senza problemi — il client id oauth è pubblico per costruzione, e tutto ciò che è privato è protetto lato server dalla verifica del token google contro la lista in `Users`. nel repository non finisce mai niente di segreto.

## guide per chi mantiene

- [foglio di calcolo](docs/sheet-setup.md) — ogni scheda, ogni colonna, e quali compila il backend al posto tuo
- [unità di misura](docs/units.md) — la tabella delle unità, cosa si converte in cosa, e perché a volte cibetti risponde "non saprei"
- [id delle ricette](docs/recipe-ids.md) — come una ricetta ottiene il suo numero, e cosa fare quando ne modifichi uno a mano
- [traduzioni](docs/translations.md) — aggiungere una lingua, o cambiare le parole di una già presente
- [deploy](docs/deployment.md) — la separazione tra sviluppo e produzione, i secret del repository, e come pubblicare le modifiche
- [backup](docs/backups.md) — la copia giornaliera del foglio salvata sull'hosting, come provare un'esecuzione, e come ripristinarne una
- [importare ricette](docs/recipe-import.md) — la chiave gemini, la strada del copia il prompt, cosa chiede il prompt, e cosa succede quando un sito non si lascia leggere

## sviluppo

```bash
cd web && npm install && npm run dev
```

senza `VITE_API_URL` impostato, la spa gira in **mock mode** — una copia in memoria dei dati di prova in `web/src/api/mock.ts`, così tutta l'interfaccia funziona senza account google e senza backend, e le scritture restano per tutta la sessione. metti un url `/exec` vero in `web/.env.local` per lavorare invece su un foglio reale.

il motore delle quantità — l'interpretazione del testo, la conversione tra unità, il confronto con la dispensa, l'aggregazione di una settimana in una lista sola — è puro e coperto da test:

```bash
cd web && npm test
```

lo è anche la logica del backend (mappatura riga↔oggetto, generazione degli id, decisioni di autorizzazione, ogni scrittura, il controllo del foglio), in node, senza bisogno di un account google:

```bash
cd apps-script && npm test
```

si lavora sul branch `develop`; il merge su `master` fa partire build e deploy ftp su cpanel via github actions. sviluppo e produzione usano fogli separati — vedi [docs/deployment.md](docs/deployment.md).

## licenza

[mit](LICENSE)
