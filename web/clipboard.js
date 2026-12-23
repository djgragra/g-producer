// Copy a text. A page opened from another computer over plain http has no clipboard API (it needs a secure context), so
// there the old selection-and-copy way is used. Returns false when nothing could be copied.

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.className = 'copy-helper';
    // inside an open dialog the helper must live in it, or it cannot take the focus
    const host = document.querySelector('dialog[open]') ?? document.body;
    host.append(area);
    area.select();
    let done = false;
    try {
      done = document.execCommand('copy');
    } catch {
      done = false;
    }
    area.remove();
    return done;
  }
}
