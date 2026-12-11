// Tiny translation helper. Texts live in /locales/<lang>.json.
// SPDX-License-Identifier: AGPL-3.0-only

let strings = {};
let current = 'es';

export async function loadLocale(locale) {
  const res = await fetch(`locales/${locale}.json`);
  strings = await res.json();
  current = locale;
  document.documentElement.lang = locale;
  localStorage.setItem('citysignal-locale', locale);
}

export function locale() {
  return current;
}

/** Picks the saved language, then the browser language, then the instance default. */
export function initialLocale(available, fallback) {
  const saved = localStorage.getItem('citysignal-locale');
  if (saved && available.includes(saved)) return saved;
  const browser = (navigator.language || '').slice(0, 2).toLowerCase();
  return available.includes(browser) ? browser : fallback;
}

/** t('zone.reports', { n: 3 }) -> looks up "zone.reports" and fills {n}. */
export function t(key, vars = {}) {
  const value = key.split('.').reduce((obj, part) => (obj == null ? obj : obj[part]), strings);
  if (typeof value !== 'string') return key;
  return value.replace(/\{(\w+)\}/g, (_, name) => (vars[name] ?? `{${name}}`));
}

/** For texts stored in config as { es: '...', en: '...' }. */
export function pick(textByLocale) {
  if (!textByLocale) return '';
  return textByLocale[current] || Object.values(textByLocale)[0] || '';
}

export function formatDate(ms, timeZone, withTime = false) {
  const options = { day: 'numeric', month: 'long', timeZone };
  if (withTime) Object.assign(options, { hour: 'numeric', minute: '2-digit' });
  return new Intl.DateTimeFormat(current, options).format(new Date(ms));
}

export function timeAgo(ms, now = Date.now()) {
  const minutes = Math.round((now - ms) / 60000);
  const rtf = new Intl.RelativeTimeFormat(current, { numeric: 'auto' });
  if (minutes < 60) return rtf.format(-minutes, 'minute');
  const hours = Math.round(minutes / 60);
  if (hours < 48) return rtf.format(-hours, 'hour');
  return rtf.format(-Math.round(hours / 24), 'day');
}
