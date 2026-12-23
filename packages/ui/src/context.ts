import { createContext, useContext, useMemo } from 'react';
import type { Picture } from './media.js';
import { formatDate, formatMoney, formatNumber, formatTime, inLanguage, type Language, type Text } from './format.js';

export interface StoreInfo {
  id: string;
  slug: string;
  name: string;
  country: string;
  currency: string;
  /** Where the store's day starts, such as "Asia/Dubai". Its figures count each sale on the store's own date. */
  timeZone: string;
  languages: Language[];
  brand: { logoUrl: string | null; color: string; tagline: Partial<Text> };
  /** The logo from the media library. Shown instead of `brand.logoUrl` when set. */
  logo: Picture | null;
  role: string;
  permissions: string[];
  modules: { id: string; area: string }[];
}

export interface Dashboard {
  store: StoreInfo;
  language: Language;
  /** The address inside the store, such as "/orders", and its query. */
  path: string;
  query: URLSearchParams;
  go: (to: string, options?: { replace?: boolean }) => void;
  /** The full address of a screen, for a link. */
  href: (to: string) => string;
  notify: (message: string) => void;
  /** Reads the store again after its settings or apps changed. */
  refresh: () => void;
  /** Counts the times the open screen was asked to read its data again. */
  screenRound: number;
  /** Shows the open screen afresh, after something changed it from outside, such as the assistant. */
  reloadScreen: () => void;
}

export const DashboardContext = createContext<Dashboard | null>(null);

/** Everything a screen needs: the store, the language, and how to show money, dates and texts in it. */
export function useDashboard() {
  const dashboard = useContext(DashboardContext);
  if (!dashboard) throw new Error('Screens are shown inside the dashboard');
  const { language, store } = dashboard;
  return useMemo(
    () => ({
      ...dashboard,
      say: (text: Text) => text[language],
      /** A text the store wrote itself, which may lack this language. */
      own: (text: Partial<Record<string, string>>) => inLanguage(text, language),
      money: (amount: number, currency = store.currency) => formatMoney(amount, currency, language),
      date: (iso: string) => formatDate(iso, language),
      time: (iso: string) => formatTime(iso, language),
      number: (value: number) => formatNumber(value, language),
      can: (permission: string) => store.permissions.includes('*') || store.permissions.includes(permission),
      /** An API address inside this store. */
      at: (path: string) => `/stores/${store.id}${path}`,
    }),
    [dashboard, language, store],
  );
}
