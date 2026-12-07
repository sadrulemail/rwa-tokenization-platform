"use client";

import { createContext, Fragment, type ReactNode, useContext, useEffect, useMemo, useSyncExternalStore } from "react";

import { formatLanguage, type Lang, setFormatLanguage } from "./format";
import { bn, en, interpolate, type MessageKey } from "./messages";

const STORAGE_KEY = "rwa.lang";
const DICTIONARIES = { en, bn } as const;

type I18n = {
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
  /** Text for a key built at runtime (for example "tier.2"), or `fallback` when there is none. */
  tx: (key: string, fallback: string, vars?: Record<string, string | number>) => string;
};

const I18nContext = createContext<I18n | null>(null);

// The language lives in localStorage; other tabs follow through the storage event.
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

const readLang = (): Lang => (window.localStorage.getItem(STORAGE_KEY) === "bn" ? "bn" : "en");
const serverLang = (): Lang => "en";

function setLang(next: Lang) {
  window.localStorage.setItem(STORAGE_KEY, next);
  for (const listener of listeners) listener();
}

/**
 * English or Bangla for the investor pages. The choice is kept in the browser. The subtree is
 * remounted on a change so components that only call the formatters re-render in the new language.
 */
export function I18nProvider({ children }: { children: ReactNode }) {
  const lang = useSyncExternalStore(subscribe, readLang, serverLang);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  // Formatters read the language from module state; set it before the children render.
  setFormatLanguage(lang);

  const value = useMemo<I18n>(() => {
    const dictionary: Record<string, string> = DICTIONARIES[lang];
    return {
      lang,
      setLang,
      t: (key, vars) => interpolate(dictionary[key] ?? en[key], vars),
      tx: (key, fallback, vars) => interpolate(dictionary[key] ?? fallback, vars),
    };
  }, [lang]);

  return (
    <I18nContext.Provider value={value}>
      <Fragment key={lang}>{children}</Fragment>
    </I18nContext.Provider>
  );
}

/** Text in the current UI language for code outside components, such as toasts and error messages. */
export function translate(key: MessageKey, vars?: Record<string, string | number>): string {
  const dictionary: Record<string, string> = DICTIONARIES[formatLanguage()];
  return interpolate(dictionary[key] ?? en[key], vars);
}

/** Like `translate`, for a key built at runtime, with a fallback when there is none. */
export function translateDynamic(key: string, fallback: string, vars?: Record<string, string | number>): string {
  const dictionary: Record<string, string> = DICTIONARIES[formatLanguage()];
  return interpolate(dictionary[key] ?? fallback, vars);
}

export function useI18n(): I18n {
  const context = useContext(I18nContext);
  if (!context) throw new Error("useI18n must be used inside I18nProvider");
  return context;
}
