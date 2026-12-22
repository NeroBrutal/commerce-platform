-- A product's picture from the store's media library. It wins over image_url, which stays for older products.
-- The key holds it to a picture of the product's own store.
ALTER TABLE products ADD COLUMN picture_id uuid;
ALTER TABLE products ADD FOREIGN KEY (store_id, picture_id) REFERENCES media (store_id, id);
