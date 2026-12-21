declare namespace App {
  interface Locals {
    /** Set on every page and API call; null when nobody is signed in. */
    session: import('./server/sessions.js').Session | null;
  }
}
