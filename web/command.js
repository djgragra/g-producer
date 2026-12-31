// The line a downloader runs when a file is ready: G-Producer's own `run` command for one saved show, with `{filepath}` where
// the downloader puts the file it has just saved.

export const FILE_PLACEHOLDER = '{filepath}';

function quote(value, shell) {
  if (shell === 'cmd') return /^[A-Za-z0-9_.\-\\:/]+$/.test(value) ? value : `"${value}"`;
  if (/^[A-Za-z0-9_.\-/]+$/.test(value)) return value;
  return shell === 'powershell' ? `'${value.replaceAll("'", "''")}'` : `'${value.replaceAll("'", "'\\''")}'`;
}

/**
 * program: the words that start G-Producer; slots: the names of the files that change at every run (the first one receives the
 * downloader's file, any other is left to be filled in by hand).
 */
export function runCommand({ program, config, recipe, slots }, shell) {
  const words = [...program, 'run', '--config', config, '--recipe', recipe].map((word) => quote(word, shell));
  slots.forEach((slot, i) => words.push('--input', `${slot}="${i === 0 ? FILE_PLACEHOLDER : `<file ${i + 1}>`}"`));
  return (shell === 'powershell' ? '& ' : '') + words.join(' ');
}
