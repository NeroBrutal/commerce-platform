import {
  api,
  Badge,
  Button,
  Choices,
  Dialog,
  DropZone,
  Empty,
  Facts,
  Field,
  Form,
  formatBytes,
  Link,
  Page,
  Panel,
  PICTURE_TYPES,
  queryOf,
  Ready,
  SearchBox,
  sizeFor,
  srcSetOf,
  useApi,
  useDashboard,
  useList,
  useUpload,
  type MediaItem,
  type Text,
} from '@commerce/ui';
import { ExternalLink, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { dashboards } from '../modules.js';
import { FilesMoving, useStorageState } from './StorageState.js';

interface Use {
  owner: string;
  subject: string;
  place: string;
  label: string;
}
interface MediaDetail extends MediaItem {
  usedBy: Use[];
  /** The store's own storage it is kept in, or null for the platform's. */
  storage: { id: string; name: Text } | null;
}
type Used = '' | 'used' | 'unused';

const text = {
  title: { en: 'Pictures & files', ar: 'الصور والملفات' },
  note: {
    en: 'Every picture this store keeps, and where it is used. Upload it once and use it anywhere.',
    ar: 'كل صورة يحتفظ بها هذا المتجر وأين تُستخدم. ارفعها مرة واحدة واستخدمها في أي مكان.',
  },
  upload: { en: 'Upload pictures', ar: 'رفع صور' },
  uploaded: { en: 'Pictures uploaded', ar: 'تم رفع الصور' },
  search: { en: 'Search by name', ar: 'البحث بالاسم' },
  show: { en: 'Show', ar: 'عرض' },
  all: { en: 'All', ar: 'الكل' },
  used: { en: 'In use', ar: 'مستخدمة' },
  unused: { en: 'Not used', ar: 'غير مستخدمة' },
  none: { en: 'No pictures yet', ar: 'لا توجد صور بعد' },
  noneNote: {
    en: 'Upload product photos, logos and banners here, then use them anywhere in the store.',
    ar: 'ارفع صور المنتجات والشعارات واللافتات هنا، ثم استخدمها في أي مكان في المتجر.',
  },
  noMatch: { en: 'No picture matches', ar: 'لا توجد صورة مطابقة' },
  noMatchNote: { en: 'Try another name, or show all.', ar: 'جرّب اسماً آخر، أو اعرض الكل.' },
  more: { en: 'Show more', ar: 'عرض المزيد' },
  details: { en: 'Details', ar: 'التفاصيل' },
  dimensions: { en: 'Dimensions', ar: 'الأبعاد' },
  size: { en: 'Size', ar: 'الحجم' },
  kind: { en: 'Kind', ar: 'النوع' },
  webp: { en: 'WebP picture', ar: 'صورة WebP' },
  uploadedBy: { en: 'Uploaded by', ar: 'رفعها' },
  uploadedOn: { en: 'Uploaded', ar: 'تاريخ الرفع' },
  keptIn: { en: 'Kept in', ar: 'محفوظة في' },
  platform: { en: 'Platform storage', ar: 'تخزين المنصة' },
  widths: { en: 'Sizes', ar: 'المقاسات' },
  widthsNote: {
    en: 'Kept in these widths, so each page loads only what it shows.',
    ar: 'محفوظة بهذه العروض، لتحمّل كل صفحة ما تعرضه فقط.',
  },
  wide: { en: 'wide', ar: 'عرضاً' },
  usedIn: { en: 'Used in', ar: 'مستخدمة في' },
  notUsed: { en: 'Not used anywhere.', ar: 'غير مستخدمة في أي مكان.' },
  inUseNote: {
    en: 'Take it off these before deleting it.',
    ar: 'أزلها من هذه الأماكن قبل حذفها.',
  },
  rename: { en: 'Rename', ar: 'إعادة تسمية' },
  renamed: { en: 'Picture renamed', ar: 'تمت إعادة تسمية الصورة' },
  name: { en: 'Name', ar: 'الاسم' },
  nameNote: {
    en: 'Only people see it. The picture’s address stays the same.',
    ar: 'يراه الأشخاص فقط. يبقى رابط الصورة كما هو.',
  },
  remove: { en: 'Delete picture', ar: 'حذف الصورة' },
  removeNote: {
    en: 'It is removed from the store’s files for good. This cannot be undone.',
    ar: 'تُحذف من ملفات المتجر نهائياً. لا يمكن التراجع عن ذلك.',
  },
  removed: { en: 'Picture deleted', ar: 'تم حذف الصورة' },
  storeLogo: { en: 'Logo', ar: 'الشعار' },
  settings: { en: 'Settings', ar: 'الإعدادات' },
} satisfies Record<string, Text>;

/** The platform's own uses, beside each app's. */
const coreUses = {
  link: (subject: string) => (subject === 'store' ? '/settings' : undefined),
  places: { logo: text.storeLogo } as Record<string, Text>,
};
const usesOf = (owner: string) => (owner === 'core' ? coreUses : dashboards[owner]?.media);

export function Media({ rest: [id] }: { rest: string[] }) {
  return id ? <OneFile key={id} id={id} /> : <Library />;
}

function Library() {
  const { say, at, can, go, query, notify, date } = useDashboard();
  const search = query.get('search') ?? '';
  const used = (query.get('used') ?? '') as Used;
  const items = useList<MediaItem>(at(`/media${queryOf({ search, used, limit: '48' })}`));
  const show = (change: object) => go(`/files${queryOf({ search, used, ...change })}`, { replace: true });
  const uploads = useUpload((done) => {
    notify(`${say(text.uploaded)} (${done.length})`);
    items.reload();
  });
  const picker = useRef<HTMLInputElement>(null);
  const mayEdit = can('media.edit');
  const kept = useStorageState();

  const action = mayEdit ? (
    <>
      <Button look="main" busy={uploads.busy} onClick={() => picker.current?.click()}>
        <Upload aria-hidden size={16} />
        {say(text.upload)}
      </Button>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        accept={PICTURE_TYPES.join(',')}
        onChange={(event) => {
          void uploads.send([...(event.target.files ?? [])]);
          event.target.value = '';
        }}
      />
    </>
  ) : undefined;

  return (
    <Page title={say(text.title)} note={say(text.note)} actions={action}>
      <Panel>
        {mayEdit ? (
          <div className="panel-body media-drop">
            <DropZone
              many
              onFiles={(files) => void uploads.send(files)}
              busy={uploads.busy}
              problems={uploads.problems}
            />
          </div>
        ) : null}
        {kept.data?.moving ? (
          <div className="panel-body media-moving">
            <FilesMoving state={kept.data} />
          </div>
        ) : null}
        <div className="toolbar">
          <Choices
            label={say(text.show)}
            value={used}
            onChange={(value) => show({ used: value })}
            options={[
              { value: '', label: say(text.all) },
              { value: 'used', label: say(text.used) },
              { value: 'unused', label: say(text.unused) },
            ]}
          />
          <SearchBox label={say(text.search)} value={search} onChange={(value) => show({ search: value })} />
        </div>
        <Ready from={{ ...items, set: () => undefined }}>
          {(list) =>
            list.length === 0 ? (
              search || used ? (
                <Empty title={say(text.noMatch)}>{say(text.noMatchNote)}</Empty>
              ) : (
                <Empty title={say(text.none)}>{say(text.noneNote)}</Empty>
              )
            ) : (
              <ul className="tiles panel-body" aria-busy={items.loading || undefined}>
                {list.map((item) => (
                  <li key={item.id}>
                    <Link to={`/files/${item.id}`} className="tile">
                      <img
                        src={sizeFor(item, 160)}
                        alt=""
                        loading="lazy"
                        width={item.width ?? undefined}
                        height={item.height ?? undefined}
                      />
                      <span className="tile-name">
                        <bdi>{item.name}</bdi>
                      </span>
                      <span className="tile-about">
                        <span>{date(item.createdAt)}</span>
                        {item.uses > 0 ? <Badge tone="good">{say(text.used)}</Badge> : null}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )
          }
        </Ready>
        {items.more ? (
          <div className="table-more">
            <Button look="quiet" busy={items.loadingMore} onClick={items.more}>
              {say(text.more)}
            </Button>
          </div>
        ) : null}
      </Panel>
    </Page>
  );
}

function OneFile({ id }: { id: string }) {
  const { say, at } = useDashboard();
  const file = useApi<MediaDetail>(at(`/media/${id}`));
  if (file.data) return <FilePage file={file.data} changed={file.set} />;
  return (
    <Page title={say(text.title)} back={{ to: '/files', label: say(text.title) }}>
      <Ready from={file}>{() => null}</Ready>
    </Page>
  );
}

function FilePage({ file, changed }: { file: MediaDetail; changed: (file: MediaDetail) => void }) {
  const { say, at, can, go, notify, date, language, number } = useDashboard();
  const [open, setOpen] = useState<'rename' | 'remove'>();
  const [name, setName] = useState(file.name);
  const close = () => setOpen(undefined);
  const mayEdit = can('media.edit');
  const largest = file.sizes.at(-1)!;

  const actions = mayEdit ? (
    <>
      <Button
        onClick={() => {
          setName(file.name);
          setOpen('rename');
        }}
      >
        {say(text.rename)}
      </Button>
      {file.uses === 0 ? (
        <Button look="danger" onClick={() => setOpen('remove')}>
          {say(text.remove)}
        </Button>
      ) : null}
    </>
  ) : undefined;

  return (
    <Page title={<bdi>{file.name}</bdi>} back={{ to: '/files', label: say(text.title) }} actions={actions}>
      <div className="split">
        <Panel>
          <div className="panel-body media-preview">
            <img
              src={largest.url}
              srcSet={srcSetOf(file)}
              sizes="(max-width: 48rem) 100vw, 40rem"
              alt=""
              width={file.width ?? undefined}
              height={file.height ?? undefined}
            />
          </div>
        </Panel>
        <div className="stack">
          <Panel title={say(text.usedIn)}>
            <div className="panel-body">
              {file.usedBy.length === 0 ? (
                <p className="soft">{say(text.notUsed)}</p>
              ) : (
                <>
                  <ul className="media-uses">
                    {file.usedBy.map((use) => {
                      const of = usesOf(use.owner);
                      const to = of?.link(use.subject);
                      const place = of?.places[use.place];
                      return (
                        <li key={`${use.owner} ${use.subject} ${use.place}`}>
                          {to ? (
                            <Link to={to}>
                              <bdi>{use.label}</bdi>
                            </Link>
                          ) : (
                            <bdi>{use.label}</bdi>
                          )}
                          {place ? <span className="soft"> · {say(place)}</span> : null}
                        </li>
                      );
                    })}
                  </ul>
                  {mayEdit ? <p className="soft media-uses-note">{say(text.inUseNote)}</p> : null}
                </>
              )}
            </div>
          </Panel>
          <Panel title={say(text.details)}>
            <div className="panel-body">
              <Facts
                items={[
                  [
                    say(text.dimensions),
                    file.width ? (
                      <span dir="ltr">
                        {number(file.width)} × {number(file.height ?? 0)}
                      </span>
                    ) : null,
                  ],
                  [say(text.size), formatBytes(file.bytes, language)],
                  [say(text.kind), say(text.webp)],
                  [say(text.uploadedBy), <bdi key="by">{file.uploadedBy}</bdi>],
                  [say(text.uploadedOn), date(file.createdAt)],
                  [say(text.keptIn), <bdi key="kept">{say(file.storage?.name ?? text.platform)}</bdi>],
                ]}
              />
            </div>
          </Panel>
          <Panel title={say(text.widths)}>
            <div className="panel-body">
              <p className="soft">{say(text.widthsNote)}</p>
              <ul className="media-widths">
                {file.sizes.map((size) => (
                  <li key={size.width}>
                    <a href={size.url} target="_blank" rel="noreferrer">
                      {number(size.width)} px {say(text.wide)}
                      <ExternalLink aria-hidden size={13} />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </Panel>
        </div>
      </div>

      {open === 'rename' ? (
        <Dialog title={say(text.rename)} onClose={close}>
          <Form
            saveLabel={say(text.rename)}
            onCancel={close}
            save={async () => {
              changed(await api<MediaDetail>('PATCH', at(`/media/${file.id}`), { name }));
              notify(say(text.renamed));
              close();
            }}
          >
            {(errors) => (
              <Field label={say(text.name)} hint={say(text.nameNote)} error={errors['name']}>
                {(props) => (
                  <input {...props} maxLength={200} value={name} onChange={(event) => setName(event.target.value)} />
                )}
              </Field>
            )}
          </Form>
        </Dialog>
      ) : null}
      {open === 'remove' ? (
        <Dialog title={say(text.remove)} onClose={close}>
          <Form
            look="danger"
            saveLabel={say(text.remove)}
            onCancel={close}
            save={async () => {
              await api('DELETE', at(`/media/${file.id}`));
              notify(say(text.removed));
              go('/files', { replace: true });
            }}
          >
            {() => <p>{say(text.removeNote)}</p>}
          </Form>
        </Dialog>
      ) : null}
    </Page>
  );
}
