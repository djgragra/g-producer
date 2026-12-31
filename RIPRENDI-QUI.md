# RIPRENDI QUI: G-Producer

File di stato e passaggio di consegne. **Si aggiorna alla fine di ogni sessione** (lavori da più dispositivi).
Scritto in italiano per Graziano; i documenti tecnici in `docs/` sono in inglese.

- Ultimo aggiornamento: **2026-12-31**: **26.12.6 pubblicata** (accesso da altri PC della rete locale, D-089; il percorso di ffmpeg si cambia solo in locale). Da provare a mano con un secondo PC su una rete vera e l'installer su Windows.
- Prima: **2026-12-22** (chat cloud 9: **accesso da altri computer della rete**, D-089, nella stessa PR; non ancora pubblicato)
- Lo stesso giorno, altra chat: **2026-12-22** (casella «Non mostrare più questo messaggio» nel messaggio della tray e interruttore in Impostazioni → Generale: fatta, **non pubblicata**, in PR in attesa di «pubblica»; da provare su Windows il dialogo e l'interruttore)
- Prima: **2026-12-21** (26.12.3: installer e app desktop nella release (26.12.2: uscita con ID Zenon Media, scheda Alerts, manuale e «Controlla aggiornamenti» in Help & About)
- Prima: **2026-12-20** (sessione 8: punti e nome di Zenon Media dal database, D-087)
- Fase: **release 26.12.1** (21 dic 2026): primo repo pubblico, storia ripartita da un solo commit pulito (l'archivio privato con la storia completa è `g-producer_P`). Modalità app, avvio automatico, app desktop, Zenon opzionale (cartella e database in sola lettura), creazione guidata, categorie, avvisi, Dashboard, elemento Libero, testina sulla timeline.
- Lavoro svolto nel repo privato d'archivio `g-producer_P` (ramo di lavoro e PR); qui parte la storia pubblica.
- **CI**: quota gratuita di GitHub finita (si azzera il **1 gennaio 2027**): i job non partono (durano 2 s, 0 step), non è un errore del codice. CI alleggerita il 5 dic (D-083): sulle PR un solo job Ubuntu (~4 minuti fatturabili); giro completo (Windows/macOS, pacchetti, container) solo a mano (`full=true`) o in *Build installers*. I test si fanno in locale: `npm run typecheck`, `npm test`, `npm run build` (ultimo giro: 204 test, 0 falliti).
- **Fatturazione (5 dic sera)**: Graziano ha caricato un metodo di pagamento e alzato il budget *Actions* da $0 a **$5** (stop all'uso al limite, avviso email); gli altri budget (AI credits, Git LFS, Packages, Codespaces) restano a $0 bloccati, voluto. **Da verificare**: se il job `test` ora esegue gli step (prima durava 1–2 s senza step). Si verifica con il prossimo push vero o con *Re-run* di Graziano; non fare push solo per provare.
- Repo: pubblico (MIT). Stato nell'hub privato dell'autore.

## Cos'è

Monta elementi audio (sigla con base, voce, jingle) in un unico WAV con sovrapposizione. Il motore vive da solo;
Zenon e gli altri playout saranno adapter. Node.js + TypeScript, ffmpeg esterno.

## Come si prova (5 minuti)

```bash
npm install
node src/cli/bin.ts serve --config <un-tuo-config.json>     # poi apri http://127.0.0.1:4710/
```
Nella pagina: aggiungi uno show (o duplica), scegli i file con *Sfoglia*, guarda la **linea del tempo**, apri la **waveform**
di un elemento e trascina i punti, premi **Test** e ascolta. Un config d'esempio è nel README. Serve ffmpeg installato.

## Cosa c'è

- **Motore** (0.1): tipi `opening-bed`, `vox`, `element`, `bed`; base a −12 dB regolabile sotto la voce, fade-out di 0,3 s che
  **finisce con la voce**; voce = slot sostituibile, inizio e fine misurati; livelli in dB.
- **CLI** (0.1): `run` (job `job.json`→`result.json` e modalità semplice), `test`, `print-cmd`, `validate`, `list`, `doctor`;
  codici di uscita 0/10/20/30/40/50/1; scritture sicure; interrompibile; idempotente.
- **Interfaccia web** (0.2): show, schede elemento, linea del tempo, **Test** con ascolto, **Genera**, **Copia CMD**, **Salva**;
  EN/IT/ES, tema, Guida e info, riquadro mancia; solo su 127.0.0.1, CSP rigida, nessuna dipendenza.
- **M3** (0.3), tutto **a scelta** (di default lo show si comporta come l'originale): **CUT IN e MIX** degli elementi fissi
  (`applyCutIn`, `anchor: mix`); **crossfade** (`crossfadeMs`, il totale non cambia); **controllo dei picchi** (`guardClip`: avviso o
  limiter a −0,1 dBFS) con picco e loudness mostrati nel risultato; **loudness EBU R128** a due passaggi (`loudnessTargetLufs`);
  **waveform** con punti trascinabili e **suggerimenti dal silenzio** (mai applicati da soli).
- **Test**: 200 (199 verdi in locale, vedi «CI ferma»); all'uscita di M3 erano 97, su Linux (golden sulla formula e su ogni opzione, proprietà, end-to-end con audio sintetico — CUT IN, MIX,
  crossfade, loudness entro 1 LU, limiter —, interruzioni, server/API, testi nelle 3 lingue, browser vero con Playwright, igiene).

## Consegna (M5): cosa è pronto, cosa manca

Pronto nel repo: **manuale** in EN/IT/ES (`docs/manual/`, PDF con Chrome, test che tiene allineate le tre lingue), **icona** (`assets/`),
**4 screenshot** 2480×1600 con dati inventati (`docs/screenshots/`), **programma a file singolo** per Windows, macOS (Apple silicon e
Intel) e Linux (`npm run build:sea`, con la pagina web dentro; provato qui su Linux, la CI lo costruisce e lo avvia sui 4 sistemi),
**workflow di release** `Build installers` (a mano, da `main`, con `release_version`; solo con la versione giusta pubblica), controllo
della versione con test, README e CHANGELOG, LICENSE, SECURITY, dependabot, CI.
Pronto fuori dal repo (PR in bozza, ancora da leggere): **scheda** `cards/g-producer.json` nell'hub e **skill-guida** `g-producer-guide` in `onairgarage-skills`.

**Per pubblicare servono, in ordine** (io li faccio quando dici «pubblica»):
1. Il **numero di versione pubblico** `YY.M.N` del mese di uscita (es. `26.12.1`): un commit di release rinomina l'intestazione del
   CHANGELOG e aggiorna `package.json`, `src/version.ts`, la skill (`app_version`) e la scheda.
2. **Tu**: rendere il repo **pubblico** (Settings → General → Danger Zone → Change visibility) e fare **squash-merge** della PR #8 (la
   cronologia dei commit di lavoro non entra in `main`). Poi lanciare dal GitHub il workflow `Build installers` con la versione (o dirmi di farlo io).
3. Verificare la release (4 archivi, 3 PDF, `SHA256SUMS.txt`), poi: skill (release di `onairgarage-skills`), sito (chat del sito, `site/ADD-TOOL.md`).
4. **Tu**: eseguire `bash scripts/audit-github.sh` dell'hub sul repo (impostazioni GitHub).

**Eccezioni dello standard da registrare** (proposta, in `state/app-g-producer.md` dell'hub): nessun installer (archivi con un programma),
nessun aggiornamento guidato (il programma non contatta nulla), né Electron né PWA statica (strumento locale CLI + pagina web).

## Decisione del 3 dic (sera): prima di tutto il programma autonomo (D-079)

Il programma deve funzionare con qualsiasi sistema (chi lo scarica spesso non ha Zenon): la strada principale è **Sfoglia** (file scelti a mano, punti scritti/trascinati/suggeriti dal silenzio). **Zenon è facoltativo**: se ne vede traccia solo dopo aver indicato la sua cartella in Impostazioni → Generale. **M4b (database di Zenon) era sospeso; ripreso il 20 dic (D-087, vedi sotto)**. Prossimi passi sul fronte autonomo: provare gli installer, poi la release.

## Zenon M4b: punti e nome dal database (20 dic, D-087) — fatto, da provare con Zenon vero

Scelto da Graziano dopo la prova su Windows. Facoltativo, spento finché non lo imposti, **sola lettura**.
- **Struttura verificata su un archivio vero** (Graziano ha lanciato lo script di sola lettura su un PC Windows; i dati reali restano solo nell'hub privato): tabella `dbo.T_ROTATION`, chiave `NUM_ROTATION` = numero del file, `CUT_IN`/`CUT_OUT`/`MIX`/`INTRO`/`MASTER_LENGTH` in millisecondi, `MIX` = sovrapposizione prima del Cut Out (punto di mix = Cut Out − Mix). Un elemento di riferimento ha dato esattamente i tre valori dell'originale.
- **Codice**: `src/adapters/zenon-db.ts` (una `SELECT` per elemento, driver `tedious`), `src/server/zenon-db-store.ts` (impostazioni in `g-producer-zenon-db.json`, password cifrata col portachiavi, `G_PRODUCER_ZENON_DB_PASSWORD` per le esecuzioni senza finestra), rotte `/api/zenon/db` (+ `/test`), riquadro in Impostazioni → Generale → Zenon Media, la scheda dell'elemento mostra nome e punti. Una base attiva ma non raggiungibile ferma il montaggio con un errore chiaro (mai un ripiego silenzioso). Test con un server SQL finto (224+ test) e il driver vero contro una porta chiusa.
- **Manuale en/it/es**: sezione «Leggere i punti dal database di Zenon Media», con la richiesta di un **nuovo utente di sola lettura** (`db_datareader`) al tecnico.
- **Da fare a Graziano**: farsi creare l'utente di sola lettura dal tecnico; nell'app Impostazioni → Zenon Media → database (server, database, utente, password), **Prova la connessione**; poi scrivere un ID che conosce e confrontare nome e punti con Zenon Media; poi una prova d'ascolto di una sigla con i punti letti.

## Confermato su un archivio vero (3 dic, dalle schermate dell'originale mostrate da Graziano)

- La regola del percorso è giusta: un ID a 4 cifre diventa `<radice>/Sounds/00/00/00/AA/BB.wav` (provato con due ID veri). La radice è un'**unità di rete mappata** (la cartella che contiene `Sounds`): in Impostazioni si indica una volta, come lettera di unità o percorso di rete. Nessun valore di default nel repo (regola 5): lo scrive Graziano.
- L'originale, dopo ID e «Sync», mostra: **nome** dell'elemento, **file**, **Cut In, Cut Out, Mix**, cursore di attenuazione e tipo (poi «Add»). Nel caso visto: Cut In 0 e Cut Out = Mix = tutta la durata. Il **nome e i punti non stanno nel file** (controllato su un file vero: solo intestazione da 44 byte e audio, nessun titolo né marcatore): se esistono sono nel database (M4b). L'originale per un brano di 05:39 mostra Cut In 00:25, Cut Out 05:23, Mix 05:20 (Mix prima del Cut Out): **i punti veri non sono «tutto il file»**. D-078 resta solo come ripiego (elemento da ID senza CUT OUT suona tutto il file). **Provato con silencedetect (−50 dB) su quel file: silenzio solo in coda (da 336,5 s), nessuno in testa → i punti NON si ricavano dall'audio: stanno nel database di Zenon (M4b).** **Motore: SQL Server** (l'originale apre una connessione sul database). (Sospeso, vedi sopra.) Servono: motore del database, account in sola lettura (password in una variabile d'ambiente del PC, mai nel repo né in chat), tabella/campi e unità dei punti.
- Il «Zenon ID» in alto accanto al nome dello show è l'ID di uscita (`outputId`), già presente da noi.

## Novità del 4 dic (dopo la prova di Graziano su Windows)

- **Creazione guidata rifatta**: parte da *Personalizzato*, parti aggiungibili/spostabili/eliminabili, file trascinabili, *Salva con nome* per l'uscita, *Sfoglia* riparte dall'ultima cartella (D-076 aggiornato nel codice).
- **Linea del tempo e ascolto**: righe tratteggiate dove entra ogni elemento, frase che spiega apertura+base, pulsante *Ascolta* sulla forma d'onda, cursore dopo il Test. Corretto l'errore `__m` (slider della timeline).
- **Categorie** (D-081) e **Avvisi** (D-082): campo categoria, raggruppamento/filtro, colori; per ogni show «ogni quanto viene fatto» (nessuna scelta = nessun allarme); avvisi montaggio fallito / non eseguito / di nuovo regolare su desktop, Telegram, email; storico dei montaggi vero (anche da riga di comando); segreti cifrati con il portachiavi. 204 test verdi.
- **Deciso il 5 dic (D-085)**: l'email usa **nodemailer** come gli altri programmi (unica dipendenza a runtime); il piccolo client SMTP interno è stato tolto. **Fatto il 9 dic (D-086)**: la sovrapposizione «a pieno livello» è costruita come due opzioni indipendenti, spente di default: `duckHoldMs` (la base della sigla resta a pieno livello per un tempo dopo l'ingresso della voce, poi scende) e `openingCrossfadeMs` (la voce dopo una sigla con base entra con una dissolvenza mentre la base scende). Durata totale e ritardi non cambiano; in Opzioni dello show. **Da provare a orecchio.**
- **Regola per le prove** (D-080): niente set completo, solo l'installer Windows; il set completo solo alla pubblicazione.

## Novità del 5 dic (CI, audit, nome)

- **CI alleggerita** (D-083, PR #8): vedi sopra. Dependabot mensile, massimo 2 PR; le #2–#7 sono state chiuse. Pochi push: una sola PR che cresce.
- **Audit pre-pubblico** (fatto prima del 21 dic): nessuna chiave né password, nessun riferimento ad aziende o percorsi personali, screenshot con dati finti, licenza MIT, nessun font o script di terzi.
- **Repo pubblico** (21 dic): storia pulita con un solo commit; attribuzione «Graziano Melzi».
- **Nome**: «Zenon Media» in tutti i testi visibili (D-084).
- **Issue su GitHub**: nessuna. Backlog: vuoto.

## Cosa NON è stato provato

- **A orecchio**: base −12 dB, fade 0,3 s, crossfade, limiter e loudness sono misurati su toni sintetici, non su materiale vero.
- **Interfaccia in un browser vero su Windows e macOS**: il test del browser ora gira nella CI sui 3 sistemi (esito da leggere nella PR); a mano solo
  Chromium su Linux. Altri browser mai provati.
- **Il programma a file singolo a mano su Windows e macOS** (la CI lo avvia e controlla che serva la pagina); **la firma ad hoc su Mac** non provata su un Mac vero.
- Rilevamento del silenzio su parlato reale con rumore di fondo (provato su toni puliti).
- **Avvisi veri**: invio su un bot Telegram e su un server email reali, notifica del desktop su Windows, email con cifratura (STARTTLS/TLS) e login via nodemailer (provato solo contro un server finto, senza TLS); il portachiavi (safeStorage) è provato solo con un sigillatore finto.
- Un montaggio vero dentro il container; qualsiasi playout (l'adapter Zenon è **solo progettato**).

## Prossimi passi (dalle scelte di Graziano del 1 dic)

1. **Fatto nella PR #8**: doppio clic che apre la pagina, riquadro ffmpeg, mancia in Guida e info, **avvio automatico** (uno / tutti / N file), comando `watch`, capitolo «In una radio».
2. **Fatto (interfaccia, giro 1)**: scelta rapida dei file osservati (un interruttore per elemento, «Aggiungi file…» con selezione multipla, trascinamento nell'app, tre scelte grandi per quando parte); **Nuovo show** guidato in 3 passi; fine di sigla/apertura **trascinabile** sulla linea del tempo; barra azioni fissa, aspetto rinnovato (D-071).
3. **Fatto (da provare): guscio Electron** (D-072/D-073): finestra vera con la stessa interfaccia, icona nella barra, avvio al login, tieni sveglio, istanza unica, finestra ricordata, aggiornamento guidato, backup, log, Impostazioni (General·Updates·Backup·Help & About), dialoghi nativi, installer (.exe, .dmg arm64/x64, .AppImage) costruiti dalla CI. `npm run desktop` lo apre, `npm run dist` costruisce l'installer. Provato qui: AppImage Linux e test nella finestra con xvfb; Windows/macOS solo via CI. Il comando senza finestra resta per i server.
4. **Zenon M4a: fatto (2 dic, da provare su un archivio vero)**: adapter `zenon` (`src/adapters/zenon.ts`, D-074): dall'ID trova il file (`<radice>/Sounds/GG/GG/GG/GG/GG.wav`, radice in `options.root`) e i punti li misura il motore dall'audio; 5 test (percorso, ID non validi, errori, montaggio vero). **Interfaccia (3 dic, D-075)**: nella scheda elemento *File | ID Zenon*, cartella di Zenon chiesta una volta e salvata, controllo «file trovato»; per sigla/elemento fisso si scrive il CUT OUT (i punti digitati ora possono stare insieme a un ID). Cartella di Zenon con **Sfoglia** (dialogo nativo nell'app desktop, finestra interna nel browser) e «Cambia». **Prova in locale**: `npm run try:zenon` (finto archivio con toni sintetici + ricetta con 3 ID + interfaccia; `-- --ask-folder` per provare Sfoglia da zero, `-- --no-serve` per usare la cartella dall'app desktop). **Nuovo show** accetta gli ID Zenon per ogni parte (D-076). Si dice **show** (mai «ricetta») in tutte e tre le lingue (interfaccia, manuale, README, messaggi; nel codice, nel JSON e in `--recipe` resta *recipe*; D-077). **Impostazioni → Generale**: cartella di Zenon (Sfoglia, Cambia, «Non usare più Zenon»); l'elemento trovato dall'ID mostra anche la durata. Due modi di lavorare: da soli con Sfoglia, oppure con Zenon dagli ID. M4b: punti dal database (servono schema, accesso in sola lettura, unità dei punti).
5. **Fatto (5 dic, deciso da Graziano)**: nei testi visibili (interfaccia in en/it/es, manuali, README, CHANGELOG) il prodotto si chiama **«Zenon Media»**. Restano «zenon» nei nomi interni (cartella `src/adapters/zenon.ts`, chiavi i18n, tipo di adapter, URL `/api/zenon`) e nei documenti tecnici interni (D-xxx, ARCHITECTURE, SPEC): non sono testi per l'utente.
6. **Release 26.12.1**: solo con il «pubblica» di Graziano (con Electron cambiano i file della release: installer al posto degli archivi).

## Da fare a Graziano

- **GitHub Actions**: la quota gratuita si azzera il 1 gennaio 2027; fino ad allora nessuna CI parte (vale per tutti i repo privati). Non cambiare impostazioni finché non decidi tu.
- **Provare l'installer Windows** (D-080: per le prove si costruisce solo quello): creazione guidata, ascolto, categorie, avvisi (Telegram/email vere), cartella di Zenon.
- **Repo pubblico**: fatto il 21 dic (storia pulita).
- Leggere le due PR in bozza (skill, scheda) e dire cosa cambiare.
- Prossimo: release 26.12.1 con il workflow `Build installers` (`release_version`).

## Decisioni (riassunto; tutte in `docs/DECISIONS.md`)

App desktop Electron + CLI senza finestra · punti manuali + JSON · Node.js + TypeScript · EN/IT/ES · modello a tipi, slot,
basi con fade · contratto CLI per programmi chiamanti · interfaccia: file semplici, server solo locale, CSP rigida (D-047…D-052) ·
opzioni M3 tutte a scelta, formula generale con CUT IN e MIX (D-053…D-059) · **G-Producer non nomina nessun programma chiamante**.

## Come riprendere da un altro dispositivo

1. Apri una chat con **`garage-hub`** e **`g-producer`** come repo e di' «riprendiamo G-Producer».
2. La chat legge nell'ordine: `CLAUDE.md` (hub e repo), questo file, `docs/DECISIONS.md`, poi `docs/SPEC.md`, `ARCHITECTURE.md`,
   `ENGINE.md`, `CLI-CONTRACT.md` se serve.
3. Lavora sul ramo indicato in alto; `git pull` prima di iniziare. `npm install && npm test` per verificare l'ambiente (serve ffmpeg).
4. A fine sessione la chat aggiorna questo file e `state/app-g-producer.md` nell'hub.

## Registro sessioni

| Data | Dispositivo/chat | Cosa è stato fatto |
|---|---|---|
| 2026-12-22 | chat cloud 9 | **Accesso da altri computer** (D-089): secondo listener 0.0.0.0, spento di default, password (hash scrypt) in `g-producer-network.json`, pagina di accesso, sessione con cookie, blocco dopo 5 errori, impostazioni cambiabili solo dal PC locale, riquadro in Impostazioni → Generale, manuale en/it/es, 9 test nuovi (245 verdi, 5 saltati). Il suono del Test esce dal browser di chi guarda. Provato in Chromium (login, impostazioni); **non provato su una rete vera con un secondo PC**. Dopo, nella stessa PR: **`/config=` e `--config=`** per l'app desktop (percorso relativo alla cartella «Da:», file mancante = errore e nessun avvio) (la casella «Non mostrare più» che avevo fatto è stata sostituita da quella della 26.12.5, già in `main`). Test Electron con xvfb. |
| 2026-12-20 | chat cloud 8 (seguito) | Dopo la prova su Windows: ID Zenon con qualsiasi formato audio (wav, mp3, flac…), selettore Zenon primo e predefinito, timeline con zoom, elemento **Libero** (parte dove vuoi, trascinabile), **anticipo/ritardo** di un Element (trascinabile), **Dashboard** con statistiche dalla cronologia (ultime 200 per show), 228 test. Da provare a mano su Windows. |
| 2026-12-20 | chat cloud 8 | Punti, nome e Mix di Zenon Media dal database (D-087): adapter, impostazioni con password cifrata, interfaccia, manuale en/it/es, test. Dalla struttura del database vero (script di sola lettura lanciato da Graziano). |
| 2026-12-10/11 | chat cloud 7 (seguito) | Prova su Windows: linea del tempo con ogni file intero (a strisce dopo il punto d'ingresso), errore di ffmpeg visibile, ffmpeg troppo vecchio riconosciuto (il PC di Graziano trovava per primo un 4.3.2 di un altro programma), sezione *Impostazioni → Generale → ffmpeg* per sceglierne uno. Decisione 11 dic: **ffmpeg NON incluso** (come FlowCast); invece guida di installazione (README e manuali), pulsante *Prova* nella sezione ffmpeg e compatibilità con ffmpeg 4.3 (somma con `amerge`+`pan` quando manca `amix normalize`; provato con un 4.3.1 vero: tutta la suite verde, campioni identici entro 1 LSB). Resta (chat dell'hub): una guida ffmpeg comune in `apps/COMMON-FEATURES.md`. |
| 2026-12-09 | chat cloud 7 | Sovrapposizione a pieno livello (D-086): `duckHoldMs` e `openingCrossfadeMs`, interfaccia en/it/es, manuale, 209 test (204 verdi, 5 browser saltati). Nessun workflow lanciato. |
| 2026-12-05 | chat cloud 6 | Controllo della CI (ora i job eseguono gli step: `test` ~2,5 min), email passata a nodemailer (D-085), attribuzione «Graziano Melzi» come nelle altre app, repo pubblico sospeso. |
| 2026-12-05 | chat cloud 5 | CI alleggerita (D-083), audit pre-pubblico e correzioni, PR di Dependabot chiuse, nome «Zenon Media» (D-084), nessuna issue; passaggio a un'altra chat. |
| 2026-12-04 | chat cloud 4 | Controllo dopo il cambio di chat (ramo riallineato con le 11 commit della chat 3), CI ferma per la fatturazione di GitHub, ripulito questo file. |
| 2026-12-04 | chat cloud 3 | Feedback dalla prova su Windows: creazione guidata rifatta, timeline/ascolto, salva con nome, categorie, avvisi (storico, attese, Telegram/email/desktop, segreti cifrati), manuale e test aggiornati. |
| 2026-12-01/03 | chat cloud 2 | Modalità app, avvio automatico (`watch`), app desktop Electron, Zenon M4a (adapter, ID nell'interfaccia, Sfoglia, cartella nelle Impostazioni), «show» al posto di «ricetta», decisione «autonomo prima di tutto» (D-079). |
| 2026-11-29/30 | chat cloud 1 | Fase 1: documenti, domande, fatti, modello a tipi, contratto CLI; approvazione. **M1**: core, CLI, adapter JSON. Test di robustezza su ogni sistema. **M2**: server locale e interfaccia web EN/IT/ES. **M3**: CUT IN/MIX, crossfade, picchi, loudness, waveform e suggerimenti dal silenzio. **M5**: manuale 3 lingue, icona, screenshot, programma a file singolo, workflow di release, scheda e skill-guida (bozze); 104 test. |
