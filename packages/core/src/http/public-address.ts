/** Where browsers reach this API. Files it serves are stored without it, so that moving to another address breaks none. */
export class PublicAddress {
  constructor(
    private readonly url: string,
    /** Where people reach the dashboard: apps that sign in to a store are sent there for a person to allow them. */
    private readonly dashboardUrl?: string,
  ) {}

  /** "/assets/mug.svg" becomes its full address. An address on another site stays as it is. */
  of(file: string | null): string | null {
    return file?.startsWith('/') ? new URL(file, this.url).toString() : file;
  }

  /** The API's own origin, such as https://api.example.com: the name apps that sign in know it by (OAuth issuer). */
  get origin(): string {
    return new URL(this.url).origin;
  }

  /** "/cedar/agents/allow" on the dashboard. */
  dashboard(path: string): string {
    if (!this.dashboardUrl) throw new Error('The dashboard address is not set (DASHBOARD_URL)');
    return new URL(path, this.dashboardUrl).toString();
  }
}
