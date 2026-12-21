import {
  api,
  ApiError,
  Badge,
  Button,
  Choices,
  countryName,
  defineDashboard,
  Empty,
  Facts,
  Link,
  List,
  Page,
  Panel,
  queryOf,
  Ready,
  SearchBox,
  useApi,
  useDashboard,
  useList,
  type Listed,
  type Text,
  type Tone,
} from '@commerce/ui';
import { ReceiptText } from 'lucide-react';
import { useState, type ReactNode } from 'react';

type Status = 'new' | 'confirmed' | 'shipped' | 'delivered' | 'cancelled';
interface OrderRow {
  id: string;
  number: number;
  status: Status;
  paymentMethod: 'cash_on_delivery' | 'card';
  currency: string;
  total: number;
  placedAt: string;
  customerName: string;
}
interface Order extends Omit<OrderRow, 'customerName'> {
  customer: { name: string; email: string | null; phone: string | null; city: string | null; country: string };
  lines: { id: string; title: Partial<Text>; unitPrice: number; quantity: number }[];
  next: Status[];
}

const text = {
  orders: { en: 'Orders', ar: 'الطلبات' },
  order: { en: 'Order', ar: 'الطلب' },
  search: { en: 'Search by number or name', ar: 'البحث بالرقم أو الاسم' },
  status: { en: 'Status', ar: 'الحالة' },
  all: { en: 'All', ar: 'الكل' },
  customer: { en: 'Customer', ar: 'العميل' },
  placed: { en: 'Placed', ar: 'تاريخ الطلب' },
  payment: { en: 'Payment', ar: 'الدفع' },
  total: { en: 'Total', ar: 'الإجمالي' },
  product: { en: 'Product', ar: 'المنتج' },
  quantity: { en: 'Quantity', ar: 'الكمية' },
  price: { en: 'Price', ar: 'السعر' },
  name: { en: 'Name', ar: 'الاسم' },
  email: { en: 'Email', ar: 'البريد الإلكتروني' },
  phone: { en: 'Phone', ar: 'الهاتف' },
  place: { en: 'Place', ar: 'المكان' },
  none: { en: 'No orders yet', ar: 'لا توجد طلبات بعد' },
  noneNote: { en: 'Orders from your website appear here.', ar: 'تظهر هنا الطلبات القادمة من موقعك.' },
  noMatch: { en: 'No order matches', ar: 'لا يوجد طلب مطابق' },
  noMatchNote: { en: 'Try another word or status.', ar: 'جرّب كلمة أو حالة أخرى.' },
  month: { en: 'The last 30 days', ar: 'آخر 30 يوماً' },
  sales: { en: 'Sales', ar: 'المبيعات' },
  waiting: { en: 'Waiting to be confirmed', ar: 'بانتظار التأكيد' },
  newest: { en: 'Newest orders', ar: 'أحدث الطلبات' },
  seeAll: { en: 'See all', ar: 'عرض الكل' },
  moved: { en: 'Order updated', ar: 'تم تحديث الطلب' },
} satisfies Record<string, Text>;

const statuses: Record<Status, { label: Text; action: Text; tone: Tone }> = {
  new: { label: { en: 'New', ar: 'جديد' }, action: { en: 'New', ar: 'جديد' }, tone: 'waiting' },
  confirmed: {
    label: { en: 'Confirmed', ar: 'مؤكد' },
    action: { en: 'Confirm order', ar: 'تأكيد الطلب' },
    tone: 'moving',
  },
  shipped: {
    label: { en: 'Shipped', ar: 'تم الشحن' },
    action: { en: 'Mark as shipped', ar: 'تحديد كمشحون' },
    tone: 'moving',
  },
  delivered: {
    label: { en: 'Delivered', ar: 'تم التسليم' },
    action: { en: 'Mark as delivered', ar: 'تحديد كمسلّم' },
    tone: 'good',
  },
  cancelled: { label: { en: 'Cancelled', ar: 'ملغى' }, action: { en: 'Cancel order', ar: 'إلغاء الطلب' }, tone: 'bad' },
};
const payments: Record<OrderRow['paymentMethod'], Text> = {
  cash_on_delivery: { en: 'Cash on delivery', ar: 'الدفع عند الاستلام' },
  card: { en: 'Card', ar: 'بطاقة' },
};

function StatusBadge({ status }: { status: Status }) {
  const { say } = useDashboard();
  return <Badge tone={statuses[status].tone}>{say(statuses[status].label)}</Badge>;
}

function Orders({ rest: [id] }: { rest: string[] }) {
  return id ? <OrderPage key={id} id={id} /> : <OrderList />;
}

function OrderList() {
  const { say, at, go, query } = useDashboard();
  const search = query.get('search') ?? '';
  const status = (query.get('status') ?? '') as Status | '';
  const orders = useList<OrderRow>(at(`/orders${queryOf({ search, status })}`));
  const show = (change: object) => go(`/orders${queryOf({ search, status, ...change })}`, { replace: true });
  return (
    <Page title={say(text.orders)}>
      <Panel>
        <div className="toolbar">
          <Choices
            label={say(text.status)}
            value={status}
            onChange={(value) => show({ status: value })}
            options={[
              { value: '', label: say(text.all) },
              ...Object.entries(statuses).map(([value, { label }]) => ({ value: value as Status, label: say(label) })),
            ]}
          />
          <SearchBox label={say(text.search)} value={search} onChange={(value) => show({ search: value })} />
        </div>
        <OrderTable
          orders={orders}
          empty={
            search || status ? (
              <Empty title={say(text.noMatch)}>{say(text.noMatchNote)}</Empty>
            ) : (
              <Empty title={say(text.none)}>{say(text.noneNote)}</Empty>
            )
          }
        />
      </Panel>
    </Page>
  );
}

function OrderTable({ orders, empty }: { orders: Listed<OrderRow>; empty: ReactNode }) {
  const { say, money, date } = useDashboard();
  return (
    <List
      label={say(text.orders)}
      from={orders}
      open={(order) => `/orders/${order.id}`}
      columns={[
        { label: say(text.order), show: (order) => <bdi dir="ltr">#{order.number}</bdi> },
        { label: say(text.customer), show: (order) => order.customerName },
        { label: say(text.status), show: (order) => <StatusBadge status={order.status} /> },
        { label: say(text.payment), wide: true, show: (order) => say(payments[order.paymentMethod]) },
        { label: say(text.placed), wide: true, show: (order) => <span className="soft">{date(order.placedAt)}</span> },
        { label: say(text.total), end: true, show: (order) => money(order.total, order.currency) },
      ]}
      empty={empty}
    />
  );
}

function OrderPage({ id }: { id: string }) {
  const { say, own, money, number, time, at, can, notify, language } = useDashboard();
  const order = useApi<Order>(at(`/orders/${id}`));
  const [busy, setBusy] = useState(false);
  const move = async (status: Status) => {
    setBusy(true);
    try {
      order.set(await api<Order>('POST', at(`/orders/${id}/move`), { status }));
      notify(say(text.moved));
    } catch (error) {
      notify((error as ApiError).message);
      order.reload();
    } finally {
      setBusy(false);
    }
  };
  const back = { to: '/orders', label: say(text.orders) };
  if (!order.data) {
    return (
      <Page title={say(text.order)} back={back}>
        <Ready from={order}>{() => null}</Ready>
      </Page>
    );
  }
  const { data } = order;
  return (
    <Page
      back={back}
      title={
        <>
          {say(text.order)} <bdi dir="ltr">#{data.number}</bdi> <StatusBadge status={data.status} />
        </>
      }
      note={time(data.placedAt)}
      actions={
        can('orders.edit')
          ? [...data.next].reverse().map((status) => (
              <Button
                key={status}
                look={status === 'cancelled' ? 'plain' : 'main'}
                busy={busy}
                onClick={() => void move(status)}
              >
                {say(statuses[status].action)}
              </Button>
            ))
          : undefined
      }
    >
      <div className="split">
        <Panel>
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">{say(text.product)}</th>
                  <th scope="col" className="end wide">
                    {say(text.price)}
                  </th>
                  <th scope="col" className="end">
                    {say(text.quantity)}
                  </th>
                  <th scope="col" className="end">
                    {say(text.total)}
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.lines.map((line) => (
                  <tr key={line.id}>
                    <td className="wrap">{own(line.title)}</td>
                    <td className="end wide">{money(line.unitPrice, data.currency)}</td>
                    <td className="end">{number(line.quantity)}</td>
                    <td className="end">{money(line.unitPrice * line.quantity, data.currency)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">{say(text.total)}</th>
                  <td className="wide" />
                  <td />
                  <td className="end">
                    <strong>{money(data.total, data.currency)}</strong>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </Panel>
        <Panel title={say(text.customer)}>
          <div className="panel-body">
            <Facts
              items={[
                [say(text.name), data.customer.name],
                [
                  say(text.email),
                  <bdi key="e" dir="ltr">
                    {data.customer.email ?? '–'}
                  </bdi>,
                ],
                [
                  say(text.phone),
                  <bdi key="p" dir="ltr">
                    {data.customer.phone ?? '–'}
                  </bdi>,
                ],
                [
                  say(text.place),
                  (data.customer.city ? `${data.customer.city}, ` : '') + countryName(data.customer.country, language),
                ],
                [say(text.payment), say(payments[data.paymentMethod])],
              ]}
            />
          </div>
        </Panel>
      </div>
    </Page>
  );
}

function SalesHome() {
  const { say, money, number, at } = useDashboard();
  const summary = useApi<{ orders: number; sales: number; waiting: number }>(at('/orders/summary'));
  const newest = useList<OrderRow>(at('/orders?limit=6'));
  return (
    <>
      <Panel title={say(text.month)}>
        <div className="figures">
          <Ready from={summary}>
            {(data) => (
              <>
                <Link to="/orders" className="figure">
                  <span>{say(text.sales)}</span>
                  <strong>{money(data.sales)}</strong>
                </Link>
                <Link to="/orders" className="figure">
                  <span>{say(text.orders)}</span>
                  <strong>{number(data.orders)}</strong>
                </Link>
                <Link to="/orders?status=new" className="figure">
                  <span>{say(text.waiting)}</span>
                  <strong>{number(data.waiting)}</strong>
                </Link>
              </>
            )}
          </Ready>
        </div>
      </Panel>
      <Panel title={say(text.newest)} action={<Link to="/orders">{say(text.seeAll)}</Link>}>
        <OrderTable
          orders={{ ...newest, more: undefined }}
          empty={<Empty title={say(text.none)}>{say(text.noneNote)}</Empty>}
        />
      </Panel>
    </>
  );
}

export default defineDashboard({
  screens: [{ path: '/orders', label: text.orders, icon: ReceiptText, permission: 'orders.view', component: Orders }],
  home: { permission: 'orders.view', component: SalesHome },
  activity: { 'order.moved': { en: 'updated the order', ar: 'حدّث الطلب' } },
});
