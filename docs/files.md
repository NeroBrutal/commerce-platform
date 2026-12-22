# Files

Pictures, invoices, exports and attachments are kept in a bucket, never in the database. The database keeps only each
file's **key**, and an address is made from the key when the file is shown. Moving to another bucket or provider is
then copying the files and changing the `STORAGE_` settings, with no change to the data.

Any S3-compatible storage works: Cloudflare R2, AWS S3, Backblaze B2, or the storage `./setup` runs on this machine
(SeaweedFS, at http://localhost:5400).

## Keys

A store's file key is always:

```
stores/<store id>/<folder>/…/<random id>.<extension>
stores/0190…d3e0/products/0190…7a21/0193…44f0.webp
```

`fileKey(storeId, ['products', productId], 'webp')` makes one. Every upload gets a new key, so a file is never
overwritten and an old address never shows a new file. Keep the key in a column named `<name>_key`, such as
`image_key`, never an address.

## Two buckets

| Bucket    | For                                        | Who can open a file                                   |
| --------- | ------------------------------------------ | ----------------------------------------------------- |
| `public`  | Product pictures, logos: what shoppers see | Anyone with its address. Nobody can list the bucket   |
| `private` | Invoices, exports, imports, attachments    | Only through a link the platform signs, for 5 minutes |

## In a module

Inject `Storage` and name the store on every call. A key of another store answers exactly like a missing file
(`404 FILE_NOT_FOUND`), so a module can never reach another store's files, even with a wrong key. Never use a storage
SDK directly.

```ts
constructor(@Inject(Storage) private readonly storage: Storage) {}

const key = fileKey(staff.storeId, ['exports'], 'csv');
await this.storage.save(staff.storeId, 'private', key, { body, contentType: 'text/csv' });
const link = await this.storage.link(staff.storeId, key); // works for 5 minutes

this.storage.publicUrl(product.imageKey); // a public file's address
```

A file can be at most 50 MB (`413 FILE_TOO_BIG`). Public files are sent with a cache time of a year: their key never
changes, so a browser or CDN can keep them. Tests use `MemoryStorage`, which keeps files in memory.

## Pictures

`POST /v1/stores/:storeId/pictures` takes a picture as the request's body itself (`Content-Type: image/jpeg`, `image/png`,
`image/webp`, `image/avif` or `image/gif`), not a form, with an optional `?name=` to show in Activity. It needs the
permission `media.edit` (Owner and Manager have it). The picture is:

- **checked by what it is**, never by its name: SVG, HEIC and anything that is not a picture answer `415 NOT_A_PICTURE`;
- **limited** to 20 MB (`413 FILE_TOO_BIG`) and 40 million pixels (`422 PICTURE_TOO_LARGE`), checked from its header
  before it is opened, so a small file cannot claim a huge picture;
- **turned upright** the way the camera held it, then **kept as WebP** 160, 480 and 1200 pixels wide (never enlarged),
  with **nothing of its hidden details**: no location, camera, date or colour profile;
- kept in the public bucket, one folder per picture.

```
stores/<store id>/pictures/<random id>/160.webp   thumbnails
stores/<store id>/pictures/<random id>/480.webp   lists
stores/<store id>/pictures/<random id>/1200.webp  a product's own page
```

The answer is the picture as the media library holds it: its `id`, `name`, key
(`stores/<store id>/pictures/<random id>`), largest size, and the address of each width. The data is read only after the
access check, and the dashboard passes pictures on up to the same 20 MB. Uploads are not a tool for agents: an agent's
JSON cannot carry a file.

## The media library

Every upload goes into the store's media library (tables `media` and `media_uses`, held to one store like every other
store table). It knows each file's name, size, uploader and date, and **where it is used**: "Stoneware mug, main
picture", "Store logo". So nothing is deleted from under a page:

- **Taking a picture off** a product or the logo ends only that use. The file stays in the library.
- **Deleting** is done on purpose, from the library, and is refused while anything uses the file
  (`409 MEDIA_IN_USE`, naming what uses it). It removes the file's sizes from the bucket too.

| Endpoint                                    | Permission   | For agents                 |
| ------------------------------------------- | ------------ | -------------------------- |
| `GET /stores/:storeId/media`                | `media.view` | yes                        |
| `GET /stores/:storeId/media/:id`            | `media.view` | yes                        |
| `PATCH /stores/:storeId/media/:id` (rename) | `media.edit` | yes                        |
| `DELETE /stores/:storeId/media/:id`         | `media.edit` | after a person approves it |

The list takes `search` (by name), `used=used|unused`, `limit` and `after`. Owner, Manager and Viewer may see the
library; Owner and Manager may upload, rename and delete.

**Products and the logo.** A product's `pictureId` and a store's `logoPictureId` name a library picture. Answers carry
`picture` (or `logo`) with every width, and a product's `pictureUrl` is then its largest width. A product or logo saved
before with an address (`imageUrl`, `brand.logoUrl`) keeps showing it until a library picture is set. Websites get every
width (`picture.sizes`), for a `srcset`. A picture of another store is refused (`422`), and the database refuses it too.

**In a module.** Keep the picture's id in your table, with a key to `media (store_id, id)`, and record the use in the same
transaction as your change. Inject `MediaLibrary`:

```ts
const where = { owner: 'catalog', subject: `product:${product.id}`, place: 'main', label: nameOf(product.title) };
const picture = await this.library.use(tx, pictureId, where); // undefined: not a picture of this store
await this.library.release(tx, where); // taken off: the file stays
await this.library.relabel(tx, where, newName); // when the thing is renamed
const pictures = await this.library.pictures(tx, ids); // to show them, with every width
```

On the screens, `PictureChooser` from `@commerce/ui` picks a library picture or uploads one, and the module tells the
"Pictures & files" screen where its uses are: `defineDashboard({ media: { link, places } })`.

## On a server

Set in `.env`:

| Setting                                           | What                                                                                                                                                                   |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `STORAGE_ENDPOINT`                                | Where the API reaches the storage, such as `https://<account>.r2.cloudflarestorage.com` or `https://s3.eu-central-1.amazonaws.com`. Empty: the storage on this machine |
| `STORAGE_URL`                                     | Where people reach it, for private files' links, if not the endpoint                                                                                                   |
| `STORAGE_PUBLIC_URL`                              | The public bucket's address, or a CDN in front of it                                                                                                                   |
| `STORAGE_REGION`                                  | Such as `auto` for R2, `eu-central-1` for S3                                                                                                                           |
| `STORAGE_ACCESS_KEY`, `STORAGE_SECRET`            | A key for these two buckets only                                                                                                                                       |
| `STORAGE_PUBLIC_BUCKET`, `STORAGE_PRIVATE_BUCKET` | The buckets' names                                                                                                                                                     |
| `STORAGE_MAKE_BUCKETS=false`                      | Make the buckets by hand at the provider instead                                                                                                                       |

At the provider, make both buckets, let anyone read the public one's files (never list them), and keep the private one
closed. The API checks both buckets when it starts, and does not start without them.

What comes next: a store keeping its files in its own bucket (3.14).
