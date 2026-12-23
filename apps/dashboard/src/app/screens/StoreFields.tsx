import { countryName, Field, Select, useDashboard, type Language, type Text } from '@commerce/ui';
import { languageNames } from '../text.js';

const text = {
  name: { en: 'Store name', ar: 'اسم المتجر' },
  country: { en: 'Country', ar: 'الدولة' },
  timeZone: { en: 'Time zone', ar: 'المنطقة الزمنية' },
  timeZoneNote: {
    en: 'Where the store’s day starts and ends. Reports count each sale on the store’s own date.',
    ar: 'حيث يبدأ يوم المتجر وينتهي. تحسب التقارير كل عملية بيع في تاريخ المتجر نفسه.',
  },
  languages: { en: 'Languages', ar: 'اللغات' },
  languagesNote: { en: 'The first one chosen is the main language.', ar: 'اللغة الأولى المختارة هي الرئيسية.' },
  main: { en: 'Main', ar: 'الرئيسية' },
} satisfies Record<string, Text>;

export const COUNTRIES =
  'AE SA KW QA BH OM EG JO LB IQ MA TN DZ TR IN PK BD LK ID MY SG PH TH VN CN JP KR AU NZ GB IE FR DE ES IT PT NL BE AT CH SE NO DK FI PL CZ GR RO US CA MX BR AR CL CO ZA NG KE GH'.split(
    ' ',
  );

export interface StoreFieldValues {
  name: string;
  country: string;
  timeZone: string;
  languages: Language[];
}

/** The time zones of a country, as the browser knows them; every zone where it does not. */
export function zonesOf(country: string): string[] {
  try {
    const locale = new Intl.Locale(`und-${country}`) as Intl.Locale & {
      getTimeZones?: () => string[];
      timeZones?: string[];
    };
    const zones = locale.getTimeZones?.() ?? locale.timeZones;
    if (zones?.length) return zones;
  } catch {
    // An unknown country: every zone below.
  }
  return Intl.supportedValuesOf('timeZone');
}

/** The zone a store in a country starts with: the one it has, or the first of several, until the person picks. */
export const firstZoneOf = (country: string) => zonesOf(country)[0] ?? 'UTC';

/** "Dubai · GMT+4": the place, and how far from GMT it is now. */
function zoneName(zone: string, language: Language): string {
  const place = (zone.split('/').pop() ?? zone).replaceAll('_', ' ');
  try {
    const offset = new Intl.DateTimeFormat(language === 'ar' ? 'ar-AE-u-nu-latn' : 'en-GB', {
      timeZone: zone,
      timeZoneName: 'shortOffset',
    })
      .formatToParts(new Date())
      .find((part) => part.type === 'timeZoneName')?.value;
    return offset ? `${place} · ${offset}` : place;
  } catch {
    return place;
  }
}

/** What the new-store window and the settings page both ask. */
export function StoreFields<T extends StoreFieldValues>({
  value,
  onChange,
  errors,
}: {
  value: T;
  onChange: (value: T) => void;
  errors: Record<string, string>;
}) {
  const { say, language } = useDashboard();
  const codes = COUNTRIES.includes(value.country) ? COUNTRIES : [value.country, ...COUNTRIES];
  const countries = codes
    .map((code) => ({ code, name: countryName(code, language) }))
    .sort((a, b) => a.name.localeCompare(b.name, language));
  const countryZones = zonesOf(value.country);
  const zones = countryZones.includes(value.timeZone) ? countryZones : [value.timeZone, ...countryZones];
  return (
    <>
      <Field label={say(text.name)} error={errors['name']}>
        {(props) => (
          <input
            {...props}
            maxLength={80}
            value={value.name}
            onChange={(event) => onChange({ ...value, name: event.target.value })}
          />
        )}
      </Field>
      <Field label={say(text.country)} error={errors['country']}>
        {(props) => (
          <Select
            {...props}
            value={value.country}
            onChange={(event) => {
              const country = event.target.value;
              // A new country brings its own zone, unless the one chosen is also one of its zones.
              const timeZone = zonesOf(country).includes(value.timeZone) ? value.timeZone : firstZoneOf(country);
              onChange({ ...value, country, timeZone });
            }}
          >
            {countries.map(({ code, name }) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label={say(text.timeZone)} hint={say(text.timeZoneNote)} error={errors['timeZone']}>
        {(props) => (
          <Select
            {...props}
            value={value.timeZone}
            onChange={(event) => onChange({ ...value, timeZone: event.target.value })}
          >
            {zones.map((zone) => (
              <option key={zone} value={zone}>
                {zoneName(zone, language)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <fieldset className="plain">
        <legend className="legend">{say(text.languages)}</legend>
        {(Object.keys(languageNames) as Language[]).map((each) => (
          <label key={each} className="check">
            <input
              type="checkbox"
              checked={value.languages.includes(each)}
              disabled={value.languages.length === 1 && value.languages[0] === each}
              onChange={(event) =>
                onChange({
                  ...value,
                  languages: event.target.checked
                    ? [...value.languages, each]
                    : value.languages.filter((other) => other !== each),
                })
              }
            />
            <span lang={each}>{languageNames[each]}</span>
            {value.languages.length > 1 && value.languages[0] === each ? (
              <span className="soft">{say(text.main)}</span>
            ) : null}
          </label>
        ))}
        <p className="soft">{say(text.languagesNote)}</p>
      </fieldset>
    </>
  );
}
