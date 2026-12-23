import {
  countryName,
  defineDashboard,
  FigureChart,
  Empty,
  List,
  Page,
  Panel,
  queryOf,
  SearchBox,
  useDashboard,
  useList,
  type Text,
} from '@commerce/ui';
import { Users } from 'lucide-react';

interface Customer {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  city: string | null;
  country: string;
  orderCount: number;
  totalSpent: number;
}

const text = {
  customers: { en: 'Customers', ar: 'العملاء' },
  search: { en: 'Search by name, email or phone', ar: 'البحث بالاسم أو البريد أو الهاتف' },
  name: { en: 'Name', ar: 'الاسم' },
  contact: { en: 'Contact', ar: 'التواصل' },
  place: { en: 'Place', ar: 'المكان' },
  orders: { en: 'Orders', ar: 'الطلبات' },
  spent: { en: 'Spent', ar: 'إجمالي الشراء' },
  none: { en: 'No customers yet', ar: 'لا يوجد عملاء بعد' },
  noneNote: { en: 'People appear here after their first order.', ar: 'يظهر العملاء هنا بعد طلبهم الأول.' },
  noMatch: { en: 'Nobody matches this search', ar: 'لا أحد يطابق هذا البحث' },
} satisfies Record<string, Text>;

function Customers() {
  const { say, money, number, at, go, query, language } = useDashboard();
  const search = query.get('search') ?? '';
  const customers = useList<Customer>(at(`/customers${queryOf({ search })}`));
  return (
    <Page title={say(text.customers)}>
      <Panel>
        <div className="toolbar">
          <SearchBox
            label={say(text.search)}
            value={search}
            onChange={(value) => go(`/customers${queryOf({ search: value })}`, { replace: true })}
          />
        </div>
        <List
          label={say(text.customers)}
          from={customers}
          columns={[
            { label: say(text.name), show: (customer) => <strong>{customer.name}</strong> },
            {
              label: say(text.contact),
              wide: true,
              show: ({ email, phone }) => (
                <span className="soft" dir="ltr">
                  {email ?? phone ?? '–'}
                </span>
              ),
            },
            {
              label: say(text.place),
              wide: true,
              show: ({ city, country }) => (city ? `${city}, ` : '') + countryName(country, language),
            },
            { label: say(text.orders), end: true, show: (customer) => number(customer.orderCount) },
            { label: say(text.spent), end: true, show: (customer) => money(customer.totalSpent) },
          ]}
          empty={
            search ? <Empty title={say(text.noMatch)} /> : <Empty title={say(text.none)}>{say(text.noneNote)}</Empty>
          }
        />
      </Panel>
    </Page>
  );
}

export default defineDashboard({
  screens: [
    { path: '/customers', label: text.customers, icon: Users, permission: 'customers.view', component: Customers },
  ],
  home: { permission: 'customers.view', component: () => <FigureChart id="customers.new" area={false} /> },
});
