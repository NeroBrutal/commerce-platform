import { Badge, useApi, useDashboard, type Loaded, type Text } from '@commerce/ui';
import { useEffect, type ReactNode } from 'react';

/** Where the store keeps its files, and how many are still moving there. */
export interface StorageState {
  /** The store's own storage, or null for the platform's. */
  storage: { id: string; name: Text } | null;
  moving: number;
}

const text = {
  platform: { en: 'the platform’s storage', ar: 'تخزين المنصة' },
  moving: { en: 'Moving', ar: 'جارٍ النقل' },
  movingTo: { en: 'Moving files to {place}: {count} left.', ar: 'جارٍ نقل الملفات إلى {place}: بقي {count}.' },
  meanwhile: {
    en: 'Every picture is shown from where it is until it has moved.',
    ar: 'تظهر كل صورة من مكانها الحالي حتى يكتمل نقلها.',
  },
} satisfies Record<string, Text>;

/** Read again every few seconds while files are moving, so the count goes down on its own. */
export function useStorageState(wanted = true): Loaded<StorageState> {
  const { at } = useDashboard();
  const state = useApi<StorageState>(wanted ? at('/storage') : null);
  const moving = state.data?.moving ?? 0;
  const { reload } = state;
  useEffect(() => {
    if (moving === 0) return;
    const timer = setInterval(reload, 3000);
    return () => clearInterval(timer);
  }, [moving, reload]);
  return state;
}

/** The name of where files are kept, in a sentence. */
export function usePlaceName() {
  const { say } = useDashboard();
  return (state: StorageState) => (state.storage ? say(state.storage.name) : say(text.platform));
}

/** "Moving files to Our R2: 12 left." Nothing while every file is in its place. */
export function FilesMoving({ state, action }: { state: StorageState | undefined; action?: ReactNode }) {
  const { say, number } = useDashboard();
  const place = usePlaceName();
  if (!state || state.moving === 0) return null;
  return (
    <div className="files-moving" role="status">
      <Badge tone="moving">{say(text.moving)}</Badge>
      <p>
        {say(text.movingTo).replace('{place}', place(state)).replace('{count}', number(state.moving))}{' '}
        <span className="soft">{say(text.meanwhile)}</span>
      </p>
      {action}
    </div>
  );
}
