// npm run smoke
// Uses the platform ./setup started the way a person does: signs in, opens the demo store, and visits the website.
import { readFileSync } from 'node:fs';

const env = Object.fromEntries(
  [...readFileSync(new URL('../.env', import.meta.url), 'utf8').matchAll(/^([A-Z_]+)=(.*)$/gm)].map((match) => [
    match[1],
    match[2],
  ]),
);
const { DASHBOARD_URL, STOREFRONT_URL, API_URL, ADMIN_EMAIL, ADMIN_PASSWORD } = env;

const jar = new Map();
/** A small browser: keeps cookies for each address and follows redirects. */
async function visit(url, options = {}) {
  for (let hops = 0; hops < 10; hops++) {
    const { host } = new URL(url);
    const cookies = [...(jar.get(host) ?? new Map())].map(([name, value]) => `${name}=${value}`).join('; ');
    const response = await fetch(url, {
      ...options,
      redirect: 'manual',
      headers: { ...options.headers, cookie: cookies },
    });
    for (const line of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line);
      if (!jar.has(host)) jar.set(host, new Map());
      if (value === '' || /max-age=0|expires=thu, 01 jan 1970/i.test(line)) jar.get(host).delete(name);
      else jar.get(host).set(name, value);
    }
    const to = response.headers.get('location');
    if (!to) return { status: response.status, url, body: await response.text(), headers: response.headers };
    url = new URL(to, url).toString();
    options = {};
  }
  throw new Error('Too many redirects');
}

let failed = 0;
function check(what, ok, detail = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${what}${ok ? '' : `  ${detail}`}`);
  if (!ok) failed++;
}

const signIn = await visit(`${DASHBOARD_URL}/`);
const form = /<form[^>]+action="([^"]+)"/.exec(signIn.body)?.[1]?.replaceAll('&amp;', '&');
check('the dashboard asks for a sign-in', Boolean(form), `${signIn.status} at ${signIn.url}`);
if (!form) process.exit(1);

const post = (fields) => ({
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(fields),
});
const wrong = await visit(form, post({ username: ADMIN_EMAIL, password: 'not-the-password' }));
check('a wrong password is refused', wrong.url.startsWith(env.AUTH_URL), wrong.url);
const again = /<form[^>]+action="([^"]+)"/.exec(wrong.body)[1].replaceAll('&amp;', '&');
const home = await visit(again, post({ username: ADMIN_EMAIL, password: ADMIN_PASSWORD }));
check(
  'the first admin signs in',
  home.status === 200 && home.url.startsWith(DASHBOARD_URL),
  `${home.status} ${home.url}`,
);
check(
  'no token reaches the browser',
  !home.body.includes('eyJ') && ![...jar.get(new URL(DASHBOARD_URL).host).values()].some((v) => v.startsWith('eyJ')),
);

const me = JSON.parse((await visit(`${DASHBOARD_URL}/api/me`)).body);
const store = me.stores?.[0];
check('the demo store is there', Boolean(store), JSON.stringify(me).slice(0, 200));
const read = async (path) => JSON.parse((await visit(`${DASHBOARD_URL}/api/stores/${store.id}${path}`)).body);
check('it has orders', (await read('/orders')).items?.length > 0);
let counted = false;
for (let i = 0; i < 20 && !counted; i++) {
  counted = (await read('/customers?limit=100')).items?.some((customer) => customer.orderCount > 0);
  if (!counted) await new Promise((resolve) => setTimeout(resolve, 1000));
}
check('the worker has counted them for each customer', counted);

const foreign = await visit(`${DASHBOARD_URL}/api/stores/${store.id}`, {
  method: 'PATCH',
  headers: { origin: 'https://elsewhere.example', 'content-type': 'application/json' },
  body: '{"name":"Taken over"}',
});
check('another website cannot act for the signed-in person', foreign.status === 403, String(foreign.status));

const shop = await visit(`${STOREFRONT_URL}/en`);
check('the website shows products', shop.status === 200 && shop.body.includes('/en/products/'), String(shop.status));
check('the website keeps its key to itself', !shop.body.includes(env.DEMO_WEBSITE_KEY));
check('the website speaks Arabic', (await visit(`${STOREFRONT_URL}/ar`)).body.includes('dir="rtl"'));
check('the API documents itself', (await visit(`${API_URL}/docs-json`)).body.includes('/v1/me'));

const out = await visit(`${DASHBOARD_URL}/auth/logout`, { method: 'POST', headers: { origin: DASHBOARD_URL } });
await visit(JSON.parse(out.body).to);
check('signing out ends the session', (await visit(`${DASHBOARD_URL}/api/me`)).status === 401);

process.exit(failed ? 1 : 0);
