import { Button, Empty, Page, PeriodPicker, useDashboard, type ModuleDashboard, type Text } from '@commerce/ui';

const text = {
  empty: { en: 'Nothing to show yet', ar: 'لا يوجد ما يُعرض بعد' },
  note: {
    en: 'Switch on the apps this store needs, and their figures appear here.',
    ar: 'شغّل التطبيقات التي يحتاجها المتجر لتظهر أرقامها هنا.',
  },
  apps: { en: 'See the apps', ar: 'عرض التطبيقات' },
} satisfies Record<string, Text>;

export function Home({ modules }: { modules: ModuleDashboard[] }) {
  const { say, own, can, go, store } = useDashboard();
  const parts = modules.flatMap(({ home }) => (home && can(home.permission) ? [home.component] : []));
  return (
    <Page title={store.name} note={own(store.brand.tagline)}>
      {parts.length > 0 ? (
        <div className="stack">
          {/* One period for every figure below it. */}
          <PeriodPicker />
          {parts.map((Part, i) => (
            <Part key={i} />
          ))}
        </div>
      ) : (
        <Empty
          title={say(text.empty)}
          action={can('store.edit') ? <Button onClick={() => go('/apps')}>{say(text.apps)}</Button> : undefined}
        >
          {say(text.note)}
        </Empty>
      )}
    </Page>
  );
}
