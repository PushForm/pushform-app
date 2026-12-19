// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright 2026 PushForm contributors
import { useEffect } from 'react';
import { create } from 'zustand';
import { messages } from './messages';

const languages = { en: 'English', es: 'Español', fr: 'Français' };
type Language = keyof typeof languages;
const preference = 'pushform.language';

export function resolveLanguage(saved: string | null, preferred: readonly string[]): Language {
  if (saved && Object.hasOwn(languages, saved)) return saved as Language;
  for (const locale of preferred) {
    const code = locale.toLowerCase().split('-')[0];
    if (code && Object.hasOwn(languages, code)) return code as Language;
  }
  return 'en';
}

function initialLanguage(): Language {
  let saved = null;
  try { saved = localStorage.getItem(preference); } catch { /* Storage may be disabled. */ }
  return resolveLanguage(saved, typeof navigator === 'undefined' ? [] : navigator.languages ?? [navigator.language]);
}

// English is the source text and fallback for unlisted commands, including extensions.
export function translator(language: Language) {
  return (source: string): string => language === 'en' ? source : messages.get(source)?.[language] ?? source;
}

const useLanguage = create<{ language: Language; translate: ReturnType<typeof translator> }>(() => {
  const language = initialLanguage();
  return { language, translate: translator(language) };
});

export function useLocale() {
  return useLanguage(state => state.language);
}

export function useTranslate() {
  return useLanguage(state => state.translate);
}

export function LanguagePicker() {
  const { language, translate } = useLanguage();
  useEffect(() => { document.documentElement.lang = language; }, [language]);
  return <select className="pf-language" aria-label={translate('Language')} value={language}
    onChange={event => {
      const next = resolveLanguage(event.currentTarget.value, []);
      useLanguage.setState({ language: next, translate: translator(next) });
      try { localStorage.setItem(preference, next); } catch { /* Keep the in-memory preference. */ }
    }}>
    {Object.entries(languages).map(([code, name]) => <option key={code} value={code} lang={code}>{name}</option>)}
  </select>;
}
