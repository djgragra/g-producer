// garage-common: alert-texts 1
// One text builder (subject + body) shared by email, Telegram and the desktop notice. English, Italian and Spanish have the
// same keys (a test checks it). Only the app's own name goes in the prefix; no path, no station name, no secret.

export type Lang = 'en' | 'it' | 'es';

export interface AlertFacts {
  kind: 'failed' | 'overdue' | 'recovered' | 'test';
  show: string;
  /** failed: how many runs in a row, and why. */
  failures?: number;
  reason?: string;
  /** overdue: how long since the last good run (or since the show was expected), in whole hours, and the expectation. */
  hours?: number;
  never?: boolean;
  every?: { every: number; unit: 'hours' | 'days' | 'weeks' };
}

type Texts = Record<string, string>;

const TEXTS: Record<Lang, Texts> = {
  en: {
    'failed.subject': 'Montage failed: {show}',
    'failed.body': 'The montage "{show}" failed {failures} time(s) in a row.\nLast reason: {reason}',
    'overdue.subject': 'Montage not run: {show}',
    'overdue.body': 'The montage "{show}" was expected {every} and has not run for {since}.',
    'overdue.bodyNever': 'The montage "{show}" was expected {every} and has not run since it was set up.',
    'overdue.since': '{hours} hours',
    'recovered.subject': 'Montage back to normal: {show}',
    'recovered.body': 'The montage "{show}" worked again.',
    'test.subject': 'Test message',
    'test.body': 'If you can read this, the alerts of G-Producer reach you through this channel.',
    'every.hours': 'every {n} hour(s)',
    'every.days': 'every {n} day(s)',
    'every.weeks': 'every {n} week(s)',
    'unknown': 'unknown',
  },
  it: {
    'failed.subject': 'Montaggio fallito: {show}',
    'failed.body': 'Il montaggio "{show}" è fallito {failures} volta/e di fila.\nUltimo motivo: {reason}',
    'overdue.subject': 'Montaggio non eseguito: {show}',
    'overdue.body': 'Il montaggio "{show}" era previsto {every} e non viene eseguito da {since}.',
    'overdue.bodyNever': 'Il montaggio "{show}" era previsto {every} e non è mai stato eseguito da quando è stato impostato.',
    'overdue.since': '{hours} ore',
    'recovered.subject': 'Montaggio di nuovo regolare: {show}',
    'recovered.body': 'Il montaggio "{show}" è tornato a funzionare.',
    'test.subject': 'Messaggio di prova',
    'test.body': 'Se leggi questo, gli avvisi di G-Producer ti arrivano da questo canale.',
    'every.hours': 'ogni {n} ora/e',
    'every.days': 'ogni {n} giorno/i',
    'every.weeks': 'ogni {n} settimana/e',
    'unknown': 'sconosciuto',
  },
  es: {
    'failed.subject': 'Montaje fallido: {show}',
    'failed.body': 'El montaje "{show}" falló {failures} vez/veces seguidas.\nÚltimo motivo: {reason}',
    'overdue.subject': 'Montaje no ejecutado: {show}',
    'overdue.body': 'El montaje "{show}" estaba previsto {every} y no se ejecuta desde hace {since}.',
    'overdue.bodyNever': 'El montaje "{show}" estaba previsto {every} y no se ha ejecutado desde que se configuró.',
    'overdue.since': '{hours} horas',
    'recovered.subject': 'Montaje de nuevo normal: {show}',
    'recovered.body': 'El montaje "{show}" volvió a funcionar.',
    'test.subject': 'Mensaje de prueba',
    'test.body': 'Si lees esto, las alertas de G-Producer te llegan por este canal.',
    'every.hours': 'cada {n} hora(s)',
    'every.days': 'cada {n} día(s)',
    'every.weeks': 'cada {n} semana(s)',
    'unknown': 'desconocido',
  },
};

export const ALERT_TEXT_KEYS = Object.keys(TEXTS.en);
export const alertTexts = (lang: Lang): Texts => TEXTS[lang];

const fill = (text: string, params: Record<string, string | number>): string => text.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? `{${k}}`));

/** The prefix of every message: the bot or the mailbox may be shared with other programs. */
export const prefix = (installation: string): string => (installation.trim() ? `[G-Producer · ${installation.trim()}]` : '[G-Producer]');

export function buildAlert(lang: Lang, facts: AlertFacts, installation = ''): { subject: string; body: string } {
  const x = TEXTS[lang];
  const get = (k: string): string => x[k] ?? TEXTS.en[k] ?? k;
  const show = facts.show;
  let subject: string;
  let body: string;
  if (facts.kind === 'failed') {
    subject = fill(get('failed.subject'), { show });
    body = fill(get('failed.body'), { show, failures: facts.failures ?? 1, reason: facts.reason || get('unknown') });
  } else if (facts.kind === 'overdue') {
    const every = facts.every ? fill(get(`every.${facts.every.unit}`), { n: facts.every.every }) : '';
    subject = fill(get('overdue.subject'), { show });
    body = facts.never
      ? fill(get('overdue.bodyNever'), { show, every })
      : fill(get('overdue.body'), { show, every, since: fill(get('overdue.since'), { hours: facts.hours ?? 0 }) });
  } else if (facts.kind === 'recovered') {
    subject = fill(get('recovered.subject'), { show });
    body = fill(get('recovered.body'), { show });
  } else {
    subject = get('test.subject');
    body = get('test.body');
  }
  return { subject: `${prefix(installation)} ${subject}`, body };
}
