import { ArrowLeft, ChevronDown, Search, X } from 'lucide-react';
import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ComponentProps,
  type FormEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import type { ApiError, Listed, Loaded } from './api.js';
import { useDashboard } from './context.js';
import type { Text } from './format.js';

const words = {
  loading: { en: 'Loading', ar: 'جارٍ التحميل' },
  retry: { en: 'Try again', ar: 'إعادة المحاولة' },
  more: { en: 'Show more', ar: 'عرض المزيد' },
  search: { en: 'Search', ar: 'بحث' },
  clear: { en: 'Clear', ar: 'مسح' },
  close: { en: 'Close', ar: 'إغلاق' },
  cancel: { en: 'Cancel', ar: 'إلغاء' },
  reference: { en: 'Reference', ar: 'المرجع' },
} satisfies Record<string, Text>;

const join = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ');

/** A link to a screen of this store. It opens in place, and still works in a new tab. */
export function Link({ to, onClick, ...rest }: { to: string } & Omit<ComponentProps<'a'>, 'href'>) {
  const { go, href } = useDashboard();
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    go(to);
  };
  return <a {...rest} href={href(to)} onClick={open} />;
}

export function Button({
  look = 'plain',
  busy,
  className,
  children,
  ...rest
}: { look?: 'plain' | 'main' | 'quiet' | 'danger'; busy?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...rest}
      className={join('button', `button-${look}`, className)}
      disabled={rest.disabled || busy}
      aria-busy={busy || undefined}
    >
      {children}
    </button>
  );
}

/** A screen: its title, what can be done, and its content. */
export function Page({
  title,
  note,
  actions,
  back,
  children,
}: {
  title: ReactNode;
  note?: ReactNode;
  actions?: ReactNode;
  back?: { to: string; label: string };
  children: ReactNode;
}) {
  return (
    <div className="page">
      <header className="page-head">
        <div className="page-title">
          {back ? (
            <Link to={back.to} className="page-back">
              <ArrowLeft aria-hidden size={15} className="flip" />
              {back.label}
            </Link>
          ) : null}
          <h1>{title}</h1>
          {note ? <p>{note}</p> : null}
        </div>
        {actions ? <div className="page-actions">{actions}</div> : null}
      </header>
      {children}
    </div>
  );
}

export function Panel({ title, action, children }: { title?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="panel">
      {title ? (
        <header className="panel-head">
          <h2>{title}</h2>
          {action}
        </header>
      ) : null}
      {children}
    </section>
  );
}

export type Tone = 'neutral' | 'good' | 'waiting' | 'bad' | 'moving';

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      {children ? <p>{children}</p> : null}
      {action}
    </div>
  );
}

export function Problem({ error, retry }: { error: ApiError; retry?: () => void }) {
  const { say } = useDashboard();
  return (
    <div className="empty" role="alert">
      <h2>{error.message}</h2>
      {error.requestId ? (
        <p>
          {say(words.reference)} <code dir="ltr">{error.requestId}</code>
        </p>
      ) : null}
      {retry ? <Button onClick={retry}>{say(words.retry)}</Button> : null}
    </div>
  );
}

/** Shows the content once it is there; until then, that it is coming or what went wrong. */
export function Ready<T>({ from, children }: { from: Loaded<T>; children: (data: T) => ReactNode }) {
  const { say } = useDashboard();
  if (from.data !== undefined) return <>{children(from.data)}</>;
  if (from.error) return <Problem error={from.error} retry={from.reload} />;
  return (
    <div className="waiting" role="status" aria-label={say(words.loading)}>
      <i />
      <i />
      <i />
    </div>
  );
}

export interface Column<T> {
  label: string;
  show: (row: T) => ReactNode;
  /** Numbers and amounts sit at the end, so they line up. */
  end?: boolean;
  /** Left out on a phone, where only what matters most fits. */
  wide?: boolean;
}

/** A list with its loading, empty and error states. With `open`, the first column links to the record. */
export function List<T extends { id: string }>({
  label,
  from,
  columns,
  open,
  empty,
}: {
  label: string;
  from: Listed<T>;
  columns: Column<T>[];
  open?: (row: T) => string;
  empty: ReactNode;
}) {
  const { say, go } = useDashboard();
  if (from.error) return <Problem error={from.error} retry={from.reload} />;
  if (from.data?.length === 0) return <>{empty}</>;
  return (
    <>
      <div className="table-scroll">
        <table
          className={join('table', from.loading && from.data !== undefined && 'table-refreshing')}
          aria-label={label}
        >
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column.label} scope="col" className={join(column.end && 'end', column.wide && 'wide')}>
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {from.data
              ? from.data.map((row) => (
                  <tr
                    key={row.id}
                    className={open ? 'opens' : undefined}
                    onClick={(event) => {
                      // The whole row is a bigger target for the link in it; the link does the rest.
                      if (open && !(event.target as HTMLElement).closest('a, button') && !getSelection()?.toString()) {
                        go(open(row));
                      }
                    }}
                  >
                    {columns.map((column, i) => (
                      <td key={column.label} className={join(column.end && 'end', column.wide && 'wide')}>
                        {i === 0 && open ? <Link to={open(row)}>{column.show(row)}</Link> : column.show(row)}
                      </td>
                    ))}
                  </tr>
                ))
              : Array.from({ length: 6 }, (_, i) => (
                  <tr key={i} aria-hidden>
                    {columns.map((column) => (
                      <td key={column.label} className={join(column.end && 'end', column.wide && 'wide')}>
                        <span className="blank" />
                      </td>
                    ))}
                  </tr>
                ))}
          </tbody>
        </table>
      </div>
      {from.more ? (
        <div className="table-more">
          <Button look="quiet" busy={from.loadingMore} onClick={from.more}>
            {say(words.more)}
          </Button>
        </div>
      ) : null}
    </>
  );
}

/** Searches a moment after the last key, not at each one. */
export function SearchBox({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const { say } = useDashboard();
  const [typed, setTyped] = useState(value);
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    // Changed from outside, such as by the back button. What is being typed is left alone.
    setSeen(value);
    if (value !== typed.trim()) setTyped(value);
  }
  const search = useEffectEvent(onChange);
  useEffect(() => {
    if (typed.trim() === value) return;
    const timer = setTimeout(() => search(typed.trim()), 300);
    return () => clearTimeout(timer);
  }, [typed, value]);
  return (
    <div className="search">
      <Search aria-hidden size={16} />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={typed}
        maxLength={100}
        onChange={(event) => setTyped(event.target.value)}
      />
      {typed ? (
        <button
          type="button"
          aria-label={say(words.clear)}
          onClick={() => {
            setTyped('');
            onChange('');
          }}
        >
          <X aria-hidden size={14} />
        </button>
      ) : null}
    </div>
  );
}

export function Choices<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="choices" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** A labelled field. The hint and the error are read out with it. */
export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string | undefined;
  children: (props: { id: string; 'aria-describedby': string | undefined; 'aria-invalid': boolean }) => ReactNode;
}) {
  const id = useId();
  const noteId = `${id}-note`;
  const note = error ?? hint;
  return (
    <div className={join('field', error !== undefined && 'field-wrong')}>
      <label htmlFor={id}>{label}</label>
      {children({ id, 'aria-describedby': note ? noteId : undefined, 'aria-invalid': error !== undefined })}
      {note ? <p id={noteId}>{note}</p> : null}
    </div>
  );
}

export function Select(props: ComponentProps<'select'>) {
  return (
    <span className="select">
      <select {...props} />
      <ChevronDown aria-hidden size={16} />
    </span>
  );
}

export function Switch({
  label,
  on,
  disabled,
  onChange,
}: {
  label: string;
  on: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      className="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
    >
      <i />
    </button>
  );
}

/** A form with its save button. `save` may throw an ApiError: its fields are shown where they belong. */
export function Form({
  children,
  save,
  saveLabel,
  onCancel,
  look = 'main',
  disabled,
}: {
  children: (errors: Record<string, string>) => ReactNode;
  save: () => Promise<void>;
  saveLabel: string;
  onCancel?: () => void;
  look?: 'main' | 'danger';
  disabled?: boolean;
}) {
  const { say } = useDashboard();
  const [state, setState] = useState<{ busy: boolean; error?: ApiError }>({ busy: false });
  const form = useRef<HTMLFormElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const errors = state.error?.fields ?? {};

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (state.busy) return;
    setState({ busy: true });
    try {
      await save();
      if (alive.current) setState({ busy: false });
    } catch (error) {
      if (!alive.current) return;
      setState({ busy: false, error: error as ApiError });
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
    }
  };
  return (
    <form ref={form} className="form" onSubmit={(event) => void submit(event)} noValidate>
      {children(errors)}
      {state.error && Object.keys(errors).length === 0 ? (
        <p className="form-error" role="alert">
          {state.error.message}
        </p>
      ) : null}
      <footer className="form-foot">
        <Button type="submit" look={look} busy={state.busy} disabled={disabled}>
          {saveLabel}
        </Button>
        {onCancel ? (
          <Button look="quiet" onClick={onCancel}>
            {say(words.cancel)}
          </Button>
        ) : null}
      </footer>
    </form>
  );
}

/** A window over the page. The browser keeps the keyboard inside it and gives the focus back afterwards. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { say } = useDashboard();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header>
        <h2 id={titleId}>{title}</h2>
        <button type="button" aria-label={say(words.close)} onClick={onClose}>
          <X aria-hidden size={18} />
        </button>
      </header>
      {children}
    </dialog>
  );
}

export function Facts({ items, className }: { items: [string, ReactNode][]; className?: string }) {
  return (
    <dl className={className ? `facts ${className}` : 'facts'}>
      {items.map(([term, value]) => (
        <div key={term}>
          <dt>{term}</dt>
          <dd>{value ?? '–'}</dd>
        </div>
      ))}
    </dl>
  );
}
