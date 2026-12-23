import { ImagePlus, Upload, X } from 'lucide-react';
import { useId, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { ApiError, queryOf, upload, useList } from './api.js';
import { Button, Dialog, SearchBox } from './components.js';
import { useDashboard } from './context.js';
import type { Text } from './format.js';

/** A picture in the store's media library, in each width it is kept in. */
export interface Picture {
  id: string;
  key: string;
  name: string;
  width: number | null;
  height: number | null;
  sizes: { width: number; url: string }[];
}

export interface MediaItem extends Picture {
  kind: 'picture';
  contentType: string;
  bytes: number;
  uploadedBy: string;
  createdAt: string;
  uses: number;
}

/** The kinds of picture the API turns into WebP. SVG is not one: it can carry scripts. */
export const PICTURE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif', 'image/heic'];
export const MAX_PICTURE_BYTES = 20 * 1024 * 1024;

const words = {
  choose: { en: 'Choose picture', ar: 'اختيار صورة' },
  change: { en: 'Change', ar: 'تغيير' },
  remove: { en: 'Remove', ar: 'إزالة' },
  library: { en: 'Pictures & files', ar: 'الصور والملفات' },
  search: { en: 'Search pictures', ar: 'البحث في الصور' },
  drop: { en: 'Drop pictures here, or', ar: 'أفلت الصور هنا، أو' },
  dropOne: { en: 'Drop a picture here, or', ar: 'أفلت صورة هنا، أو' },
  pick: { en: 'choose a file', ar: 'اختر ملفاً' },
  kinds: { en: 'JPEG, PNG, WebP, AVIF or GIF, up to 20 MB', ar: 'JPEG أو PNG أو WebP أو AVIF أو GIF، حتى 20 ميغابايت' },
  uploading: { en: 'Uploading', ar: 'جارٍ الرفع' },
  none: { en: 'No pictures yet. Upload the first one above.', ar: 'لا توجد صور بعد. ارفع أول صورة في الأعلى.' },
  noMatch: { en: 'No picture matches', ar: 'لا توجد صورة مطابقة' },
  more: { en: 'Show more', ar: 'عرض المزيد' },
  wrongKind: {
    en: 'is not a picture this store takes (JPEG, PNG, WebP, AVIF or GIF).',
    ar: 'ليست صورة يقبلها المتجر (JPEG أو PNG أو WebP أو AVIF أو GIF).',
  },
  tooBig: { en: 'is larger than 20 MB.', ar: 'أكبر من 20 ميغابايت.' },
  fromAddress: { en: 'Shown from an address', ar: 'معروضة من رابط' },
  noPicture: { en: 'No picture', ar: 'لا توجد صورة' },
} satisfies Record<string, Text>;

/** The smallest width that fills `shown` CSS pixels on a sharp screen. */
export function sizeFor(picture: Pick<Picture, 'sizes'>, shown: number): string {
  const wanted = shown * 2;
  return (picture.sizes.find((size) => size.width >= wanted) ?? picture.sizes.at(-1))!.url;
}

/** Every width, for an `<img srcset>`. */
export const srcSetOf = (picture: Pick<Picture, 'sizes'>) =>
  picture.sizes.map((size) => `${size.url} ${size.width}w`).join(', ');

/** Uploads pictures one after another. Files that cannot be pictures are refused here, before they are sent. */
export function useUpload(onDone: (pictures: Picture[]) => void) {
  const { say, at } = useDashboard();
  const [state, setState] = useState<{ busy: boolean; problems: string[] }>({ busy: false, problems: [] });
  const send = async (files: File[]) => {
    if (state.busy || files.length === 0) return;
    const problems: string[] = [];
    const sendable = files.filter((file) => {
      if (!PICTURE_TYPES.includes(file.type)) problems.push(`${file.name} ${say(words.wrongKind)}`);
      else if (file.size > MAX_PICTURE_BYTES) problems.push(`${file.name} ${say(words.tooBig)}`);
      else return true;
      return false;
    });
    setState({ busy: sendable.length > 0, problems });
    const done: Picture[] = [];
    for (const file of sendable) {
      try {
        done.push(await upload<Picture>(at('/pictures'), file));
      } catch (error) {
        problems.push(`${file.name}: ${(error as ApiError).message}`);
      }
    }
    setState({ busy: false, problems });
    if (done.length > 0) onDone(done);
  };
  return { ...state, send, clear: () => setState({ busy: false, problems: [] }) };
}

/** A place to drop pictures, or to choose them from the computer. */
export function DropZone({
  onFiles,
  busy,
  many = false,
  problems = [],
}: {
  onFiles: (files: File[]) => void;
  busy: boolean;
  many?: boolean;
  problems?: string[];
}) {
  const { say } = useDashboard();
  const input = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const [over, setOver] = useState(false);
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    if (!busy) onFiles([...event.dataTransfer.files].slice(0, many ? 20 : 1));
  };
  return (
    <div className="drop-wrap">
      <div
        className="drop"
        data-over={over || undefined}
        aria-busy={busy || undefined}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
      >
        <Upload aria-hidden size={18} />
        <span>
          {busy ? (
            say(words.uploading)
          ) : (
            <>
              {say(many ? words.drop : words.dropOne)}{' '}
              <label htmlFor={inputId} className="drop-pick">
                {say(words.pick)}
              </label>
            </>
          )}
        </span>
        <small>{say(words.kinds)}</small>
        <input
          ref={input}
          id={inputId}
          type="file"
          accept={PICTURE_TYPES.join(',')}
          multiple={many}
          disabled={busy}
          className="drop-input"
          onChange={(event) => {
            onFiles([...(event.target.files ?? [])]);
            event.target.value = '';
          }}
        />
      </div>
      {problems.length > 0 ? (
        <ul className="form-error drop-problems" role="alert">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** A grid of library pictures to choose from, with a search. */
function LibraryGrid({ onPick }: { onPick: (picture: Picture) => void }) {
  const { say, at } = useDashboard();
  const [search, setSearch] = useState('');
  const items = useList<MediaItem>(at(`/media${queryOf({ search, limit: '24' })}`));
  return (
    <div className="chooser-library">
      <SearchBox label={say(words.search)} value={search} onChange={setSearch} />
      {items.data && items.data.length === 0 ? (
        <p className="soft chooser-none">{say(search ? words.noMatch : words.none)}</p>
      ) : (
        <ul className="tiles tiles-small" aria-busy={items.loading || undefined}>
          {(items.data ?? []).map((item) => (
            <li key={item.id}>
              <button type="button" className="tile" onClick={() => onPick(item)}>
                <img
                  src={sizeFor(item, 120)}
                  alt=""
                  loading="lazy"
                  width={item.width ?? undefined}
                  height={item.height ?? undefined}
                />
                <span className="tile-name">
                  <bdi>{item.name}</bdi>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {items.error ? <p className="form-error">{items.error.message}</p> : null}
      {items.more ? (
        <div className="table-more">
          <Button look="quiet" busy={items.loadingMore} onClick={items.more}>
            {say(words.more)}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * One picture for something, such as a product or the store's logo: chosen from the library or uploaded on the spot.
 * `shownFrom` is an older picture address, shown until a library picture is chosen.
 */
export function PictureChooser({
  label,
  hint,
  value,
  shownFrom,
  onChange,
  disabled,
  error,
  compact,
}: {
  label: string;
  hint?: ReactNode;
  value: Picture | null;
  shownFrom?: string | null;
  onChange: (picture: Picture | null) => void;
  disabled?: boolean;
  error?: string | undefined;
  /** Only the picture, as a small button, such as for one colour in a list of them. `label` names it. */
  compact?: boolean;
}) {
  const { say, can } = useDashboard();
  const [open, setOpen] = useState(false);
  const labelId = useId();
  // An upload is the picture chosen: the window closes with it.
  const uploads = useUpload((done) => {
    onChange(done[0]!);
    setOpen(false);
  });
  const close = () => {
    setOpen(false);
    uploads.clear();
  };
  const pick = (picture: Picture) => {
    onChange(picture);
    close();
  };
  const mayChoose = !disabled && (can('media.view') || can('media.edit'));
  const shown = value ? sizeFor(value, 64) : shownFrom;

  const small = compact ? (
    <span className="chooser-small">
      <button
        type="button"
        className="chooser-small-picture"
        aria-label={`${label}: ${say(shown ? words.change : words.choose)}`}
        title={label}
        disabled={!mayChoose}
        onClick={() => setOpen(true)}
      >
        {shown ? <img src={shown} alt="" /> : <ImagePlus aria-hidden size={16} />}
      </button>
      {value && mayChoose ? (
        <button
          type="button"
          className="chooser-small-remove"
          aria-label={`${label}: ${say(words.remove)}`}
          onClick={() => onChange(null)}
        >
          <X aria-hidden size={12} />
        </button>
      ) : null}
    </span>
  ) : null;

  return (
    <>
      {small ?? (
        <div className={error ? 'field field-wrong' : 'field'} role="group" aria-labelledby={labelId}>
          <span id={labelId} className="legend">
            {label}
          </span>
          <div className="chooser">
            {shown ? <img className="chooser-picture" src={shown} alt="" /> : <i className="chooser-picture" />}
            <span className="chooser-about">
              <strong>
                <bdi>{value ? value.name : shownFrom ? say(words.fromAddress) : say(words.noPicture)}</bdi>
              </strong>
              {value?.width ? (
                <small className="soft">
                  <bdi dir="ltr">
                    {value.width} × {value.height}
                  </bdi>
                </small>
              ) : null}
            </span>
            {mayChoose ? (
              <span className="chooser-actions">
                <Button onClick={() => setOpen(true)}>
                  {shown ? null : <ImagePlus aria-hidden size={16} />}
                  {say(shown ? words.change : words.choose)}
                </Button>
                {shown ? (
                  <Button look="quiet" onClick={() => onChange(null)}>
                    {say(words.remove)}
                  </Button>
                ) : null}
              </span>
            ) : null}
          </div>
          {error ? <p role="alert">{error}</p> : hint ? <p>{hint}</p> : null}
        </div>
      )}
      {open ? (
        <Dialog title={say(words.choose)} onClose={close}>
          {/* The chooser often sits in a form: Enter in its search must not save that form. */}
          <div
            className="chooser-dialog"
            onKeyDown={(event) => {
              if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault();
            }}
          >
            {can('media.edit') ? (
              <DropZone onFiles={(files) => void uploads.send(files)} busy={uploads.busy} problems={uploads.problems} />
            ) : null}
            {can('media.view') ? <LibraryGrid onPick={pick} /> : null}
          </div>
        </Dialog>
      ) : null}
    </>
  );
}
