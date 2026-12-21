import { defineModule } from '@commerce/core';
import { demoProducts } from './server/demo.js';
import { ProductsController, ShopProductsController } from './server/products.controller.js';
import { ProductsService } from './server/products.service.js';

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
  providers: [ProductsService],
  demo: demoProducts,
});
