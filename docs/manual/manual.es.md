# G-Producer: manual de usuario

## Qué hace G-Producer

G-Producer une varios archivos de audio en **un único archivo WAV**, con solapamiento. El uso típico en radio: una cabecera con su base, una voz (la parte que cambia en cada ejecución) que entra encima, y un jingle de cierre. El **show se prepara una sola vez**, con las piezas fijas y una marca donde entra la voz; después solo cambia el archivo de la voz, y el archivo terminado se hace en pocos segundos.

Funciona por sí solo: no hace falta ningún sistema de emisión. Se usa desde la línea de comandos (sin ventanas ni preguntas, para que otro programa pueda lanzarlo) y desde una página web en tu propio ordenador.

> **No es un instrumento certificado.** G-Producer es software libre, entregado tal cual. Escucha siempre lo que produce antes de emitirlo.

### Qué necesitas

- Un ordenador con Windows, macOS o Linux.
- **ffmpeg** (y ffprobe) instalado. G-Producer no lo incluye, así controlas tú la versión. `g-producer doctor` indica si se encuentra y si tiene lo necesario.
- Tus archivos de audio: WAV, MP3, FLAC y los demás formatos que lee ffmpeg.

## Instalación y primer arranque

1. Descarga el instalador para tu sistema desde la página de la versión: `G-Producer-Setup-{v}.exe` (Windows), `G-Producer-{v}-arm64.dmg` (Mac con Apple silicon), `G-Producer-{v}-x64.dmg` (Mac Intel) o `G-Producer-{v}.AppImage` (Linux). Comprueba el archivo con `SHA256SUMS.txt`.
2. Instálalo de la forma habitual (en Mac, arrastra la app a Aplicaciones; en Linux, haz ejecutable el AppImage y ejecútalo).
3. Instala ffmpeg si no lo tienes. La página muestra un aviso hasta que lo encuentra.
4. Abre **G-Producer**. Es una ventana normal con un icono en la bandeja (Abrir, Salir). Tus shows se guardan en tu carpeta de usuario. Al cerrar la ventana el programa sigue en la bandeja, así el inicio automático sigue funcionando; para salir usa el icono. En **Ajustes** puedes iniciarlo al arrancar la sesión, mantener el ordenador despierto y buscar actualizaciones: una versión nueva solo se descarga cuando haces clic, se comprueba con su SHA-256 y se instala cuando eliges *Cerrar e instalar*.

El programa de línea de comandos (`G-Producer-CLI-{v}-<sistema>`, un solo archivo, sin ventana) sirve para servidores y para programas que lanzan G-Producer; se describe en *La línea de comandos*. `g-producer doctor` imprime la versión de ffmpeg y una línea por cada filtro necesario.

### Avisos del primer arranque

El programa no tiene firma de pago. **Windows** puede mostrar «Windows protegió su PC»: elige *Más información* y luego *Ejecutar de todas formas*. **macOS**: el programa está firmado ad hoc; si dice que no se puede abrir, abre *Ajustes del Sistema → Privacidad y seguridad* y elige *Abrir igualmente*. **Linux**: si hace falta, `chmod +x g-producer`.

### Instalar ffmpeg

G-Producer usa ffmpeg como programa externo y no lo incluye. Se instala una sola vez:

- **Windows:** abre PowerShell y escribe `winget install Gyan.FFmpeg`; luego cierra G-Producer por completo (también desde el icono de la bandeja) y ábrelo de nuevo. O descomprime una versión para Windows (por ejemplo de gyan.dev o de las builds de BtbN) en una carpeta a tu elección y elige su carpeta `bin` en *Ajustes → General → ffmpeg*.
- **macOS:** `brew install ffmpeg`.
- **Linux:** `sudo apt install ffmpeg` (o el paquete de tu distribución).

Para comprobarlo, abre *Ajustes → General → ffmpeg* y pulsa **Probar**: muestra la versión y dónde está. Hace falta ffmpeg **4.3 o posterior**; una versión anterior a la 4.4 también funciona (el audio se suma de forma compatible, con el mismo resultado). Versiones probadas: 4.3.1 y 6.1.1 (pruebas automáticas), 9.1 (a mano, Windows). Si otro programa ha dejado una copia antigua de ffmpeg donde el sistema la encuentra primero, elige la correcta en el mismo sitio: no se desinstala nada.

## Cómo se construye una producción

Una **show** (en la página) enumera los **elementos** en el orden en que suenan. Cada elemento es un archivo de audio con un **tipo**:

| Tipo | Qué es | Qué ocurre |
|---|---|---|
| Opening + Bed | un archivo: una cabecera y luego su base | suena desde el principio; el **CUT OUT** es la marca donde entra el siguiente elemento (la voz); desde ahí el archivo sigue como base, más baja, bajo la voz |
| Vox | la voz, normalmente un archivo distinto en cada ejecución | entra en la marca; su inicio y su final se miden automáticamente (el silencio del principio y del final no cuenta) |
| Element | una pieza fija: jingle, cierre | entra cuando el elemento anterior cede el paso |
| Bed | música bajo las voces | empieza con la primera voz, más baja de lo normal, y hace fade-out cuando termina la última voz; puede repetirse si el archivo es más corto |
| Libre | una pieza que colocas tú | suena entera desde el instante elegido (*Empieza en*, o arrastra su barra en la línea de tiempo); no participa en los relevos y el resultado dura al menos hasta que termina. En un Element, *Adelanto / retraso* lo mueve respecto al punto en que pasa el anterior (los siguientes lo siguen); arrastrar la barra hace lo mismo |

### La regla que coloca los elementos

Cada elemento entra cuando el anterior cede el paso. Con los ajustes de partida, **el retardo del elemento k es la suma de los CUT OUT de los elementos que lo preceden**, y el archivo dura hasta el final del último elemento más 100 ms. La parte de un archivo que sigue después de su CUT OUT continúa sonando bajo el siguiente elemento: eso es el solapamiento.

> Ejemplo: una cabecera con base (CUT OUT a 5 s) y una voz de 10 s. La voz entra a los 5 s y el archivo dura 15,1 s. Añade un jingle de cierre con CUT OUT de 3 s: entra cuando termina la voz, a los 15 s, y el archivo dura 18,1 s.

### Bases y voces

Bajo una voz, una base baja el **nivel bajo la voz** (−12 dB para empezar; ajústalo de oído) en 0,3 s. Cuando termina la última voz, la base hace fade-out y el fundido **termina exactamente cuando termina la voz** (0,3 s por defecto). Una base nunca alarga el archivo.

### Slots: el archivo que cambia

Dale a un elemento un **nombre de slot** (por ejemplo `vox`) y su archivo se puede sustituir en cada ejecución del show, desde la página o con `--input vox=archivo.wav`. El archivo escrito en el show es el de partida. Un elemento sin ningún archivo es un slot que hay que rellenar al ejecutar.

## La página web

Se inicia con un doble clic en el programa, o con `g-producer serve --config config.json` para usar un archivo de configuración a tu elección. Solo escucha en tu propio ordenador. Se muestra en English, Italiano o Español (se abre en inglés y recuerda tu elección) con tema oscuro, claro o del sistema.

- **Shows** (a la izquierda): buscar, **Añadir**, **Duplicar**, **Eliminar**. Un show modificado y no guardado aparece como *sin guardar*.
- **Nuevo show…** (arriba a la izquierda): la creación guiada en tres pasos. Empieza con **Personalizado**, para que no te ate a un esquema; las otras salidas son sintonía con base y voz, sintonía voz y cierre, voz sobre base. Luego las partes: añádelas, muévelas y quítalas como quieras, y da a cada una un archivo (**Examinar…**, o arrastra archivos de tu ordenador sobre la parte; para sintonías y elementos que están en Zenon Media elige **ID de Zenon Media** y escribe el ID: la carpeta de Zenon Media se pide una sola vez). Examinar se abre en la última carpeta usada. Por último el archivo de salida: **Examinar…** te deja escribir un nombre nuevo (no hace falta un archivo existente) y eliges si debe empezar solo cuando se actualice el archivo de la voz. Crea un show ya guardado y funcionando; **Vacío** parte de una receta vacía.
- **Show**: nombre, id, ID de salida (opcional: algunos sistemas de emisión asignan uno), **cada cuánto se hace** (para la alarma, ver Alertas), **categoría** (ver abajo) y archivo de salida (**Examinar…** también permite escribir un nombre nuevo). Con Zenon Media activado, la salida puede ser un **ID de Zenon Media** en lugar de un archivo: el elemento ya debe existir, el WAV terminado sustituye su archivo y a su lado queda una copia del original (llamada por ejemplo `42.wav.bak-20261221-101500`, para que el archivo no la liste). Un elemento que no es WAV se rechaza y no se cambia nada.
- **Elementos**: para cada uno, el tipo, el archivo (**Examinar…** enumera las carpetas de tu ordenador), el nombre del slot, el **nivel** y, para las bases, el **nivel bajo la voz**, el CUT OUT y los puntos de la voz. Los elementos se mueven con las flechas.
- **Línea de tiempo**: dibujada a partir del plan real. Muestra cuándo entra cada elemento, la base bajo la voz y su fade, el inicio y el final medidos de la voz, y el silencio final. **Arrastra el final de una sintonía o de una apertura** para mover dónde entra el elemento siguiente (también funcionan las flechas, 0,1 s; con Mayús 1 s). Se actualiza mientras escribes; explica lo que falta cuando no se puede dibujar. Las líneas discontinuas marcan dónde empieza a sonar cada elemento. Con una base bajo la voz, la apertura suena a nivel pleno hasta su CUT OUT, y el resto continúa como base bajo la voz. Tras una Prueba o al escuchar, un cursor muestra la posición; haz clic en una pista para moverlo.
- **Forma de onda** (ábrela en un elemento): arrastra **CUT IN**, **MIX** y **CUT OUT** con el ratón. **Sugerir a partir del silencio** propone el inicio y el final del sonido con marcadores discontinuos y dos botones; no cambia nada hasta que hagas clic en uno.
- **Crear el archivo**: **Prueba** crea un archivo para escuchar en la página (no se guarda en la carpeta de salida); **Generar** escribe el archivo real; **Copiar comando para el descargador** copia la línea que un descargador puede ejecutar para el show guardado; **Guardar** conserval show. Prueba y Generar usan lo que ves, guardado o no.
- **Ayuda y acerca de** muestra la versión, el sistema y ffmpeg, y *Copiar información de soporte* (sin nombres de archivo ni ajustes).

**Cabezal.** En la línea de tiempo, haz clic donde quieras (o en la regla) para colocar el cabezal, luego pulsa **Espacio** para escuchar desde ahí y **Espacio** otra vez para parar. Si el show ha cambiado desde la última escucha, G-Producer la rehace antes. Mientras suena el cabezal se mueve y una línea de tiempo ampliada lo sigue.

**Panel.** El botón *Panel* (arriba de la lista) muestra cómo van los shows: cuántos hay, ejecuciones, porcentaje correctas, fallos, audio producido, ejecuciones por día en los últimos 14 días, una tabla por show (clic en el nombre para abrirlo) y los últimos fallos. Solo cuentan las ejecuciones reales (Generar, inicio automático, línea de comandos), no las pruebas; se guardan las últimas 200 de cada show. Cuando hay historial, la página se abre en el Panel.

### Categorías

Una categoría es un texto libre en un show: un tipo de producción, una emisora, lo que quieras. Se escribe en el campo **Categoría** del show (se sugieren las que ya están en uso). La lista agrupa los shows por categoría, con un punto de color y el número, y un menú sobre la lista filtra por una sola. En **Ajustes → Categorías** cada una tiene un color (automático y estable, o el que elijas), **Renombrar** (un nombre que ya existe une las dos) y **Eliminar** (pregunta adónde van sus shows: otra categoría o ninguna; un show nunca se elimina). Las categorías viajan con la copia de seguridad y nunca cambian el audio.

## Opciones de un show

Todas las opciones son opcionales. Sin ninguna, un show se comporta como la herramienta que sustituye. En la página están en **Opciones**.

| Opción | De partida | Qué hace |
|---|---|---|
| Nivel de la base bajo la voz (`underGainDb`) | −12 dB | cuánto más bajo suena una base mientras hay voz encima |
| Fade-out de la base (`fadeOutMs`) | 300 ms | duración del fundido; termina cuando termina la última voz |
| Bajada de la base (`duckRampMs`) | 300 ms | con qué rapidez baja la base cuando entra la voz |
| Silencio final (`endGapMs`) | 100 ms | silencio después del último elemento |
| Reproducir los elementos fijos desde su CUT IN (`applyCutIn`) | desactivado | empieza un archivo en su CUT IN en lugar de en su primera muestra |
| El siguiente elemento entra en el (`anchor`) | CUT OUT | con MIX, el siguiente elemento entra en el punto MIX y el anterior se detiene en su CUT OUT |
| Crossfade (`crossfadeMs`) | 0 | fundido entre dos elementos; la duración del archivo no cambia |
| Cola de la cabecera a pleno nivel (`duckHoldMs`) | 0 | la base de una cabecera con base se mantiene a pleno nivel bajo las primeras palabras este tiempo, luego baja; la duración no cambia |
| Fade-in de la voz tras la cabecera (`openingCrossfadeMs`) | 0 | la voz que sigue a una cabecera con base entra con un fundido de esta duración mientras la base baja; la duración no cambia |
| Picos (`guardClip`) | aviso | avisa por encima de −0,1 dBTP, limita a −0,1 dBFS, o no comprueba |
| Sonoridad (`loudnessTargetLufs`) | desactivada | normalización EBU R128 del montaje final en dos pasadas (típico: −23 LUFS, true peak −1 dBTP) |

## El archivo de configuración

Una show se guarda en un archivo de configuración JSON (la página lo escribe por ti; conserva una copia de la versión anterior). El más pequeño útil:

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

Las rutas relativas lo son respecto a la carpeta del archivo de configuración. Una configuración nunca contiene una contraseña o un token: un campo que parece un secreto se rechaza. Los tiempos están en milisegundos.

## La línea de comandos

```
g-producer run --config config.json --recipe evening-news --input vox=/audio/hoy.wav --out-dir /audio/out
g-producer run --job job.json --result result.json
g-producer test --config config.json --recipe evening-news
g-producer validate --config config.json
g-producer doctor
```

- `--recipe` acepta el id o el nombre del show; `--id` acepta el ID de salida. Un archivo suelto al final es el archivo del único slot del show.
- Un programa que sustituye sus propios marcadores antes de lanzar G-Producer (por ejemplo `{filepath}`) funciona sin cambios: los argumentos son texto simple y no interviene ninguna shell.
- **Códigos de salida**: 0 hecho · 10 un problema con la petición o con un archivo · 20 falló el montaje · 30 la máquina no puede hacerlo ahora (falta ffmpeg, carpeta no escribible, salida en uso) · 40 falló una fuente o una salida (adapter) · 50 detenido · 1 error interno. Cada fallo tiene además un código estable (`INPUT_MISSING`, …) en el archivo de resultado.

### Archivos de job y de resultado

Para los programas que lanzan G-Producer: `job.json` contiene el show, los archivos de entrada con su slot, la carpeta y el nombre de salida y la versión del contrato (1); `result.json` devuelve el estado, los archivos creados (con tamaño, SHA-256 y duración medida), el plan, los avisos y, si se midieron, el pico y la sonoridad. La descripción completa está en `docs/CLI-CONTRACT.md` en el repositorio.

## En una radio

Cómo instalarlo en el PC de una emisora, con un descargador u otro programa, o por sí solo.

### Instálalo una vez

Pon el programa en una carpeta propia y el archivo de shows a su lado (`config.json`). Los shows se hacen con la página: inícialos con `g-producer app --config <carpeta>/config.json` (o doble clic y usa el archivo que crea), añade los shows, indica su **archivo de salida** en la carpeta que lee tu sistema de emisión, escucha con **Prueba** y **Guarda**. Desde entonces los shows las usan por igual la página, la línea de comandos y el inicio automático.

Con la app de escritorio, un **acceso directo** puede abrirla sobre un archivo de shows: escribe como destino `G-Producer.exe /config=config.json` y pon la carpeta del archivo en *Iniciar en*. Un nombre sin carpeta se busca en esa carpeta, y si el archivo no está la app lo dice y no arranca. Sin `/config=` la app usa los shows de quien la ejecuta.

> **Consejo.** Usa rutas completas para los archivos que escribe el descargador y para la salida, y comprueba que el usuario que inicia G-Producer pueda leer los primeros y escribir la segunda.

### Iniciarlo desde un descargador u otro programa

Con la app instalada no hace falta nada más: abre el show, guárdalo y pulsa **Copiar comando para el descargador**. La línea arranca el mismo programa `G-Producer` sin ventana (también con la app abierta), con las rutas de este ordenador ya puestas y `{filepath}` donde el descargador pone el archivo nuevo. El elemento que lo recibe debe ser un **Archivo** (no un ID de Zenon Media). Pégala en el ordenador donde está instalado G-Producer.

Al terminar una descarga, haz que el descargador ejecute el comando de abajo. El descargador sustituye `{filepath}` por el archivo recién descargado (el nombre exacto de ese marcador depende del programa), y G-Producer lo pone en el slot de la voz y crea el archivo. El código de salida es 0 cuando el archivo está listo; un descargador que sepa detenerse ante un error se detendrá con cualquier otro número. Para los programas que quieren un archivo de resultado se usan los archivos de job y de resultado descritos arriba.

```
g-producer run --config <carpeta>/config.json --recipe news --input vox={filepath}
g-producer watch --config <carpeta>/config.json
```

### Que empiece por sí solo cuando se actualizan archivos

En la página abre el show y activa **Inicio automático**: ves los elementos del show, cada uno con un interruptor **Vigilar** (la voz ya está activada), y **Cambiar…** para elegir otro archivo. **Añadir archivos…** abre el selector con casillas para elegir muchos a la vez (útil para la carpeta de un descargador), y en la app también puedes soltar archivos sobre la tarjeta. Cada archivo puede ir a un slot y elige cuándo empieza: **en cuanto se actualiza un archivo**, **cuando se han actualizado todos**, o **cuando se ha actualizado un número de ellos**. Un archivo cuenta como actualizado cuando lleva unos segundos sin cambiar (5 por defecto), así que un archivo que aún se está copiando o descargando no inicia nada. Los archivos que ya están al arrancar tampoco inician nada. El segundo comando de arriba (`g-producer watch`) hace lo mismo sin ventana: úsalo en un PC de emisora. Vuelve a leer por sí solo el archivo de shows cuando cambia.

### Mantenerlo en marcha

El inicio automático funciona mientras G-Producer está abierto, o mientras se ejecuta `g-producer watch`. Para tenerlo siempre activo: en **Windows**, pon un acceso directo a `g-producer watch --config <carpeta>/config.json` en la carpeta de Inicio (Win+R, luego `shell:startup`), o crea una tarea en el Programador de tareas al iniciar sesión; para un PC sin nadie conectado usa un programa que lo convierta en servicio. En **Linux**, un servicio systemd con ese comando. En **macOS**, un elemento de inicio de sesión o un job de launchd. Los archivos de salida se escriben enteros y luego se renombran, así que un sistema de emisión nunca ve un archivo a medias.

### Zenon Media y otros sistemas de emisión

G-Producer funciona por sí solo, con cualquier sistema de emisión: eliges los archivos con **Examinar…** y escribe un WAV simple en una carpeta, que el sistema puede importar. **Zenon Media es opcional.** Si lo usas, define la carpeta de Zenon Media (la que contiene `Sounds`) en **Ajustes → General**; desde entonces cada elemento ofrece **ID de Zenon Media** junto a **Archivo**, y escribes el ID en lugar de elegir el archivo. La carpeta se cambia o se quita ahí cuando quieras; sin ella no se muestra nada de Zenon Media. Solo lee de ella. Junto al archivo encontrado la ficha muestra su duración. La ficha dice si el archivo se encontró. Una voz se mide sola como siempre; para una sintonía o un elemento fijo suena el archivo entero salvo que escribas un CUT OUT (o lo arrastres en la forma de onda). La regla que encuentra el archivo a partir del ID se comprobó en un archivo real. Los puntos guardados dentro de Zenon Media (y el nombre) se leen de su base de datos cuando la configuras: mira la sección siguiente.

### Leer los puntos de la base de datos de Zenon Media (opcional)

Con esto activado, G-Producer lee de la base de datos de Zenon Media el Cut In, el Cut Out y el Mix guardados para cada ID, y el nombre del elemento, y los usa en lugar de medir el archivo: una sintonía o un elemento fijo se solapa como en Zenon Media. El Mix de Zenon Media es la duración del solape antes del Cut Out; G-Producer lo convierte en el punto de mix (Cut Out menos Mix). Un elemento sin Cut Out guardado suena entero. Los puntos escritos en el show siempre ganan. Solo lee: una SELECT por elemento, nunca escribe nada.

1. **Pide un usuario nuevo de solo lectura.** Pide a quien se ocupa del servidor de Zenon Media que cree para G-Producer un usuario nuevo que solo pueda leer. No uses nunca el usuario de Zenon Media ni un administrador: G-Producer no debe poder cambiar nada. Dile lo que necesitas: el nombre o la dirección del servidor y el puerto (normalmente 1433), el nombre de la base de datos de Zenon Media, y un nombre de usuario con su contraseña. La contraseña pídela en persona o por teléfono, no por correo.
2. **Lo que tiene que hacer esa persona.** En SQL Server (por ejemplo con Management Studio, como administrador), con el nombre y la contraseña que elija. El servidor también debe aceptar inicios de sesión de SQL Server (modo mixto) y este ordenador debe poder llegar a su puerto:

```
CREATE LOGIN [g_producer_lectura] WITH PASSWORD = '<contraseña elegida por esa persona>';
USE [<la base de datos de Zenon Media>];
CREATE USER [g_producer_lectura] FOR LOGIN [g_producer_lectura];
ALTER ROLE [db_datareader] ADD MEMBER [g_producer_lectura];
```

3. **Configúralo en G-Producer.** En **Ajustes → General → Zenon Media** (aparece cuando la carpeta está definida) escribe servidor (su dirección numérica, como `192.168.x.y`, mejor que su nombre: un nombre que funciona en otro ordenador puede no ser conocido por este), puerto, base de datos (y la instancia, solo si el servidor tiene una), usuario y contraseña. Pulsa **Probar la conexión**: dice si se conectó o qué falla. Después activa **Leer los puntos de la base de datos de Zenon Media** y pulsa **Guardar**.
4. **Dónde va la contraseña.** Se guarda cifrada con el almacén de claves del ordenador, en un archivo junto a la configuración, no en el archivo de los shows: una copia de seguridad nunca la contiene; en otro ordenador hay que escribirla de nuevo. Para `g-producer watch` y las ejecuciones sin ventana define `G_PRODUCER_ZENON_DB_PASSWORD` en el entorno: se usa y nunca se escribe en un archivo.
5. **Comprueba con un elemento que conozcas.** Escribe su ID: debajo la ficha muestra el nombre y los puntos leídos de Zenon Media. Compáralos con lo que ves en Zenon Media.

Si algo falla, los mensajes lo dicen: «el servidor no responde» (dirección, puerto, cortafuegos, o este ordenador no llega al servidor), «no conoce ese nombre de servidor» (usa la dirección numérica), «rechazó el usuario o la contraseña», «no puede leer los elementos» (al usuario le falta el permiso de lectura). Si la base de datos está activada y no se alcanza, un montaje que usa un ID de Zenon Media se detiene con un error claro, en lugar de sonar distinto sin avisar. Se apaga en el mismo sitio y G-Producer vuelve a medir el archivo.

### Abrirlo desde otro ordenador (opcional)

G-Producer se puede abrir desde otros ordenadores de tu red local, en su navegador. Sirve cuando el programa funciona en el PC de la radio y trabajas desde tu mesa: la página, la línea de tiempo y la forma de onda son las mismas, y **el sonido de Test sale del ordenador que estás usando**, algo que una conexión remota al escritorio a menudo no transmite. Los archivos, las carpetas que exploras y el audio terminado se quedan en el ordenador donde funciona G-Producer.

1. En el ordenador donde funciona G-Producer abre **Ajustes → General → Acceso desde otros ordenadores**.
2. Elige una **contraseña** (al menos 8 caracteres), marca **Permitir el acceso desde otros ordenadores** y pulsa **Guardar**. El puerto es 4710 si no lo cambias. Las direcciones que debes usar aparecen debajo del botón.
3. En el otro ordenador abre una de esas direcciones en el navegador y escribe la contraseña. Tras unas 12 horas de uso la pide de nuevo.
4. Si la página no se abre, permite G-Producer (o el puerto) en el cortafuegos del PC de la radio. Windows lo pregunta la primera vez.
5. Las direcciones mostradas usan el nombre del ordenador y su dirección numérica: ambas funcionan desde cualquier ordenador de la red. El campo *Otro nombre que este ordenador ya tiene en tu red* **no** crea un nombre: solo le dice a G-Producer que acepte uno que tu red ya conoce (por ejemplo un alias hecho por quien gestiona el DNS, o una línea en el archivo `hosts` del otro ordenador). Si el nombre no existe, usa el nombre del ordenador o su dirección.

**Léelo primero.** Está pensado para una red local de confianza, nunca para internet: la página no cifra, así que la contraseña viaja en claro por la red, y quien la tenga puede leer las carpetas del PC de la radio y crear archivos de audio allí. Cinco contraseñas incorrectas bloquean esa dirección durante un minuto. Los ajustes solo se cambian desde el ordenador donde funciona G-Producer: desde otro ordenador solo puedes salir. Para cerrar el acceso, desmarca la casilla y guarda: todas las sesiones terminan al instante. Pueden usarlo varias personas, pero si dos guardan el mismo show a la vez queda el último guardado.

## Alertas

G-Producer puede avisarte cuando un montaje falla o no se ejecuta cuando debería. Funciona en la aplicación, en `g-producer serve` y en `g-producer watch`, el que conviene dejar encendido en un PC de emisora; cada ejecución de un show, desde la página, desde el inicio automático o desde la línea de comandos, queda registrada, así que también queda cubierto un descargador que llama a `g-producer run`.

### Cuándo se espera un show

En el show, **¿Cada cuánto se hace este show?** elige *Varias veces al día* (cada N horas), *Cada día*, *Cada semana* o *Cada N días*. Si no eliges nada no hay alarma para ese show. Un show se considera retrasado después de su período más un margen (una quinta parte del período, entre 30 minutos y 12 horas); un show recién configurado cuenta desde ese momento, no desde el pasado. La página dice el último montaje correcto y cuándo contará como retrasado. Se te avisa una vez, y de nuevo solo después de un montaje correcto.

### Adónde llegan las alertas

En **Ajustes → Alertas** elige qué quieres saber (un montaje falló, no se ejecutó cuando se esperaba, vuelve a funcionar) y tras cuántos fallos seguidos. Los canales: un aviso en este ordenador (solo la aplicación), **Telegram** (un token de bot y uno o más chat ID, cada uno con una nota) y **correo** (un servidor SMTP, un solo mensaje para todos, todos en Cco; con usuario la conexión debe ir cifrada). Cada mensaje empieza con `[G-Producer]`, o `[G-Producer · nombre]` si das nombre a la instalación, y cada canal tiene **Enviar prueba**. Un mensaje que no sale se reintenta enseguida, a los 10 segundos y a los 60, y de nuevo en la siguiente revisión si nunca llegó. Los tokens y las contraseñas se guardan cifrados con el llavero del ordenador; en otro ordenador hay que escribirlos de nuevo. Para `g-producer watch` y las ejecuciones sin ventana define en el entorno `G_PRODUCER_TELEGRAM_TOKEN` y `G_PRODUCER_SMTP_PASSWORD`: se usan y nunca se escriben en un archivo.

## Seguridad de los archivos

- El archivo se crea en una carpeta temporal privada **dentro de la carpeta de salida**, se comprueba y después se renombra. Si algo falla, no queda nada a medias y el archivo anterior no se toca.
- Una carpeta de salida que falta no se crea nunca.
- Dos ejecuciones sobre el mismo archivo de salida no pueden ir a la vez: la segunda termina con `OUTPUT_LOCKED`. Las ejecuciones sobre archivos distintos pueden ir en paralelo.
- Si un archivo cambia mientras el montaje está en curso, no se publica nada (`INPUT_CHANGED_DURING_RUN`) y se vuelve a intentar.
- Para detener una ejecución: Ctrl+C o SIGTERM, o crea el archivo indicado por `--cancel-file` (funciona también en Windows). Todo se limpia.
- La página solo es accesible desde tu ordenador y rechaza las peticiones de otros sitios.

## Límites y qué no se ha probado

- Se ha probado en **Linux** con ffmpeg 6.1.1 y con audio sintético, y con pruebas automáticas en Windows y macOS. El nivel de la base, los fades, el crossfade, el limitador y la sonoridad **no se han escuchado con material real** por el autor: escucha antes de fiarte.
- La detección del silencio se ha probado con tonos limpios, no con voz con ruido de fondo.
- La página se ha probado solo en Chromium en Linux.
- Todavía no se admite ningún sistema de emisión; el diseño para uno se describe en el repositorio.
- Un archivo libre de descargar no es necesariamente libre de emitir. Los derechos los compruebas tú.

## Problemas y soluciones

| Mensaje | Qué hacer |
|---|---|
| `FFMPEG_MISSING` | instala ffmpeg, o indica su ruta en la configuración (`"ffmpeg": { "path": "…" }`) o en `FFMPEG_PATH` |
| `FFMPEG_TOO_OLD` / una línea MISSING en `doctor` | hace falta ffmpeg 4.3 o posterior: instala uno actual y, si el sistema encuentra antes una copia más antigua (por ejemplo la de otro programa), elige la correcta en *Ajustes → General → ffmpeg* |
| `SLOT_MISSING` | indica el archivo de ese slot: `--input slot=archivo` o rellénalo en la página |
| `INPUT_NOT_AUDIO` | el archivo no es audio, está vacío o está en silencio |
| `OUTPUT_DIR_MISSING` / `OUTPUT_DIR_NOT_WRITABLE` | la carpeta de salida debe existir y poder escribirse; nunca se crea por ti |
| `OUTPUT_LOCKED` | otra ejecución está creando el mismo archivo; espera y vuelve a intentarlo |
| *El resultado llega a … dBTP* | el montaje suena demasiado fuerte: baja un nivel, o elige *Limitar* en Picos |
| La base suena demasiado fuerte o demasiado floja | cambia *Nivel de la base bajo la voz* y escucha con **Prueba** |
| La página no se abre | usa la dirección que imprime `serve`; la página solo escucha en tu propio ordenador |

## Privacidad y licencia

La página solo habla con el programa G-Producer de tu ordenador. No se envía nada a ninguna parte. La única dirección que puede abrir es la página de apoyo de OnAir Garage, cuando haces clic en el cuadro de la propina. G-Producer es software libre con licencia MIT.

Autor: Graziano Melzi · OnAir Garage · onairgarage.com · hello@onairgarage.com. Versión {v}.
