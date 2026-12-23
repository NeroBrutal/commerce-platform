import {
  CurrentShop,
  CurrentStaff,
  Endpoint,
  Input,
  listQuery,
  pageOf,
  pictureView,
  type Shop,
  type Staff,
} from '@commerce/core';
import { Controller, Get, Inject, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  productChange,
  productDetail,
  productInput,
  productQuery,
  ProductsService,
  productView,
} from './products.service.js';
import { optionsInput, variantsChange } from './variants.js';

const VIEW = { permission: 'products.view' };
const EDIT = { permission: 'products.edit' };

@ApiTags('Products')
@Controller('stores/:storeId/products')
export class ProductsController {
  constructor(@Inject(ProductsService) private readonly products: ProductsService) {}

  @Get()
  @Endpoint({
    summary: 'Products, newest first',
    access: VIEW,
    risk: 'read',
    query: productQuery,
    returns: pageOf(productView),
  })
  async list(@CurrentStaff() staff: Staff, @Input('query') query: z.output<typeof productQuery>) {
    return this.products.list(staff.storeId, query);
  }

  @Post()
  @Endpoint({
    summary: 'Add a product',
    access: EDIT,
    risk: 'change',
    body: productInput,
    returns: productDetail,
    status: 201,
  })
  async add(@CurrentStaff() staff: Staff, @Input('body') input: z.output<typeof productInput>) {
    return this.products.add(staff, input);
  }

  @Get(':id')
  @Endpoint({
    summary: 'One product, with its options and variants',
    access: VIEW,
    risk: 'read',
    returns: productDetail,
  })
  async read(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.products.read(staff.storeId, id);
  }

  @Patch(':id')
  @Endpoint({ summary: 'Change a product', access: EDIT, risk: 'change', body: productChange, returns: productDetail })
  async change(
    @CurrentStaff() staff: Staff,
    @Param('id', ParseUUIDPipe) id: string,
    @Input('body') input: z.output<typeof productChange>,
  ) {
    return this.products.change(staff, id, input);
  }

  @Put(':id/options')
  @Endpoint({
    summary:
      'Set what a product comes in, such as Colour and Size, at most 3 options. Give every option and value it keeps, with its id; ' +
      'leave one out to take it away. Its variants follow: a new value adds its choices, on sale at the product’s price',
    access: EDIT,
    risk: 'change',
    body: optionsInput,
    returns: productDetail,
  })
  async setOptions(
    @CurrentStaff() staff: Staff,
    @Param('id', ParseUUIDPipe) id: string,
    @Input('body') input: z.output<typeof optionsInput>,
  ) {
    return this.products.setOptions(staff, id, input);
  }

  @Patch(':id/variants')
  @Endpoint({
    summary: 'Change some of a product’s variants at once: SKU, barcode, own price, picture, and whether each is sold',
    access: EDIT,
    risk: 'change',
    body: variantsChange,
    returns: productDetail,
  })
  async changeVariants(
    @CurrentStaff() staff: Staff,
    @Param('id', ParseUUIDPipe) id: string,
    @Input('body') input: z.output<typeof variantsChange>,
  ) {
    return this.products.changeVariants(staff, id, input);
  }
}

const shopPicture = pictureView.pick({ width: true, height: true, sizes: true });
const shopProduct = productView
  .pick({ id: true, slug: true, title: true, description: true, price: true, pictureUrl: true })
  .extend({
    /** Each width of the picture, for a srcset. Null for a product with only an address. */
    picture: shopPicture.nullable(),
  });
/** One product on its page: what it comes in, and each variant on sale. */
const shopDetail = shopProduct.extend({
  options: z.array(
    z.object({
      id: z.string(),
      name: z.record(z.string(), z.string()),
      kind: z.enum(['plain', 'colour']),
      values: z.array(
        z.object({
          id: z.string(),
          name: z.record(z.string(), z.string()),
          swatch: z.string().nullable(),
          picture: shopPicture.nullable(),
        }),
      ),
    }),
  ),
  variants: z.array(
    z.object({
      id: z.string(),
      values: z.array(z.string()),
      title: z.record(z.string(), z.string()),
      price: z.number(),
      picture: shopPicture.nullable(),
    }),
  ),
});

const pictureOf = (picture: z.output<typeof pictureView> | null) =>
  picture && { width: picture.width, height: picture.height, sizes: picture.sizes };

/** What a website sees of a product: never its status, notes or the library's names. */
const shopView = (product: z.output<typeof productView>): z.output<typeof shopProduct> => ({
  id: product.id,
  slug: product.slug,
  title: product.title,
  description: product.description,
  price: product.price,
  pictureUrl: product.pictureUrl,
  picture: pictureOf(product.picture),
});
/** Its variants not on sale are left out, and the values only they have. */
const shopDetailView = (product: z.output<typeof productDetail>): z.output<typeof shopDetail> => {
  const sold = product.variants.filter((variant) => variant.status === 'active');
  const used = new Set(sold.flatMap((variant) => variant.values));
  return {
    ...shopView(product),
    options: product.options.map((option) => ({
      id: option.id,
      name: option.name,
      kind: option.kind,
      values: option.values
        .filter((value) => used.has(value.id))
        .map((value) => ({ id: value.id, name: value.name, swatch: value.swatch, picture: pictureOf(value.picture) })),
    })),
    variants: sold.map((variant) => ({
      id: variant.id,
      values: variant.values,
      title: variant.title,
      price: variant.sellsFor,
      picture: pictureOf(variant.picture),
    })),
  };
};
const shopQuery = listQuery.pick({ limit: true, after: true });

@ApiTags('Website')
@Controller('shop/products')
export class ShopProductsController {
  constructor(@Inject(ProductsService) private readonly products: ProductsService) {}

  @Get()
  @Endpoint({ summary: 'Products on sale', access: 'website', query: shopQuery, returns: pageOf(shopProduct) })
  async list(@CurrentShop() shop: Shop, @Input('query') query: z.output<typeof shopQuery>) {
    const { items, nextCursor } = await this.products.shopList(shop.storeId, query);
    return { items: items.map(shopView), nextCursor };
  }

  @Get(':slug')
  @Endpoint({ summary: 'One product on sale, with what it comes in', access: 'website', returns: shopDetail })
  async read(@CurrentShop() shop: Shop, @Param('slug') slug: string) {
    return shopDetailView(await this.products.shopRead(shop.storeId, slug));
  }
}
