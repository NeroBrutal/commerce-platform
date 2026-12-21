/** Where browsers reach this API. Files it serves are stored without it, so that moving to another address breaks none. */
export class PublicAddress {
  constructor(private readonly url: string) {}

  /** "/assets/mug.svg" becomes its full address. An address on another site stays as it is. */
  of(file: string | null): string | null {
    return file?.startsWith('/') ? new URL(file, this.url).toString() : file;
  }
}
