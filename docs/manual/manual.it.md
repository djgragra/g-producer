# G-Producer: manuale d'uso

## Cosa fa G-Producer

G-Producer monta più file audio in **un unico file WAV**, con sovrapposizione. L'uso tipico in radio: una sigla con la sua base, una voce (la parte che cambia a ogni esecuzione) che entra sopra, e un jingle di chiusura. Lo **show si prepara una volta**, con i pezzi fissi e un segno dove entra la voce; poi cambia solo il file della voce, e il file finito si fa in pochi secondi.

Funziona da solo: non serve nessun sistema di messa in onda. Si usa da riga di comando (nessuna finestra, nessuna domanda, così un altro programma può lanciarlo) e da una pagina web sul tuo computer.

> **Non è uno strumento certificato.** G-Producer è software libero fornito così com'è. Ascolta sempre ciò che produce prima di mandarlo in onda.

### Cosa serve

- Un computer con Windows, macOS o Linux.
- **ffmpeg** (e ffprobe) installato. G-Producer non lo include, così la versione la controlli tu. `g-producer doctor` dice se è stato trovato e se ha ciò che serve.
- I tuoi file audio: WAV, MP3, FLAC e gli altri formati che ffmpeg legge.

## Installazione e primo avvio

1. Scarica l'installer per il tuo sistema dalla pagina della release: `G-Producer-Setup-{v}.exe` (Windows), `G-Producer-{v}-arm64.dmg` (Mac con Apple silicon), `G-Producer-{v}-x64.dmg` (Mac Intel) o `G-Producer-{v}.AppImage` (Linux). Controlla il file con `SHA256SUMS.txt`.
2. Installalo come al solito (su Mac trascina l'app in Applicazioni; su Linux rendi eseguibile l'AppImage e avviala).
3. Installa ffmpeg se non ce l'hai. La pagina mostra un avviso finché non lo trova.
4. Apri **G-Producer**. È una normale finestra con un'icona nella barra (Apri, Esci). Gli show restano nella tua cartella utente. Chiudendo la finestra il programma resta in funzione nella barra, così l'avvio automatico continua a lavorare; per uscire usa l'icona. In **Impostazioni** puoi farlo partire all'accesso, tenere sveglio il computer e controllare gli aggiornamenti: una versione nuova si scarica solo quando clicchi, viene controllata con il suo SHA-256 e si installa quando scegli *Chiudi e installa*.

Il programma a riga di comando (`G-Producer-CLI-{v}-<sistema>`, un solo file, senza finestra) serve per i server e per i programmi che avviano G-Producer; è descritto in *La riga di comando*. `g-producer doctor` stampa la versione di ffmpeg e una riga per ogni filtro necessario.

### Avvisi al primo avvio

L'installer e il programma non hanno una firma a pagamento. **Windows** può mostrare «Windows ha protetto il PC»: scegli *Ulteriori informazioni*, poi *Esegui comunque*. **macOS**: il programma è firmato ad-hoc; se dice che non si può aprire, apri *Impostazioni di Sistema → Privacy e sicurezza* e scegli *Apri comunque*. **Linux**: se serve, `chmod +x g-producer`.

### Installare ffmpeg

G-Producer usa ffmpeg come programma esterno e non lo include. Si installa una volta sola:

- **Windows:** apri PowerShell e scrivi `winget install Gyan.FFmpeg`; poi chiudi G-Producer del tutto (anche dall'icona vicino all'orologio) e riaprilo. Oppure decomprimi una build per Windows (per esempio da gyan.dev o dalle build BtbN) in una cartella a tua scelta e scegli la sua cartella `bin` in *Impostazioni → Generale → ffmpeg*.
- **macOS:** `brew install ffmpeg`.
- **Linux:** `sudo apt install ffmpeg` (o il pacchetto della tua distribuzione).

Per controllare, apri *Impostazioni → Generale → ffmpeg* e premi **Prova**: mostra la versione e dove si trova. Serve ffmpeg **4.3 o più recente**; anche una versione precedente alla 4.4 funziona (l'audio viene sommato in modo compatibile, con lo stesso risultato). Versioni provate: 4.3.1 e 6.1.1 (test automatici), 9.1 (a mano, Windows). Se un altro programma ha messo una copia vecchia di ffmpeg dove il sistema la trova per prima, scegli quella giusta nello stesso punto: non si disinstalla niente.

## Come è fatta una produzione

Uno **show** (nella pagina) elenca gli **elementi** nell'ordine in cui suonano. Ogni elemento è un file audio con un **tipo**:

| Tipo | Cos'è | Cosa succede |
|---|---|---|
| Opening + Bed | un file: una sigla, poi la sua base | suona dall'inizio; il **CUT OUT** è il segno dove entra l'elemento successivo (la voce); da lì il file prosegue come base, più bassa, sotto la voce |
| Vox | la voce, di solito un file diverso a ogni esecuzione | entra al segno; inizio e fine sono misurati in automatico (il silenzio all'inizio e alla fine non c'è) |
| Element | un pezzo fisso: jingle, chiusura | entra quando l'elemento prima passa la mano |
| Bed | musica sotto le voci | parte con la prima voce, più bassa del normale, e fa fade-out quando finisce l'ultima voce; può ripetersi se il file è più corto |
| Libero | un pezzo che posizioni tu | suona intero dall'istante scelto (*Parte a*, o trascina la sua barra sulla timeline); non partecipa ai passaggi e il risultato dura almeno fino alla sua fine. Su un Element, *Anticipo / ritardo* lo sposta rispetto al punto in cui passa il precedente (quelli dopo lo seguono); trascinare la barra fa lo stesso |

### La regola che posiziona gli elementi

Ogni elemento entra quando quello prima passa la mano. Con le impostazioni di partenza, **il ritardo dell'elemento k è la somma dei CUT OUT degli elementi che lo precedono**, e il file dura fino alla fine dell'ultimo elemento più 100 ms. La parte di un file che prosegue dopo il suo CUT OUT continua a suonare sotto l'elemento successivo: quella è la sovrapposizione.

> Esempio: una sigla con base (CUT OUT a 5 s) e una voce di 10 s. La voce entra a 5 s, il file dura 15,1 s. Aggiungi un jingle di chiusura con CUT OUT di 3 s: entra quando finisce la voce, a 15 s, e il file dura 18,1 s.

### Basi e voci

Sotto una voce una base scende del **livello sotto la voce** (−12 dB per cominciare; regolalo a orecchio) in 0,3 s. Quando finisce l'ultima voce la base fa fade-out e la dissolvenza **finisce esattamente quando finisce la voce** (0,3 s di default). Una base non allunga mai il file.

### Slot: il file che cambia

Dai a un elemento un **nome di slot** (per esempio `vox`) e il suo file si può sostituire a ogni esecuzione dello show, dalla pagina o con `--input vox=file.wav`. Il file scritto nello show è quello di partenza. Un elemento senza nessun file è uno slot da riempire al momento dell'esecuzione.

## La pagina web

Si avvia con un doppio clic sul programma, oppure con `g-producer serve --config config.json` per usare un file di configurazione a tua scelta. Ascolta solo sul tuo computer. È in English, Italiano o Español (si apre in inglese e ricorda la tua scelta) con tema scuro, chiaro o di sistema.

- **Show** (a sinistra): cerca, **Aggiungi**, **Duplica**, **Elimina**. Uno show modificato e non salvato è segnato *non salvato*.
- **Nuovo show…** (in alto a sinistra): la creazione guidata in tre passi. Parte da **Personalizzato**, così non sei vincolato a uno schema; le altre partenze sono sigla con base e voce, sigla voce e chiusura, voce su base. Poi le parti: aggiungile, spostale e toglile come vuoi, e dai a ciascuna un file (**Sfoglia…**, oppure trascina i file dal tuo computer sulla parte; per le sigle e gli elementi che stanno in Zenon Media scegli **ID Zenon Media** e scrivi l'ID: la cartella di Zenon Media si chiede una volta sola). Sfoglia si apre nell'ultima cartella usata. Infine il file di uscita: **Sfoglia…** ti lascia scrivere un nome nuovo (non serve un file già esistente) e scegli se deve partire da solo quando il file della voce si aggiorna. Crea uno show già salvato e funzionante; **Vuoto** parte da una ricetta vuota.
- **Show**: nome, id, ID di uscita (facoltativo: alcuni sistemi di messa in onda ne assegnano uno), **ogni quanto viene fatto** (per l'allarme, vedi Avvisi), **categoria** (vedi sotto) e file di uscita (**Sfoglia…** permette anche di scrivere un nome nuovo). Con Zenon Media attivo, l'uscita può essere un **ID Zenon Media** invece di un file: l'elemento deve già esistere, il WAV finito ne sostituisce il file e accanto resta una copia dell'originale (chiamata ad esempio `42.wav.bak-20261221-101500`, così l'archivio non la elenca). Un elemento che non è un WAV viene rifiutato e non cambia nulla.
- **Elementi**: per ciascuno, il tipo, il file (**Sfoglia…** elenca le cartelle del tuo computer), il nome dello slot, il **livello** e, per le basi, il **livello sotto la voce**, il CUT OUT e i punti della voce. Gli elementi si spostano con le frecce.
- **Linea del tempo**: disegnata dal piano vero. Mostra quando entra ogni elemento, la base sotto la voce e il suo fade, inizio e fine misurati della voce, e il silenzio finale. **Trascina la fine di una sigla o di una apertura** per spostare il punto in cui entra l'elemento successivo (funzionano anche le frecce, 0,1 s; con Maiusc 1 s). Si aggiorna mentre scrivi; spiega cosa manca quando non si può disegnare. Le linee tratteggiate segnano dove inizia a suonare ogni elemento. Con una base sotto la voce, l'apertura suona a livello pieno fino al suo CUT OUT, poi il resto continua come base sotto la voce. Dopo un Test o quando ascolti, un cursore mostra la posizione; clicca su una traccia per spostarlo.
- **Forma d'onda** (aprila su un elemento): trascina **CUT IN**, **MIX** e **CUT OUT** con il mouse. **Suggerisci dal silenzio** propone inizio e fine del suono con marcatori tratteggiati e due pulsanti; non cambia nulla finché non ne clicchi uno.
- **Crea il file**: **Test** crea un file da ascoltare nella pagina (non viene salvato nella cartella di uscita); **Genera** scrive il file vero; **Copia comando per il downloader** copia la riga che un downloader può eseguire per lo show salvato; **Salva** conserva lo show. Test e Genera usano ciò che vedi, salvato o no.
- **Guida e info** mostra versione, sistema e ffmpeg, e *Copia info di supporto* (senza nomi di file né impostazioni).

**Testina.** Sulla timeline, clicca dove vuoi (o sul righello) per mettere la testina, poi premi **Spazio** per ascoltare da lì e **Spazio** ancora per fermare. Se lo show è cambiato dall'ultimo ascolto, G-Producer lo rifà prima. Mentre suona la testina si muove e una timeline ingrandita la segue.

**Dashboard.** Il pulsante *Dashboard* (in cima all'elenco) mostra come stanno andando gli show: quanti sono, esecuzioni, percentuale riuscite, errori, audio prodotto, esecuzioni al giorno negli ultimi 14 giorni, una tabella per show (clic sul nome per aprirlo) e gli ultimi errori. Contano solo le esecuzioni vere (Genera, avvio automatico, riga di comando), non i test; si conservano le ultime 200 di ogni show. Quando c'è uno storico, la pagina si apre sulla Dashboard.

### Categorie

Una categoria è un testo libero su uno show: un tipo di produzione, una radio, quello che vuoi. La scrivi nel campo **Categoria** dello show (quelle già in uso vengono suggerite). L'elenco raggruppa gli show per categoria, con un pallino colorato e il numero, e un menu sopra l'elenco filtra su una sola. In **Impostazioni → Categorie** ognuna ha un colore (automatico e stabile, oppure scelto da te), **Rinomina** (un nome già esistente unisce le due) ed **Elimina** (chiede dove vanno i suoi show: un'altra categoria o nessuna; uno show non viene mai eliminato). Le categorie viaggiano con il backup e non cambiano mai l'audio.

## Opzioni di uno show

Tutte le opzioni sono facoltative. Senza nessuna, uno show si comporta come lo strumento che sostituisce. Nella pagina stanno sotto **Opzioni**.

| Opzione | Di partenza | Cosa fa |
|---|---|---|
| Livello della base sotto la voce (`underGainDb`) | −12 dB | di quanto suona più bassa una base mentre c'è la voce |
| Fade-out della base (`fadeOutMs`) | 300 ms | durata della dissolvenza; finisce quando finisce l'ultima voce |
| Discesa della base (`duckRampMs`) | 300 ms | quanto in fretta scende la base quando entra la voce |
| Silenzio finale (`endGapMs`) | 100 ms | silenzio dopo l'ultimo elemento |
| Suona gli elementi fissi dal loro CUT IN (`applyCutIn`) | spento | fa partire un file dal suo CUT IN invece che dal primo campione |
| L'elemento successivo entra al (`anchor`) | CUT OUT | con MIX, l'elemento successivo entra al punto MIX e il precedente si ferma al suo CUT OUT |
| Crossfade (`crossfadeMs`) | 0 | dissolvenza tra due elementi; la durata del file non cambia |
| Coda della sigla a pieno livello (`duckHoldMs`) | 0 | la base di una sigla con base resta a pieno livello sotto le prime parole per questo tempo, poi scende; la durata non cambia |
| Fade-in della voce dopo la sigla (`openingCrossfadeMs`) | 0 | la voce che segue una sigla con base entra con una dissolvenza di questa durata mentre la base scende; la durata non cambia |
| Picchi (`guardClip`) | avviso | avvisa sopra −0,1 dBTP, limita a −0,1 dBFS, oppure non controllare |
| Loudness (`loudnessTargetLufs`) | spenta | normalizzazione EBU R128 del montaggio finale in due passaggi (tipico: −23 LUFS, true peak −1 dBTP) |

## Il file di configurazione

Uno show si salva in un file di configurazione JSON (lo scrive la pagina per te; tiene un backup della versione precedente). Il più piccolo utile:

```
{
  "schemaVersion": 1,
  "productions": [
    {
      "id": "evening-news", "name": "Evening news",
      "output": { "path": "out/evening-news.wav" },
      "elements": [
        { "type": "opening-bed", "media": "samples/opening-bed.wav", "points": { "cutOutMs": 5000 } },
        { "type": "vox", "slot": "vox" },
        { "type": "element", "media": "samples/closing.wav", "points": { "cutOutMs": 3000 } }
      ]
    }
  ]
}
```

I percorsi relativi sono relativi alla cartella del file di configurazione. Una configurazione non contiene mai una password o un token: un campo che sembra un segreto viene rifiutato. I tempi sono in millisecondi.

## La riga di comando

```
g-producer run --config config.json --recipe evening-news --input vox=/audio/oggi.wav --out-dir /audio/out
g-producer run --job job.json --result result.json
g-producer test --config config.json --recipe evening-news
g-producer validate --config config.json
g-producer doctor
```

- `--recipe` accetta l'id o il nome dello show; `--id` accetta l'ID di uscita. Un file nudo in fondo è il file dell'unico slot dello show.
- Un programma che sostituisce i propri segnaposto prima di lanciare G-Producer (per esempio `{filepath}`) funziona senza modifiche: gli argomenti sono testo semplice e non c'è nessuna shell di mezzo.
- **Codici di uscita**: 0 fatto · 10 un problema con la richiesta o con un file · 20 il montaggio è fallito · 30 la macchina non può farlo ora (ffmpeg mancante, cartella non scrivibile, uscita in uso) · 40 una sorgente o un'uscita (adapter) è fallita · 50 fermato · 1 errore interno. Ogni errore ha anche un codice stabile (`INPUT_MISSING`, …) nel file di risultato.

### File di job e di risultato

Per i programmi che lanciano G-Producer: `job.json` contiene lo show, i file di ingresso con il loro slot, la cartella e il nome di uscita e la versione del contratto (1); `result.json` restituisce lo stato, i file creati (con dimensione, SHA-256 e durata misurata), il piano, gli avvisi e, se misurati, picco e loudness. La descrizione completa è in `docs/CLI-CONTRACT.md` nel repository.

## In una radio

Come metterlo su un PC di emittente, con un downloader o un altro programma, oppure da solo.

### Installalo una volta

Metti il programma in una cartella sua, e il file degli show accanto (`config.json`). Gli show si fanno con la pagina: avviala con `g-producer app --config <cartella>/config.json` (oppure doppio clic e usa il file che crea), aggiungi gli show, imposta il loro **file di uscita** sulla cartella che legge il tuo sistema di messa in onda, ascolta con **Test**, **Salva**. Da lì in poi gli show li usano la pagina, la riga di comando e l'avvio automatico allo stesso modo.

Con l'app desktop, un **collegamento** può aprirla su un file di show: scrivi come destinazione `G-Producer.exe /config=config.json` e metti la cartella del file in *Da*. Un nome senza cartella viene cercato in quella cartella, e se il file non c'è l'app lo dice e non parte. Senza `/config=` l'app usa gli show di chi la esegue.

> **Consiglio.** Usa percorsi completi per i file che scrive il downloader e per l'uscita, e controlla che l'utente che avvia G-Producer possa leggere i primi e scrivere la seconda.

### Avviarlo da un downloader o da un altro programma

Con l'app installata non serve altro: apri lo show, salvalo e premi **Copia comando per il downloader**. La riga avvia lo stesso programma `G-Producer` senza finestra (anche mentre l'app è aperta), con i percorsi di questo computer già compilati e `{filepath}` dove il downloader mette il file nuovo. L'elemento che lo riceve deve essere un **File** (non un ID Zenon Media). Incollala sul computer dove è installato G-Producer.

A fine download fai eseguire al downloader il comando qui sotto. Il downloader sostituisce `{filepath}` con il file appena scaricato (il nome esatto di quel segnaposto dipende dal programma), e G-Producer lo mette nello slot della voce e crea il file. Il codice di uscita è 0 quando il file è pronto; un downloader che sa fermarsi su un errore si ferma con qualsiasi altro numero. Per i programmi che vogliono un file di risultato si usano i file di job e di risultato descritti sopra.

```
g-producer run --config <cartella>/config.json --recipe news --input vox={filepath}
g-producer watch --config <cartella>/config.json
```

### Farlo partire da solo quando i file si aggiornano

Nella pagina apri lo show e attiva **Avvio automatico**: vedi gli elementi dello show con un interruttore **Osserva** ciascuno (la voce è già attiva), e **Cambia…** per scegliere un altro file. **Aggiungi file…** apre il selettore con le caselle per sceglierne molti insieme (utile per la cartella di un downloader), e puoi anche trascinare i file sulla scheda nell'app. Ogni file può andare in uno slot e scegli quando parte: **appena si aggiorna un file**, **quando si sono aggiornati tutti**, oppure **quando se ne sono aggiornati un certo numero**. Un file conta come aggiornato quando ha smesso di cambiare da qualche secondo (5 di default), quindi un file ancora in copia o in download non fa partire nulla. Anche i file già presenti all'avvio non fanno partire nulla. Il secondo comando qui sopra (`g-producer watch`) fa lo stesso senza finestra: usalo su un PC di emittente. Rilegge da solo il file delle ricette quando cambia.

### Tenerlo sempre acceso

L'avvio automatico funziona mentre G-Producer è aperto, oppure mentre gira `g-producer watch`. Per averlo sempre attivo: su **Windows** metti un collegamento a `g-producer watch --config <cartella>/config.json` nella cartella Esecuzione automatica (Win+R, poi `shell:startup`), oppure crea un'attività in Utilità di pianificazione all'accesso; per un PC senza nessuno collegato usa un programma che lo trasformi in servizio. Su **Linux** un servizio systemd con quel comando. Su **macOS** un elemento di login o un job launchd. I file di uscita si scrivono interi e poi si rinominano, quindi un sistema di messa in onda non vede mai un file a metà.

### Zenon Media e altri sistemi di messa in onda

G-Producer funziona da solo, con qualsiasi sistema di messa in onda: scegli i file con **Sfoglia…** e scrive un semplice file WAV in una cartella, che il sistema può importare. **Zenon Media è facoltativo.** Se lo usi, imposta la cartella di Zenon Media (quella che contiene `Sounds`) in **Impostazioni → Generale**: da quel momento ogni elemento offre **ID Zenon Media** accanto a **File**, e scrivi l'ID invece di scegliere il file. La cartella si cambia o si toglie lì quando vuoi; senza, di Zenon Media non si vede niente. Ci legge soltanto. Accanto al file trovato la scheda mostra la sua durata. La scheda dice se il file è stato trovato. Una voce si misura da sola come sempre; per una sigla o un elemento fisso suona tutto il file, a meno che tu scriva un CUT OUT (o lo trascini sulla waveform). La regola che trova il file dall'ID è stata verificata su un archivio vero. I punti salvati dentro Zenon Media (e il nome) si leggono dal suo database quando lo imposti: vedi la sezione qui sotto.

### Leggere i punti dal database di Zenon Media (facoltativo)

Con questo attivo, G-Producer legge dal database di Zenon Media Cut In, Cut Out e Mix salvati per ogni ID, e il nome dell'elemento, e li usa al posto della misura del file: una sigla o un elemento fisso si sovrappone come in Zenon Media. Il Mix di Zenon Media è la durata della sovrapposizione prima del Cut Out; G-Producer lo trasforma nel punto di mix (Cut Out meno Mix). Un elemento senza Cut Out salvato suona intero. I punti scritti nello show vincono sempre. Legge soltanto: una SELECT per elemento, non scrive mai niente.

1. **Chiedi un nuovo utente di sola lettura.** Chiedi a chi si occupa del server di Zenon Media di creare per G-Producer un nuovo utente che possa solo leggere. Non usare mai l'utente di Zenon Media né un amministratore: G-Producer non deve poter cambiare niente. Digli cosa ti serve: nome o indirizzo del server e porta (di solito 1433), nome del database di Zenon Media, e un nome utente con la sua password. La password chiedila di persona o al telefono, non per email.
2. **Cosa deve fare lui.** In SQL Server (per esempio con Management Studio, come amministratore), con nome e password a sua scelta. Il server deve anche accettare i login SQL Server (modalità mista) e questo computer deve poterne raggiungere la porta:

```
CREATE LOGIN [g_producer_lettura] WITH PASSWORD = '<password scelta da lui>';
USE [<il database di Zenon Media>];
CREATE USER [g_producer_lettura] FOR LOGIN [g_producer_lettura];
ALTER ROLE [db_datareader] ADD MEMBER [g_producer_lettura];
```

3. **Impostalo in G-Producer.** In **Impostazioni → Generale → Zenon Media** (compare quando la cartella è impostata) scrivi server (l'indirizzo numerico, tipo `192.168.x.y`, meglio del nome: un nome che funziona su un altro computer può non essere noto a questo), porta, database (e l'istanza, solo se il server ne ha una), utente e password. Premi **Prova la connessione**: dice se si è collegato o cosa non va. Poi attiva **Leggi i punti dal database di Zenon Media** e premi **Salva**.
4. **Dove va la password.** Si salva cifrata con il portachiavi del computer, in un file accanto alla configurazione, non nel file degli show: un backup non la contiene mai; su un altro computer va riscritta. Per `g-producer watch` e le esecuzioni senza finestra imposta nell'ambiente `G_PRODUCER_ZENON_DB_PASSWORD`: viene usata e mai scritta in un file.
5. **Controlla con un elemento che conosci.** Scrivi il suo ID: sotto la scheda mostra il nome e i punti letti da Zenon Media. Confrontali con quelli che vedi in Zenon Media.

Se qualcosa non va, i messaggi lo dicono: «il server non risponde» (indirizzo, porta, firewall, o questo computer non raggiunge il server), «non conosce quel nome di server» (usa l'indirizzo numerico), «ha rifiutato l'utente o la password», «non può leggere gli elementi» (all'utente manca il permesso di lettura). Se il database è attivo e non si raggiunge, un montaggio che usa un ID Zenon Media si ferma con un errore chiaro, invece di suonare diverso senza dirlo. Lo spegni nello stesso posto e G-Producer torna a misurare il file.

### Aprirlo da un altro computer (facoltativo)

G-Producer si può aprire da altri computer della tua rete locale, nel browser. Serve quando il programma gira sul PC della radio e tu lavori dalla tua scrivania: la pagina, la linea del tempo e la forma d'onda sono le stesse, e **l'audio del Test esce dal computer che stai usando**, cosa che un collegamento remoto al desktop spesso non porta. I file, le cartelle che sfogli e l'audio finito restano sul computer dove gira G-Producer.

1. Sul computer dove gira G-Producer apri **Impostazioni → Generale → Accesso da altri computer**.
2. Scegli una **password** (almeno 8 caratteri), spunta **Consenti l'accesso da altri computer** e premi **Salva**. La porta è 4710, se non la cambi. Gli indirizzi da usare compaiono sotto il pulsante.
3. Sull'altro computer apri uno di quegli indirizzi nel browser e scrivi la password. Dopo circa 12 ore di uso la richiede di nuovo.
4. Se la pagina non si apre, consenti G-Producer (o la porta) nel firewall del PC della radio. Windows lo chiede la prima volta.
5. Gli indirizzi mostrati usano il nome del computer e il suo indirizzo numerico: entrambi funzionano da qualsiasi computer della rete. Il campo *Un altro nome che questo computer ha già nella tua rete* **non** crea un nome: dice solo a G-Producer di accettarne uno che la tua rete già conosce (per esempio un alias fatto da chi gestisce il DNS, o una riga nel file `hosts` dell'altro computer). Se il nome non esiste, usa il nome del computer o il suo indirizzo.

**Leggi prima.** È pensato per una rete locale fidata, mai per internet: la pagina non cifra, quindi la password viaggia in chiaro sulla rete, e chi la conosce può leggere le cartelle del PC della radio e creare file audio lì. Cinque password sbagliate bloccano quell'indirizzo per un minuto. Le impostazioni si cambiano solo dal computer dove gira G-Producer: da un altro computer puoi solo uscire. Per chiudere l'accesso togli la spunta e salva: tutte le sessioni finiscono subito. Possono usarlo più persone, ma se due salvano lo stesso show insieme resta l'ultimo salvataggio.

## Avvisi

G-Producer può avvisarti quando un montaggio fallisce o non viene eseguito quando dovrebbe. Funziona nell'app, in `g-producer serve` e in `g-producer watch`, quello da lasciare acceso su un PC di emittente; ogni esecuzione di uno show, dalla pagina, dall'avvio automatico o dalla riga di comando, viene ricordata, quindi è coperto anche un downloader che chiama `g-producer run`.

### Quando uno show è previsto

Nello show, **Ogni quanto viene fatto questo show?** sceglie *Più volte al giorno* (ogni N ore), *Ogni giorno*, *Ogni settimana* o *Ogni N giorni*. Se non scegli nulla non c'è nessun allarme per quello show. Uno show è in ritardo dopo il suo periodo più un margine (un quinto del periodo, tra 30 minuti e 12 ore); uno show appena impostato si conta da quel momento, non dal passato. La pagina dice l'ultimo montaggio riuscito e quando sarà in ritardo. Vieni avvisato una volta, e di nuovo solo dopo un montaggio riuscito.

### Dove arrivano gli avvisi

In **Impostazioni → Avvisi** scegli cosa vuoi sapere (un montaggio è fallito, non è stato eseguito quando previsto, funziona di nuovo) e dopo quanti fallimenti di fila. I canali: un avviso su questo computer (solo app), **Telegram** (un token del bot e uno o più chat ID, ciascuno con una nota) ed **email** (un server SMTP, un solo messaggio per tutti, tutti in Ccn; con un utente la connessione deve essere cifrata). Ogni messaggio comincia con `[G-Producer]`, oppure `[G-Producer · nome]` se dai un nome all'installazione, e ogni canale ha **Invia prova**. Un messaggio che non parte viene ritentato subito, dopo 10 secondi e dopo 60, e di nuovo al controllo successivo se non è mai arrivato. Token e password sono salvati cifrati con il portachiavi del computer; su un altro computer vanno riscritti. Per `g-producer watch` e le esecuzioni senza finestra imposta nell'ambiente `G_PRODUCER_TELEGRAM_TOKEN` e `G_PRODUCER_SMTP_PASSWORD`: vengono usati e mai scritti in un file.

## Sicurezza dei file

- Il file si crea in una cartella temporanea privata **dentro la cartella di uscita**, si controlla, poi si rinomina. Se qualcosa va storto non resta nulla a metà e il file precedente non viene toccato.
- Una cartella di uscita mancante non viene mai creata.
- Due esecuzioni sullo stesso file di uscita non possono andare insieme: la seconda finisce con `OUTPUT_LOCKED`. Esecuzioni su file diversi possono andare in parallelo.
- Se un file cambia mentre il montaggio è in corso non si pubblica nulla (`INPUT_CHANGED_DURING_RUN`) e si riprova.
- Per fermare un'esecuzione: Ctrl+C o SIGTERM, oppure crea il file indicato da `--cancel-file` (funziona anche su Windows). Viene tutto ripulito.
- La pagina è raggiungibile solo dal tuo computer e rifiuta le richieste di altri siti.

## Limiti e cosa non è stato provato

- È stato provato su **Linux** con ffmpeg 6.1.1 e con audio sintetico, e da test automatici su Windows e macOS. Il livello della base, i fade, il crossfade, il limiter e la loudness **non sono stati ascoltati su materiale vero** dall'autore: ascolta prima di fidarti.
- Il rilevamento del silenzio è stato provato su toni puliti, non su parlato con rumore di fondo.
- La pagina è stata provata solo in Chromium su Linux.
- Nessun sistema di messa in onda è ancora supportato; il progetto per uno è descritto nel repository.
- Un file libero da scaricare non è necessariamente libero da mandare in onda. I diritti li verifichi tu.

## Problemi e rimedi

| Messaggio | Cosa fare |
|---|---|
| `FFMPEG_MISSING` | installa ffmpeg, oppure indica il percorso nella configurazione (`"ffmpeg": { "path": "…" }`) o in `FFMPEG_PATH` |
| `FFMPEG_TOO_OLD` / una riga MISSING in `doctor` | serve ffmpeg 4.3 o più recente: installane uno aggiornato e, se il sistema ne trova prima una copia più vecchia (per esempio quella di un altro programma), scegli quello giusto in *Impostazioni → Generale → ffmpeg* |
| `SLOT_MISSING` | indica il file per quello slot: `--input slot=file` oppure riempilo nella pagina |
| `INPUT_NOT_AUDIO` | il file non è audio, è vuoto o è muto |
| `OUTPUT_DIR_MISSING` / `OUTPUT_DIR_NOT_WRITABLE` | la cartella di uscita deve esistere e essere scrivibile; non viene mai creata per te |
| `OUTPUT_LOCKED` | un'altra esecuzione sta creando lo stesso file; aspetta e riprova |
| *Il risultato arriva a … dBTP* | il montaggio è troppo forte: abbassa un livello, oppure scegli *Limita* in Picchi |
| La base è troppo forte o troppo debole | cambia *Livello della base sotto la voce* e ascolta con **Test** |
| La pagina non si apre | usa l'indirizzo stampato da `serve`; la pagina ascolta solo sul tuo computer |

## Privacy e licenza

La pagina parla solo con il programma G-Producer sul tuo computer. Non viene inviato nulla da nessuna parte. L'unico indirizzo che può aprire è la pagina di supporto di OnAir Garage, quando clicchi il riquadro della mancia. G-Producer è software libero con licenza MIT.

Autore: Graziano Melzi · OnAir Garage · onairgarage.com · hello@onairgarage.com. Versione {v}.
