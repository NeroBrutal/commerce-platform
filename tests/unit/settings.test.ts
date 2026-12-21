import {
  applyChange,
  checkFields,
  defineModule,
  missing,
  ModuleCatalog,
  readChange,
  withDefaults,
  withSettings,
  type MessageConnector,
  type SettingField,
} from '@commerce/core';
import { describe, expect, it } from 'vitest';

const words = (en: string) => ({ en, ar: en });

const fields: SettingField[] = [
  { key: 'firstNumber', kind: 'number', whole: true, min: 1, default: 1001, label: words('First number') },
  { key: 'note', kind: 'text', max: 10, label: words('Note') },
  { key: 'price', kind: 'money', default: 1500, label: words('Price') },
  { key: 'confirm', kind: 'yes-no', default: false, label: words('Confirm') },
  {
    key: 'mode',
    kind: 'choice',
    default: 'live',
    label: words('Mode'),
    options: [
      { value: 'live', label: words('Live') },
      { value: 'test', label: words('Test') },
    ],
  },
  { key: 'apiKey', kind: 'secret', required: true, label: words('Key') },
];

describe('declared settings', () => {
  it('are refused at start when a key, a default or a text is wrong', () => {
    expect(() => checkFields('x', fields)).not.toThrow();
    const bad = (field: Partial<SettingField>) => [{ ...fields[0]!, ...field } as SettingField];
    expect(() => checkFields('x', bad({ key: 'First number' }))).toThrow('is not a key');
    expect(() => checkFields('x', [fields[0]!, fields[0]!])).toThrow('declared twice');
    expect(() => checkFields('x', bad({ default: 0 }))).toThrow('would not accept');
    expect(() => checkFields('x', bad({ label: { en: 'Only English', ar: '' } }))).toThrow('English and Arabic');
    expect(() => checkFields('x', [{ ...fields[4]!, default: 'other' } as SettingField])).toThrow('option');
  });

  it('accept only values that fit, and only settings that exist', () => {
    expect(readChange(fields, { firstNumber: 5, mode: 'test', apiKey: 'k' })).toEqual({
      firstNumber: 5,
      mode: 'test',
      apiKey: 'k',
    });
    const wrong = (input: object) => {
      try {
        readChange(fields, input);
      } catch (error) {
        return (error as { fields: Record<string, string> }).fields;
      }
      return {};
    };
    expect(Object.keys(wrong({ firstNumber: 1.5, note: 'far too long here', price: -1 }))).toEqual([
      'firstNumber',
      'note',
      'price',
    ]);
    expect(wrong({ firstNumber: 0 })).toEqual({ firstNumber: 'Use 1 or more' });
    expect(wrong({ mode: 'other' })).toEqual({ mode: 'Choose one of the options' });
    expect(wrong({ somethingElse: 1 })).toEqual({ somethingElse: 'There is no such setting' });
  });

  it('change only what is named, and fall back to the default when one is taken away', () => {
    const saved = applyChange({ firstNumber: 5, note: 'hi' }, { note: null, mode: 'test', price: undefined });
    expect(saved).toEqual({ firstNumber: 5, mode: 'test' });
    expect(withDefaults(fields, applyChange(saved, { firstNumber: null }))).toEqual({
      firstNumber: 1001,
      price: 1500,
      confirm: false,
      mode: 'test',
    });
  });

  it('say which required ones are still empty', () => {
    expect(missing(fields, withDefaults(fields, {}))).toEqual(['apiKey']);
    expect(missing(fields, withDefaults(fields, { apiKey: 'set' }))).toEqual([]);
  });
});

describe('outside services', () => {
  const messages = (id: string): MessageConnector => ({
    id,
    kind: 'messaging',
    channels: ['email'],
    name: words(id),
    summary: words(id),
    settings: [{ key: 'token', kind: 'secret', label: words('Token') }],
    send: (settings, message) => Promise.resolve({ id: `${String(settings['token'])}:${message.text}` }),
  });
  const module = (id: string, connectors: MessageConnector[]) =>
    defineModule({ id, name: words(id), summary: words(id), area: 'tools', connectors });

  it('are found by id and kind, with the module that brings them', () => {
    const catalog = new ModuleCatalog([module('mail', [messages('mailer-b'), messages('mailer-a')])]);
    expect(catalog.connector('mailer-a')?.module.id).toBe('mail');
    expect(catalog.connectorsOf('messaging').map((each) => each.connector.id)).toEqual(['mailer-a', 'mailer-b']);
    expect(catalog.connectorsOf('payment')).toEqual([]);
  });

  it('must each have an id of their own', () => {
    expect(() => new ModuleCatalog([module('a', [messages('same')]), module('b', [messages('same')])])).toThrow(
      'another module',
    );
    expect(() => new ModuleCatalog([module('a', [messages('Not Valid')])])).toThrow('lower-case');
  });

  it('get their settings from the platform, so the code using them never holds a key', async () => {
    const ready = withSettings(messages('mailer'), { token: 'secret-token' });
    const sent = await ready.send({ channel: 'email', to: 'a@example.com', text: 'hi', idempotencyKey: '1' });
    expect(sent.id).toBe('secret-token:hi');
    expect(ready.id).toBe('mailer');
    expect(ready.channels).toEqual(['email']);
  });
});
