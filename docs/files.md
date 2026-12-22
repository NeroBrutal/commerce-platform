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

What comes next: pictures turned into WebP in a few sizes (3.12), a media library for each store (3.13), and a store
keeping its files in its own bucket (3.14).
