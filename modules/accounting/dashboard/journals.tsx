import {
  api,
  Badge,
  Button,
  Dialog,
  Empty,
  Field,
  Form,
  Page,
  Panel,
  Ready,
  Select,
  Switch,
  useApi,
  useDashboard,
  type Text,
} from '@commerce/ui';
import { useState } from 'react';
import { KINDS, languageNames, text, type Journal, type JournalKind } from './shared.js';

const words = {
  add: { en: 'Add journal', ar: 'إضافة يومية' },
  added: { en: 'Journal added', ar: 'تمت إضافة اليومية' },
  change: { en: 'Change journal', ar: 'تعديل اليومية' },
  edit: { en: 'Change', ar: 'تعديل' },
  editName: { en: 'Change {name}', ar: 'تعديل {name}' },
  codeHint: {
    en: 'Starts each entry number, such as GEN/2026/0001.',
    ar: 'يبدأ به رقم كل قيد، مثل GEN/2026/0001.',
  },
  codeKept: {
    en: 'It has posted entries, so it keeps its code.',
    ar: 'فيها قيود مرحّلة، لذا يبقى رمزها كما هو.',
  },
  postedCount: { en: 'Posted', ar: 'المرحّلة' },
  drafts: { en: 'Drafts', ar: 'المسودات' },
  inUse: { en: 'In use', ar: 'قيد الاستخدام' },
  none: { en: 'No journals yet', ar: 'لا توجد يوميات بعد' },
  note: {
    en: 'Every entry is posted in a journal, and numbered within it each year.',
    ar: 'يُرحَّل كل قيد في يومية، ويُرقَّم داخلها كل سنة.',
  },
} satisfies Record<string, Text>;

export function Journals() {
  const { say, own, at, can, number } = useDashboard();
  const journals = useApi<Journal[]>(at('/accounting/journals'));
  const [open, setOpen] = useState<Journal | 'new' | null>(null);
  const editable = can('accounting.accounts');
  return (
    <Page
      title={say(text.journals)}
      note={say(words.note)}
      actions={
        editable ? (
          <Button look="main" onClick={() => setOpen('new')}>
            {say(words.add)}
          </Button>
        ) : undefined
      }
    >
      <Panel>
        <Ready from={journals}>
          {(all) =>
            all.length === 0 ? (
              <Empty title={say(words.none)} />
            ) : (
              <div className="table-scroll">
                <table className="table">
                  <thead>
                    <tr>
                      <th scope="col">{say(text.code)}</th>
                      <th scope="col">{say(text.name)}</th>
                      <th scope="col" className="wide">
                        {say(text.kind)}
                      </th>
                      <th scope="col" className="end wide">
                        {say(words.postedCount)}
                      </th>
                      <th scope="col" className="end wide">
                        {say(words.drafts)}
                      </th>
                      {editable ? (
                        <th scope="col">
                          <span className="visually-hidden">{say(words.edit)}</span>
                        </th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody>
                    {all.map((journal) => (
                      <tr key={journal.id}>
                        <td>
                          <bdi dir="ltr">{journal.code}</bdi>
                        </td>
                        <td className="wrap">
                          {own(journal.name)} {journal.archived ? <Badge>{say(text.archived)}</Badge> : null}
                        </td>
                        <td className="wide">{say(KINDS[journal.kind])}</td>
                        <td className="end wide">{number(journal.posted)}</td>
                        <td className="end wide">{number(journal.drafts)}</td>
                        {editable ? (
                          <td className="end">
                            <Button
                              look="quiet"
                              aria-label={say(words.editName).replace('{name}', own(journal.name))}
                              onClick={() => setOpen(journal)}
                            >
                              {say(words.edit)}
                            </Button>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          }
        </Ready>
      </Panel>
      {open ? (
        <JournalDialog
          journal={open === 'new' ? undefined : open}
          onClose={() => setOpen(null)}
          saved={() => {
            setOpen(null);
            journals.reload();
          }}
        />
      ) : null}
    </Page>
  );
}

function JournalDialog({ journal, onClose, saved }: { journal?: Journal; onClose: () => void; saved: () => void }) {
  const { say, at, notify, store } = useDashboard();
  const [code, setCode] = useState(journal?.code ?? '');
  const [name, setName] = useState<Partial<Record<string, string>>>(journal?.name ?? {});
  const [kind, setKind] = useState<JournalKind>(journal?.kind ?? 'general');
  const [archived, setArchived] = useState(journal?.archived ?? false);
  const codeKept = !!journal && journal.posted > 0;
  const save = async () => {
    if (journal) {
      await api('PATCH', at(`/accounting/journals/${journal.id}`), {
        name,
        archived,
        ...(codeKept ? {} : { code, kind }),
      });
      notify(say(text.saved));
    } else {
      await api('POST', at('/accounting/journals'), { code, name, kind });
      notify(say(words.added));
    }
    saved();
  };
  return (
    <Dialog title={say(journal ? words.change : words.add)} onClose={onClose}>
      <div className="dialog-body">
        <Form save={save} saveLabel={say(journal ? text.save : words.add)} onCancel={onClose}>
          {(errors) => (
            <>
              <div className="form-row">
                <Field
                  label={say(text.code)}
                  hint={say(codeKept ? words.codeKept : words.codeHint)}
                  error={errors['code']}
                >
                  {(props) => (
                    <input
                      {...props}
                      dir="ltr"
                      maxLength={6}
                      disabled={codeKept}
                      value={code}
                      onChange={(event) => setCode(event.target.value.toUpperCase())}
                    />
                  )}
                </Field>
                <Field label={say(text.kind)} error={errors['kind']}>
                  {(props) => (
                    <Select
                      {...props}
                      value={kind}
                      disabled={codeKept}
                      onChange={(event) => setKind(event.target.value as JournalKind)}
                    >
                      {Object.entries(KINDS).map(([value, label]) => (
                        <option key={value} value={value}>
                          {say(label)}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
              </div>
              {store.languages.map((language) => (
                <Field
                  key={language}
                  label={`${say(text.name)} (${languageNames[language]})`}
                  error={
                    language === store.languages[0]
                      ? (errors['name'] ?? errors[`name.${language}`])
                      : errors[`name.${language}`]
                  }
                >
                  {(props) => (
                    <input
                      {...props}
                      dir={language === 'ar' ? 'rtl' : 'ltr'}
                      lang={language}
                      maxLength={120}
                      value={name[language] ?? ''}
                      onChange={(event) => setName({ ...name, [language]: event.target.value })}
                    />
                  )}
                </Field>
              ))}
              {journal ? (
                <div className="switch-row">
                  <span className="legend">{say(text.archived)}</span>
                  <Switch label={say(text.archived)} on={archived} onChange={setArchived} />
                  {errors['archived'] ? <p className="form-error">{errors['archived']}</p> : null}
                </div>
              ) : null}
            </>
          )}
        </Form>
      </div>
    </Dialog>
  );
}
