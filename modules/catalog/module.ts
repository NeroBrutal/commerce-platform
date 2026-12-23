import { defineModule } from '@commerce/core';
import { demoProducts } from './server/demo.js';
import { filters } from './server/figures.js';
import { ProductsController, ShopProductsController } from './server/products.controller.js';
import { productChanged, ProductsService } from './server/products.service.js';
import { ProductVariants } from './server/variants.js';

export default defineModule({
  id: 'catalog',
  name: { en: 'Products', ar: 'المنتجات' },
  summary: { en: 'What you sell: names, prices and pictures.', ar: 'ما تبيعه: الأسماء والأسعار والصور.' },
  area: 'products',
  onByDefault: true,
  permissions: [
    { id: 'products.view', label: { en: 'See products', ar: 'عرض المنتجات' } },
    { id: 'products.edit', label: { en: 'Add and change products', ar: 'إضافة المنتجات وتعديلها' } },
  ],
  controllers: [ProductsController, ShopProductsController],
  providers: [ProductsService, ProductVariants],
  announces: [
    { event: productChanged, label: { en: 'When a product is added or changed', ar: 'عند إضافة منتج أو تعديله' } },
  ],
  filters,
  demo: demoProducts,
});
