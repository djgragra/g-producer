// The login page of the network access (D-089). It is served to other computers before they have a session, so it carries its
// own few texts (en/it/es by the browser's language) and nothing else.
(() => {
  const TEXTS = {
    en: { help: 'Enter the password set on the computer where G-Producer runs.', label: 'Password', go: 'Log in', wrong: 'Wrong password.', locked: 'Too many attempts. Wait {s} seconds.', off: 'Network access is switched off.', fail: 'Could not log in.' },
    it: { help: 'Scrivi la password impostata sul computer dove gira G-Producer.', label: 'Password', go: 'Accedi', wrong: 'Password sbagliata.', locked: 'Troppi tentativi. Aspetta {s} secondi.', off: "L'accesso dalla rete è spento.", fail: 'Accesso non riuscito.' },
    es: { help: 'Escribe la contraseña definida en el ordenador donde funciona G-Producer.', label: 'Contraseña', go: 'Entrar', wrong: 'Contraseña incorrecta.', locked: 'Demasiados intentos. Espera {s} segundos.', off: 'El acceso desde la red está desactivado.', fail: 'No se pudo entrar.' },
  };
  const code = (navigator.language || 'en').slice(0, 2).toLowerCase();
  const lang = code in TEXTS ? code : 'en';
  const T = TEXTS[lang];
  document.documentElement.lang = lang;
  const $ = (id) => document.getElementById(id);
  $('login-help').textContent = T.help;
  $('login-label').textContent = T.label;
  $('login-submit').textContent = T.go;
  $('login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const error = $('login-error');
    error.textContent = '';
    $('login-submit').disabled = true;
    try {
      const response = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-G-Producer': '1' },
        body: JSON.stringify({ password: $('login-password').value }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok) return void (location.href = '/');
      const info = data?.error ?? {};
      error.textContent = info.code === 'AUTH_LOCKED' ? T.locked.replace('{s}', String(info.params?.seconds ?? 60)) : info.code === 'AUTH_FAILED' ? T.wrong : T.fail;
      $('login-password').select();
    } catch {
      error.textContent = T.fail;
    } finally {
      $('login-submit').disabled = false;
    }
  });
  $('login-password').focus();
})();
