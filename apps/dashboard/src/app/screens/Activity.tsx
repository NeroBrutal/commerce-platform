import { Badge, Button, Empty, Page, Panel, Ready, useDashboard, useList, type Text } from '@commerce/ui';
import { dashboards } from '../modules.js';
import { activity as coreActivity } from '../text.js';

interface Entry {
  id: string;
  actorName: string;
  byAgent: boolean;
  action: string;
  subject: string;
  details: { approvedBy?: string };
  at: string;
}

const text = {
  title: { en: 'Activity', ar: 'النشاط' },
  note: {
    en: 'Every change to this store, and who made it. It cannot be edited or deleted.',
    ar: 'كل تغيير في هذا المتجر ومن أجراه. لا يمكن تعديله أو حذفه.',
  },
  none: { en: 'Nothing has changed yet', ar: 'لا توجد تغييرات بعد' },
  more: { en: 'Show more', ar: 'عرض المزيد' },
  agent: { en: 'Agent', ar: 'وكيل' },
  approvedBy: { en: 'approved by', ar: 'بموافقة' },
} satisfies Record<string, Text>;

const meanings: Record<string, Text> = Object.assign(
  {},
  coreActivity,
  ...Object.values(dashboards).map((module) => module.activity),
);

export function Activity() {
  const { say, time, at } = useDashboard();
  const entries = useList<Entry>(at('/activity'));
  return (
    <Page title={say(text.title)} note={say(text.note)}>
      <Panel>
        <Ready from={{ ...entries, set: () => undefined }}>
          {(list) =>
            list.length === 0 ? (
              <Empty title={say(text.none)} />
            ) : (
              <ol className="log">
                {list.map((entry) => (
                  <li key={entry.id}>
                    <p>
                      <strong>
                        <bdi>{entry.actorName}</bdi>
                      </strong>{' '}
                      {entry.byAgent ? <Badge tone="moving">{say(text.agent)}</Badge> : null}{' '}
                      {/* An app that is no longer installed leaves its entries: they keep their own word for it. */}
                      {meanings[entry.action] ? say(meanings[entry.action]!) : <code>{entry.action}</code>}{' '}
                      <bdi>{entry.subject}</bdi>
                      {entry.details.approvedBy ? (
                        <span className="soft">
                          {' '}
                          · {say(text.approvedBy)} <bdi>{entry.details.approvedBy}</bdi>
                        </span>
                      ) : null}
                    </p>
                    <time dateTime={entry.at}>{time(entry.at)}</time>
                  </li>
                ))}
              </ol>
            )
          }
        </Ready>
        {entries.more ? (
          <div className="table-more">
            <Button look="quiet" busy={entries.loadingMore} onClick={entries.more}>
              {say(text.more)}
            </Button>
          </div>
        ) : null}
      </Panel>
    </Page>
  );
}
