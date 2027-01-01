import { DOCUMENT, inject, Injectable, signal } from '@angular/core';

/** Chrome's offer to install the page, kept until the reader takes it. */
interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ readonly outcome: 'accepted' | 'dismissed' }>;
}

/**
 * How Tinfirm gets onto the reader's home screen (ADR-0145): `button` where the browser installs it
 * when asked (Chrome, Edge, Samsung Internet), `share` on an iPhone or iPad, where only its Share
 * menu does, and null where it is installed already or cannot be.
 */
export type InstallWay = 'button' | 'share' | null;

/**
 * Installing the app. The browser makes its offer once, early in a page's life, so the app creates
 * this service as it starts (`app.config`); the offer waits here for the "Install" button.
 */
@Injectable({ providedIn: 'root' })
export class InstallApp {
  private readonly window = inject(DOCUMENT).defaultView;
  private offer: InstallPrompt | null = null;

  private readonly wayNow = signal<InstallWay>(
    // Only Safari on an iPhone or iPad has `standalone`; true from the home screen.
    (this.window?.navigator as { standalone?: boolean } | undefined)?.standalone === false
      ? 'share'
      : null,
  );
  readonly way = this.wayNow.asReadonly();

  constructor() {
    this.window?.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      this.offer = event as InstallPrompt;
      this.wayNow.set('button');
    });
    this.window?.addEventListener('appinstalled', () => this.taken());
  }

  /** Asks the browser to install the app; it shows its own question. */
  async install(): Promise<void> {
    const offer = this.offer;
    if (!offer) return;
    await offer.prompt();
    // An offer is good for one question; the browser makes another on a later visit.
    await offer.userChoice;
    this.taken();
  }

  private taken(): void {
    this.offer = null;
    this.wayNow.set(null);
  }
}
