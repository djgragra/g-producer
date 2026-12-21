// Error categories, exit codes and stable error codes (docs/CLI-CONTRACT.md section 5).

export type Category =
  | 'input-error'
  | 'render-error'
  | 'environment-error'
  | 'adapter-error'
  | 'interrupted'
  | 'internal-error';

export type Status = 'ok' | Category;

export const EXIT_CODES: Readonly<Record<Status, number>> = {
  ok: 0,
  'input-error': 10,
  'render-error': 20,
  'environment-error': 30,
  'adapter-error': 40,
  interrupted: 50,
  'internal-error': 1,
};

const CATEGORY_OF = {
  JOB_INVALID: 'input-error',
  JOB_CONTRACT_UNSUPPORTED: 'input-error',
  CONFIG_INVALID: 'input-error',
  RECIPE_NOT_FOUND: 'input-error',
  RECIPE_AMBIGUOUS: 'input-error',
  SLOT_UNKNOWN: 'input-error',
  SLOT_MISSING: 'input-error',
  INPUT_MISSING: 'input-error',
  INPUT_UNREADABLE: 'input-error',
  INPUT_NOT_AUDIO: 'input-error',
  OUTPUT_NAME_INVALID: 'input-error',
  OUTPUT_ITEM_NOT_FOUND: 'input-error',
  OUTPUT_ITEM_FORMAT: 'input-error',
  OUTPUT_ITEM_SOURCE_MISSING: 'environment-error',
  INPUT_CHANGED_DURING_RUN: 'input-error',
  RENDER_FFMPEG_FAILED: 'render-error',
  RENDER_TIMEOUT: 'render-error',
  RENDER_OUTPUT_INVALID: 'render-error',
  FFMPEG_MISSING: 'environment-error',
  FFMPEG_TOO_OLD: 'environment-error',
  OUTPUT_DIR_MISSING: 'environment-error',
  OUTPUT_DIR_NOT_WRITABLE: 'environment-error',
  DISK_FULL: 'environment-error',
  OUTPUT_LOCKED: 'environment-error',
  SOURCE_ADAPTER_FAILED: 'adapter-error',
  SINK_FAILED: 'adapter-error',
  INTERRUPTED: 'interrupted',
  INTERNAL: 'internal-error',
} as const satisfies Record<string, Category>;

export type ErrorCode = keyof typeof CATEGORY_OF;
export const ERROR_CODES = Object.keys(CATEGORY_OF) as ErrorCode[];

const RETRYABLE: ReadonlySet<ErrorCode> = new Set<ErrorCode>([
  'INPUT_CHANGED_DURING_RUN',
  'RENDER_TIMEOUT',
  'OUTPUT_LOCKED',
  'INTERRUPTED',
  'DISK_FULL',
]);

export function categoryOf(code: ErrorCode): Category {
  return CATEGORY_OF[code];
}

export class ProducerError extends Error {
  readonly code: ErrorCode;
  readonly params: Record<string, unknown>;
  constructor(code: ErrorCode, message: string, params: Record<string, unknown> = {}) {
    super(message);
    this.name = 'ProducerError';
    this.code = code;
    this.params = params;
  }
  get category(): Category {
    return categoryOf(this.code);
  }
  get retryable(): boolean {
    return RETRYABLE.has(this.code);
  }
}
