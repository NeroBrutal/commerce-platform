import { CurrentShop, CurrentStaff, Endpoint, Input, listQuery, pageOf, type Shop, type Staff } from '@commerce/core';
import { Controller, Get, Inject, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { productChange, productInput, productQuery, ProductsService, productView } from './products.service.js';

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
    const { items, nextCursor } = await this.products.list(staff.storeId, query);
    return { items: items.map((product) => this.products.view(product)), nextCursor };
  }

  @Post()
  @Endpoint({
    summary: 'Add a product',
    access: EDIT,
    risk: 'change',
    body: productInput,
    returns: productView,
    status: 201,
  })
  async add(@CurrentStaff() staff: Staff, @Input('body') input: z.output<typeof productInput>) {
    return this.products.view(await this.products.add(staff, input));
  }

  @Get(':id')
  @Endpoint({ summary: 'One product', access: VIEW, risk: 'read', returns: productView })
  async read(@CurrentStaff() staff: Staff, @Param('id', ParseUUIDPipe) id: string) {
    return this.products.view(await this.products.read(staff.storeId, id));
  }

  @Patch(':id')
  @Endpoint({ summary: 'Change a product', access: EDIT, risk: 'change', body: productChange, returns: productView })
  async change(
    @CurrentStaff() staff: Staff,
    @Param('id', ParseUUIDPipe) id: string,
    @Input('body') input: z.output<typeof productChange>,
  ) {
    return this.products.view(await this.products.change(staff, id, input));
  }
}

const shopProduct = productView.pick({
  id: true,
  slug: true,
  title: true,
  description: true,
  price: true,
  pictureUrl: true,
});
const shopQuery = listQuery.pick({ limit: true, after: true });

@ApiTags('Website')
@Controller('shop/products')
export class ShopProductsController {
  constructor(@Inject(ProductsService) private readonly products: ProductsService) {}

  @Get()
  @Endpoint({ summary: 'Products on sale', access: 'website', query: shopQuery, returns: pageOf(shopProduct) })
  async list(@CurrentShop() shop: Shop, @Input('query') query: z.output<typeof shopQuery>) {
    const { items, nextCursor } = await this.products.shopList(shop.storeId, query);
    return { items: items.map((product) => this.products.view(product)), nextCursor };
  }

  @Get(':slug')
  @Endpoint({ summary: 'One product on sale', access: 'website', returns: shopProduct })
  async read(@CurrentShop() shop: Shop, @Param('slug') slug: string) {
    return this.products.view(await this.products.shopRead(shop.storeId, slug));
  }
}
