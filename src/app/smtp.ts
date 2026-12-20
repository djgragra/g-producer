// Sends the alert e-mail with nodemailer (the same library as the other OnAir Garage apps): one message, every recipient in Bcc,
// optional login. With a user name the connection must be encrypted: the password never travels in clear text.
// Timeouts: connection 15 s, greeting 15 s, socket 20 s.

import { createTransport } from 'nodemailer';

export interface SmtpOptions {
  host: string;
  port: number;
  /** true = TLS from the start (usually port 465); false = STARTTLS when the server offers it. */
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  allowSelfSigned: boolean;
  /** Tests only. */
  timeouts?: { connectMs: number; greetingMs: number; socketMs: number };
}

export interface Mail {
  recipients: string[];
  subject: string;
  text: string;
}

/** Sends one message to every recipient (all in Bcc). Throws with a plain reason; if only some recipients were refused it says which. */
export async function sendMail(options: SmtpOptions, mail: Mail): Promise<void> {
  const t = options.timeouts ?? { connectMs: 15_000, greetingMs: 15_000, socketMs: 20_000 };
  const transporter = createTransport({
    host: options.host,
    port: options.port,
    secure: options.secure,
    requireTLS: !options.secure && options.user !== '', // never send the password in clear text
    auth: options.user ? { user: options.user, pass: options.pass } : undefined,
    tls: { rejectUnauthorized: !options.allowSelfSigned },
    name: 'localhost', // the name given in EHLO: never the name of this computer
    connectionTimeout: t.connectMs,
    greetingTimeout: t.greetingMs,
    socketTimeout: t.socketMs,
  });
  try {
    // `to` is never the sender, or the sender's own mailbox would get a copy of every alert
    const info = await transporter.sendMail({ from: options.from, to: 'undisclosed-recipients:;', bcc: mail.recipients, subject: mail.subject, text: mail.text });
    const refused = ((info.rejected ?? []) as unknown[]).map((r) => (typeof r === 'string' ? r : String((r as { address?: string }).address ?? r)));
    if (refused.length > 0 && refused.length >= mail.recipients.length) throw new Error(`No recipient was accepted: ${refused.join(' | ')}`);
    if (refused.length > 0) throw new Error(`Some recipients were refused: ${refused.join(' | ')}`);
  } catch (error) {
    // with a login the connection must be encrypted: when the server does not speak TLS on this port, say what to check
    const reason = error instanceof Error ? error.message : String(error);
    if (options.user && !options.secure && /wrong version number|STARTTLS|ssl3_get_record/i.test(reason)) {
      throw new Error('The server does not offer an encrypted connection on this port: the password is not sent without it (check the port and "TLS from the start")', { cause: error });
    }
    throw error;
  } finally {
    transporter.close();
  }
}
