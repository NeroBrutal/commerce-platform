import type { Language } from '@commerce/ui';
import { createContext, useContext } from 'react';
import type { Branding, Me } from './types.js';

export interface Preferences {
  me: Me;
  branding: Branding;
  setBranding: (branding: Branding) => void;
  theme: string;
  setTheme: (theme: string) => void;
  setLanguage: (language: Language) => void;
  openStore: (slug: string) => void;
}

export const PreferencesContext = createContext<Preferences | null>(null);

/** For the dashboard's own screens. Modules use what `useDashboard` gives. */
export const usePreferences = () => useContext(PreferencesContext)!;
