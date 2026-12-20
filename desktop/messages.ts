// The few texts the desktop shell itself shows (tray, notice, system dialogs). The page has its own, in web/i18n.

export type Lang = 'en' | 'it' | 'es';

export const MESSAGES: Record<Lang, Record<string, string>> = {
  en: {
    'tray.open': 'Open G-Producer',
    'tray.quit': 'Quit',
    'tray.tooltip': 'G-Producer',
    'notice.title': 'G-Producer is still running',
    'notice.body': 'It keeps watching your files from the tray. Use the tray icon to open it again or to quit.',
    'dlg.audio': 'Audio files',
    'dlg.json': 'Backup files',
    'dlg.all': 'All files',
    'start.error': 'G-Producer could not start: {error}',
  },
  it: {
    'tray.open': 'Apri G-Producer',
    'tray.quit': 'Esci',
    'tray.tooltip': 'G-Producer',
    'notice.title': 'G-Producer è ancora in funzione',
    'notice.body': 'Continua a osservare i tuoi file dall’icona nella barra. Usa l’icona per riaprirlo o per uscire.',
    'dlg.audio': 'File audio',
    'dlg.json': 'File di backup',
    'dlg.all': 'Tutti i file',
    'start.error': 'G-Producer non è riuscito ad avviarsi: {error}',
  },
  es: {
    'tray.open': 'Abrir G-Producer',
    'tray.quit': 'Salir',
    'tray.tooltip': 'G-Producer',
    'notice.title': 'G-Producer sigue en marcha',
    'notice.body': 'Sigue vigilando tus archivos desde la bandeja. Usa el icono para abrirlo de nuevo o para salir.',
    'dlg.audio': 'Archivos de audio',
    'dlg.json': 'Archivos de copia de seguridad',
    'dlg.all': 'Todos los archivos',
    'start.error': 'G-Producer no pudo iniciarse: {error}',
  },
};

export function say(lang: Lang, key: string, params: Record<string, string> = {}): string {
  const text = MESSAGES[lang][key] ?? MESSAGES.en[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (_, name: string) => params[name] ?? `{${name}}`);
}

export const AUDIO_EXTENSIONS = ['wav', 'wave', 'mp3', 'flac', 'aif', 'aiff', 'ogg', 'opus', 'm4a', 'aac', 'wma'];
