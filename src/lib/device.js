// Which device made a ledger entry: a random id kept in localStorage + a readable label.

function detectLabel(ua) {
  const os = /Android/i.test(ua) ? 'Android'
    : /iPhone|iPad/i.test(ua) ? 'iOS'
    : /Windows/i.test(ua) ? 'Windows'
    : /Mac OS/i.test(ua) ? 'Mac'
    : /Linux/i.test(ua) ? 'Linux'
    : 'Device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
  return [os, browser].filter(Boolean).join(' · ');
}

let cached = null;
export function getDevice() {
  if (cached) return cached;
  let id = 'dev-unknown';
  try {
    id = localStorage.getItem('kt-device-id');
    if (!id) {
      id = `dev-${Math.random().toString(36).slice(2, 8)}`;
      localStorage.setItem('kt-device-id', id);
    }
  } catch {
    /* storage blocked — still works, just without a stable id */
  }
  cached = { id, label: typeof navigator === 'undefined' ? 'Device' : detectLabel(navigator.userAgent) };
  return cached;
}
