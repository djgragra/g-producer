// The few texts the desktop shell itself shows (tray, notice, system dialogs). The page has its own, in web/i18n.

export type Lang = 'en' | 'it' | 'es';

export const MESSAGES: Record<Lang, Record<string, string>> = {
  en: {
    'tray.open': 'Open G-Producer',
    'tray.quit': 'Quit',
    'tray.tooltip': 'G-Producer',
    'notice.title': 'G-Producer is still running in the system tray.',
    'notice.body': 'The icon is in the notification area (bottom right on Windows, top right on a Mac).\n\n• Click the icon → open the window again\n• Right-click the icon → Quit → close it completely\n\nIt keeps watching your files and making your shows while the window is closed.',
    'notice.dontShow': 'Don’t show this message again',
    'dlg.audio': 'Audio files',
    'dlg.json': 'Backup files',
    'dlg.all': 'All files',
    'start.error': 'G-Producer could not start: {error}',
  },
  it: {
    'tray.open': 'Apri G-Producer',
    'tray.quit': 'Esci',
    'tray.tooltip': 'G-Producer',
    'notice.title': 'G-Producer è ancora in esecuzione nella system tray.',
    'notice.body': 'L’icona è nell’area di notifica (in basso a destra su Windows, in alto a destra su Mac).\n\n• Clic sull’icona → riapri la finestra\n• Clic destro sull’icona → Esci → chiudi del tutto\n\nContinua a osservare i tuoi file e a fare i tuoi show anche a finestra chiusa.',
    'notice.dontShow': 'Non mostrare più questo messaggio',
    'dlg.audio': 'File audio',
    'dlg.json': 'File di backup',
    'dlg.all': 'Tutti i file',
    'start.error': 'G-Producer non è riuscito ad avviarsi: {error}',
  },
  es: {
    'tray.open': 'Abrir G-Producer',
    'tray.quit': 'Salir',
    'tray.tooltip': 'G-Producer',
    'notice.title': 'G-Producer sigue en ejecución en la bandeja del sistema.',
    'notice.body': 'El icono está en el área de notificación (abajo a la derecha en Windows, arriba a la derecha en Mac).\n\n• Clic en el icono → abre la ventana de nuevo\n• Clic derecho en el icono → Salir → cerrar del todo\n\nSigue vigilando tus archivos y haciendo tus shows con la ventana cerrada.',
    'notice.dontShow': 'No volver a mostrar este mensaje',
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
