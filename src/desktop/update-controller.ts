// The guided update as one small state machine (the hub's common features, "Guided update"): check, download with
// progress, verify, then "Close and install". It holds no Electron code: the shell gives it a fetch function, a folder and the
// settings, and does the last step (starting the installer) itself. Nothing is ever downloaded or installed without a click.

import { bannerState, checkForUpdate, downloadInstaller, installPlan, makeSafetyCopy, remindLaterState, skipVersionState, sweepPartials } from './updater.ts';
import type { UpdateChoice, UpdateInfo } from './updater.ts';

export type UpdatePhase = 'idle' | 'available' | 'downloading' | 'ready' | 'error';

export interface UpdateState {
  phase: UpdatePhase;
  current: string;
  latest?: string;
  notes?: string;
  pageUrl?: string;
  hasInstaller: boolean;
  /** the notice at the top of the window (hidden by "remind me later" and "skip this version") */
  banner: boolean;
  progress?: { received: number; total: number };
  error?: string;
  lastCheck: { at: number; ok: boolean; error?: string } | null;
}

export type InstallAnswer =
  | { ok: true; plan: ReturnType<typeof installPlan>; safetyCopy: string | null }
  | { ok: false; reason: 'not-ready' | 'busy' | 'confirm' };

export interface UpdateHost {
  current: string;
  fetchFn: (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<Response>;
  downloadDir: string;
  /** the recipes file, copied before an install */
  settingsFile: string;
  backupDir: string;
  platform?: string;
  now?: () => number;
  language?: () => string;
  getChoice: () => UpdateChoice;
  setChoice: (choice: UpdateChoice) => void;
  getLastCheck: () => UpdateState['lastCheck'];
  setLastCheck: (check: NonNullable<UpdateState['lastCheck']>) => void;
  /** a run is working now: the update is refused until it has finished */
  busy: () => boolean;
  /** something watches files by itself: the update asks first, because that stops until the app is open again */
  watching: () => boolean;
  onState: (state: UpdateState) => void;
  pageUrl: (lang: string) => string;
}

export class UpdateController {
  private readonly host: UpdateHost;
  private info: UpdateInfo | null = null;
  private phase: UpdatePhase = 'idle';
  private progress: { received: number; total: number } | undefined;
  private error: string | undefined;
  private file: string | null = null;
  private abort: AbortController | null = null;

  constructor(host: UpdateHost) {
    this.host = host;
  }

  state(): UpdateState {
    const now = this.host.now?.() ?? Date.now();
    const available = this.info?.ok === true && this.info.available === true;
    return {
      phase: this.phase,
      current: this.host.current,
      ...(available && this.info?.latest ? { latest: this.info.latest } : {}),
      ...(available && this.info?.notes ? { notes: this.info.notes } : {}),
      ...(available ? { pageUrl: this.host.pageUrl(this.host.language?.() ?? 'en') } : {}),
      hasInstaller: Boolean(this.info?.installer && this.info?.sumsUrl),
      banner: available && bannerState(this.info, this.host.getChoice(), now) === 'show',
      ...(this.progress ? { progress: this.progress } : {}),
      ...(this.error ? { error: this.error } : {}),
      lastCheck: this.host.getLastCheck(),
    };
  }

  private emit(): void {
    this.host.onState(this.state());
  }

  /** A check (at start, every day, or "Check now"). Never starts a download. */
  async check(): Promise<UpdateState> {
    if (this.phase === 'downloading') return this.state();
    sweepPartials(this.host.downloadDir);
    const info = await checkForUpdate({ current: this.host.current, fetchFn: this.host.fetchFn });
    this.info = info;
    this.host.setLastCheck({ at: this.host.now?.() ?? Date.now(), ok: info.ok, ...(info.ok ? {} : { error: info.error ?? 'failed' }) });
    this.error = undefined;
    this.file = null;
    this.progress = undefined;
    this.phase = info.ok && info.available ? 'available' : 'idle';
    this.emit();
    return this.state();
  }

  async download(): Promise<UpdateState> {
    if (this.phase === 'downloading' || !this.info?.ok || !this.info.available) return this.state();
    this.phase = 'downloading';
    this.error = undefined;
    this.progress = { received: 0, total: this.info.installer?.size ?? 0 };
    this.abort = new AbortController();
    this.emit();
    try {
      this.file = await downloadInstaller({
        info: this.info,
        dir: this.host.downloadDir,
        fetchFn: this.host.fetchFn,
        current: this.host.current,
        signal: this.abort.signal,
        onProgress: (received, total) => {
          this.progress = { received, total };
          this.emit();
        },
      });
      this.phase = 'ready';
    } catch (error) {
      this.file = null;
      if ((error as { cancelled?: boolean }).cancelled) {
        this.phase = 'available';
        this.progress = undefined;
      } else {
        this.phase = 'error';
        this.error = (error as Error).message;
      }
    } finally {
      this.abort = null;
    }
    this.emit();
    return this.state();
  }

  cancel(): void {
    this.abort?.abort();
  }

  remindLater(): UpdateState {
    this.host.setChoice(remindLaterState(this.host.getChoice(), this.host.now?.() ?? Date.now()));
    this.emit();
    return this.state();
  }

  skip(): UpdateState {
    if (this.info?.latest) this.host.setChoice(skipVersionState(this.host.getChoice(), this.info.latest));
    this.emit();
    return this.state();
  }

  /**
   * "Close and install": refused while a run is working, asks first when files are being watched, and keeps a safety copy of
   * the recipes. The shell then does what the plan says (start the installer and quit, open the image, show the file).
   */
  install(confirmed = false): InstallAnswer {
    if (this.phase !== 'ready' || !this.file) return { ok: false, reason: 'not-ready' };
    if (this.host.busy()) return { ok: false, reason: 'busy' };
    if (this.host.watching() && !confirmed) return { ok: false, reason: 'confirm' };
    const safetyCopy = makeSafetyCopy({ file: this.host.settingsFile, dir: this.host.backupDir, version: this.host.current });
    return { ok: true, plan: installPlan(this.host.platform ?? process.platform, this.file), safetyCopy };
  }
}
