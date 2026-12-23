# Variants

A product can come in **options**, such as Colour and Size. Each choice of one value per option is a **variant**, and
the variant is what is really sold: it has its own SKU, barcode, price and picture, and an order line names it.

Every product has variants. A product without options has one, with no values; it is hidden in the dashboard and on the
website, and orders still name it. So what is sold is always a variant, whatever the product.

## What there is

| Table                   | One row per                     | Holds                                                                            |
| ----------------------- | ------------------------------- | -------------------------------------------------------------------------------- |
| `product_options`       | option of a product, at most 3  | its name in each language, its place, its kind (`plain`, or `colour`)            |
| `product_option_values` | value of an option, at most 100 | its name in each language, its place; for a colour, a swatch and a picture       |
| `variants`              | variant of a product, up to 500 | its values, its name ("Navy / 50 × 50 cm"), SKU, barcode, price, picture, status |

- **Price:** a variant's own price, or null for the product's. `sellsFor` in what the API answers is the one that holds.
- **Picture:** a variant's own, or its colour's, or none (the product's picture is shown then).
- **SKU:** unique in the store among the variants not removed. Two stores may use the same SKU.
- **Status:** `active` is on sale; `archived` is kept but not sold; `removed` is a variant that orders name but whose
  values the product no longer has. A removed variant is never shown; it is kept only so its orders stay as they were.

## Setting options

`PUT /v1/stores/:storeId/products/:id/options` takes every option the product keeps, in order, each with its values in
order. Give the `id` of an option or value that stays; one without an id is new; one left out is taken away.

The variants follow:

- Each choice gets a variant, in the order of the options and values.
- A variant that still has a choice keeps it, with its SKU, price and picture. Its name follows its values.
- A new option gives every variant its first value, so the variants a product had are kept.
- Taking a value away takes away its variants. Taking an option away merges the variants that differed only by it: the
  first of each keeps its place.
- A variant taken away is deleted, unless orders name it: then it is kept as `removed`.
- With no options at all, the product is sold as one variant again.

At most 3 options, 100 values each and 500 variants; names are unique within the product and within each option.

`PATCH /v1/stores/:storeId/products/:id/variants` changes some variants at once: SKU, barcode, price (null for the
product's), picture, and `active` or `archived`.

Both are written in the activity (`product.options-changed`, `product.variants-changed`) and offered to agents as
tools, like every endpoint.

## In the dashboard

A product's page has two panels below its details:

- **Options:** each option with its values as chips, and a colour's swatch. _Add option_ and _Edit_ open a window:
  the name in each of the store's languages; _Names_ or _Colours_; the values, each with its name in every language,
  and for colours a swatch (guessed from a common colour name, such as Navy or كحلي) and a picture. Type several values
  at once with commas. The window says how many variants the options make. _Remove option_ asks first.
- **Variants:** a filter by each option's value (kept in the address, so a link shows the same variants), and a grid
  with each variant's picture, SKU, barcode, price (empty for the product's) and whether it is on sale. Tick variants
  to change them together: set a price, fill SKUs from a pattern such as `CUSH-{Colour}-{Size}` (option names in
  braces become each variant's values, `{n}` a number), or start or stop selling them. _Save variants_ saves every
  change at once.

A product without options shows its SKU and barcode with its details instead.

## Ordering

An order line is given a `variantId`, or a `productId` for a product without options. A product with options and no
variant is refused ("Choose which Linen cushion it is"), and so is a variant or product not on sale. The line keeps the
variant and a copy of its name and SKU as they were, so changing the product never rewrites an order.

## On the website

`GET /v1/shop/products/:slug` adds the options, with only the values some variant on sale has, and each active
variant: its values, name, price and picture. SKUs, barcodes and archived variants are not shown.

The product page shows each colour option as swatches and every other option as buttons, with the chosen value named
above them. Each choice is a link to that variant (`?variant=<id>`; the first variant has none), so the page works
without scripts, a chosen variant can be shared, and the price, picture and page title are the variant's. A value that
is sold only with other values of the other options has a dashed edge: choosing it changes those too. The canonical
address stays the product's, and search engines get the range of prices when variants cost differently.

## Figures and reports

Each order line also keeps its variant's values with their options' names, as they were when it was ordered
(`choices`: Colour Navy, Size 50 × 50 cm).

- The sales report groups by **Variant** ("Linen cushion – Navy / 50 × 50 cm") and by **Option** ("Colour: Navy"). An
  option value is the same across products when its option and value are named alike, in English else Arabic, whatever
  the capitals and spaces: two products' Colour: Navy are one row. By option, a line counts once for each of its values,
  so a Colour row and a Size row hold the same line, and those rows overlap; the report says so. A product without
  options is in no option row.
- Dashboards can show **Best-selling variants**, whose parts do not overlap.
- Names are those of the latest order in the period, as for products. Opening a row lists its orders, counting only
  its lines.
- Both are read from daily summaries, `sales.variants` and `sales.options` ([summaries.md](summaries.md)), with the
  same result as the orders.

## Moving to variants

Catalog migration `003_variants.sql` gave every product its one variant; sales migration `003_variant_lines.sql` pointed
every order line at it, and `004_variant_figures.sql` gave each line its choices. Nothing else changed: a product without options works as before.
