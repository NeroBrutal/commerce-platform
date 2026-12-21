import { countryName, Field, Select, useDashboard, type Language, type Text } from '@commerce/ui';
import { languageNames } from '../text.js';

const text = {
  name: { en: 'Store name', ar: 'اسم المتجر' },
  country: { en: 'Country', ar: 'الدولة' },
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
  languages: Language[];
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
            onChange={(event) => onChange({ ...value, country: event.target.value })}
          >
            {countries.map(({ code, name }) => (
              <option key={code} value={code}>
                {name}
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
