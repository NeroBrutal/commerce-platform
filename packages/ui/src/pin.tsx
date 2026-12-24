import { ArrowUpRight, Pin } from 'lucide-react';
import { useState } from 'react';
import { api, useApi } from './api.js';
import { Button, Choices, Dialog, Field, Form, Link, Select, Switch } from './components.js';
import { useDashboard } from './context.js';
import type { Text } from './format.js';

/** A report's view to keep on a dashboard: it follows the dashboard's period, with filters of its own. */
export interface PinnedReport {
  id: string;
  group: string;
  measures: string[];
  filters: Record<string, string[]>;
  show: 'chart' | 'numbers';
}

type Width = 'third' | 'half' | 'full';
interface Mine {
  id: string;
  name: string;
  shared: boolean;
  canEdit: boolean;
}

const words = {
  pin: { en: 'Pin to dashboard', ar: 'تثبيت في لوحة' },
  pinned: { en: 'Pinned to', ar: 'ثُبّت في' },
  open: { en: 'Open', ar: 'فتح' },
  dashboard: { en: 'Dashboard', ar: 'اللوحة' },
  fresh: { en: 'New dashboard…', ar: 'لوحة جديدة…' },
  name: { en: 'Name', ar: 'الاسم' },
  shared: { en: 'Shared with the store', ar: 'مشتركة مع المتجر' },
  sharedNote: {
    en: 'Everyone in the store can open it. People see only the figures their role includes.',
    ar: 'يستطيع كل من في المتجر فتحها، ويرى كل شخص ما يشمله دوره من الأرقام فقط.',
  },
  width: { en: 'Width', ar: 'العرض' },
  third: { en: 'Third', ar: 'الثلث' },
  half: { en: 'Half', ar: 'النصف' },
  full: { en: 'Full', ar: 'كامل' },
  follows: {
    en: 'It shows the dashboard’s period, kept up to date, with the filters it has now.',
    ar: 'تعرض فترة اللوحة وتبقى محدّثة، مع عوامل التصفية التي فيها الآن.',
  },
} satisfies Record<string, Text>;

/** A part's key: short, and new each time, so the same view can be pinned twice. */
const keyOf = () => `pin-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

/**
 * Keeps a report's view on a dashboard of the person's own, a shared one they may change, or a new one. Once pinned, the
 * button becomes a link to that dashboard.
 */
export function PinToDashboard({
  report,
  name,
  look = 'plain',
}: {
  report: PinnedReport;
  /** What a new dashboard is called unless the person changes it, such as "Sales by product". */
  name: string;
  look?: 'plain' | 'quiet';
}) {
  const { say } = useDashboard();
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState<{ id: string; name: string }>();
  if (pinned) {
    return (
      <Link to={`/dashboards/${pinned.id}`} className={`button button-${look}`}>
        {say(words.pinned)} <bdi>{pinned.name}</bdi>
        <ArrowUpRight aria-hidden size={14} className="flip" />
      </Link>
    );
  }
  return (
    <>
      <Button look={look} onClick={() => setOpen(true)}>
        <Pin aria-hidden size={15} />
        {say(words.pin)}
      </Button>
      {open ? (
        <PinDialog
          report={report}
          name={name}
          close={() => setOpen(false)}
          done={(dashboard) => {
            setOpen(false);
            setPinned(dashboard);
          }}
        />
      ) : null}
    </>
  );
}

function PinDialog({
  report,
  name,
  close,
  done,
}: {
  report: PinnedReport;
  name: string;
  close: () => void;
  done: (dashboard: { id: string; name: string }) => void;
}) {
  const { say, at, can, notify } = useDashboard();
  const list = useApi<Mine[]>(at('/dashboards'));
  const editable = (list.data ?? []).filter((each) => each.canEdit);
  const [chosen, setChosen] = useState<string>();
  const target = chosen ?? (list.data ? (editable[0]?.id ?? 'new') : undefined);
  const [title, setTitle] = useState(name);
  const [shared, setShared] = useState(false);
  const [width, setWidth] = useState<Width>('half');
  return (
    <Dialog title={say(words.pin)} onClose={close}>
      <Form
        saveLabel={say(words.pin)}
        onCancel={close}
        disabled={!target}
        save={async () => {
          const part = { key: keyOf(), kind: 'report' as const, width, ...report };
          const dashboard =
            target === 'new'
              ? await api<Mine>('POST', at('/dashboards'), { name: title, shared, parts: [part] })
              : await api<Mine>('POST', at(`/dashboards/${target}/parts`), { part });
          notify(`${say(words.pinned)} ${dashboard.name}`);
          done({ id: dashboard.id, name: dashboard.name });
        }}
      >
        {(errors) => (
          <>
            <Field label={say(words.dashboard)} hint={say(words.follows)} error={errors['part']}>
              {(props) => (
                <Select
                  {...props}
                  value={target ?? ''}
                  disabled={!list.data}
                  onChange={(event) => setChosen(event.target.value)}
                >
                  {editable.map((each) => (
                    <option key={each.id} value={each.id}>
                      {each.name}
                    </option>
                  ))}
                  <option value="new">{say(words.fresh)}</option>
                </Select>
              )}
            </Field>
            {target === 'new' ? (
              <>
                <Field label={say(words.name)} error={errors['name']}>
                  {(props) => (
                    <input {...props} maxLength={80} value={title} onChange={(event) => setTitle(event.target.value)} />
                  )}
                </Field>
                {can('dashboards.edit') ? (
                  <div className="switch-row">
                    <div>
                      <strong>{say(words.shared)}</strong>
                      <p>{say(words.sharedNote)}</p>
                    </div>
                    <Switch label={say(words.shared)} on={shared} onChange={setShared} />
                  </div>
                ) : null}
              </>
            ) : null}
            <fieldset className="plain field">
              <legend className="legend">{say(words.width)}</legend>
              <Choices
                label={say(words.width)}
                value={width}
                onChange={setWidth}
                options={(['third', 'half', 'full'] as const).map((each) => ({ value: each, label: say(words[each]) }))}
              />
            </fieldset>
          </>
        )}
      </Form>
    </Dialog>
  );
}
