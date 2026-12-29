import { inject, Injectable } from '@angular/core';
import { Api } from '../api/generated/api';
// Each function from its own file: the session, in the initial bundle, signs out through this.
import { deleteMyPushDevice } from '../api/generated/fn/notifications/delete-my-push-device';
import { putMyPushDevice } from '../api/generated/fn/notifications/put-my-push-device';
import type { MyNotifications } from '../api/generated/models';
import { skipAuthRedirect } from './http-context';

/**
 * What push can do in this browser: `ready` to be switched on, or on; `blocked` by the person's or
 * the browser's own setting; `home-screen` on an iPhone or iPad, where Tinfirm has to be opened from
 * the Home Screen; `insecure` without HTTPS; `unsupported` by the browser.
 */
export type PushSupport = 'ready' | 'blocked' | 'home-screen' | 'insecure' | 'unsupported';

/** The person was asked for the permission to show notifications and did not give it. */
export class PushNotAllowed extends Error {}
/** The browser took the permission but would not subscribe: its push service is off or away. */
export class PushUnavailable extends Error {}

const WORKER = '/push-worker.js';
const STORAGE_PREFIX = 'tinfirm.push.';

/** What this browser keeps of a company's subscription, to renew it and to end it at sign-out. */
interface KeptSubscription {
  readonly userId: string;
  readonly deviceId: string;
  readonly endpointHash: string;
  readonly publicKey: string;
}

function scopeOf(companyId: string): string {
  return `/c/${companyId}/`;
}

/** The path of `scopeOf`. */
const SCOPE = /^\/c\/([^/]+)\/$/;

function readKept(companyId: string): KeptSubscription | null {
  try {
    const text = globalThis.localStorage?.getItem(STORAGE_PREFIX + companyId);
    return text ? (JSON.parse(text) as KeptSubscription) : null;
  } catch {
    return null;
  }
}

function writeKept(companyId: string, kept: KeptSubscription | null): void {
  try {
    if (kept) globalThis.localStorage?.setItem(STORAGE_PREFIX + companyId, JSON.stringify(kept));
    else globalThis.localStorage?.removeItem(STORAGE_PREFIX + companyId);
  } catch {
    // Without storage the subscription works and ends at sign-out; it is only not renewed by itself.
  }
}

/** The companies this browser keeps a subscription of. */
function keptCompanies(): string[] {
  try {
    return Object.keys(globalThis.localStorage ?? {})
      .filter((key) => key.startsWith(STORAGE_PREFIX))
      .map((key) => key.slice(STORAGE_PREFIX.length));
  } catch {
    return [];
  }
}

function bytesOf(base64Url: string): Uint8Array<ArrayBuffer> {
  const text = atob(base64Url.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
}

function sameBytes(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a || a.byteLength !== b.length) return false;
  const bytes = new Uint8Array(a);
  return b.every((value, i) => value === bytes[i]);
}

/** The hex SHA-256 of an endpoint, as the server names a browser (`PushDevice.endpointHash`). */
export async function endpointHash(endpoint: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** An iPhone or iPad: an iPad calls itself a Mac, but only it has a touch screen. */
function isApplePhone(userAgent: string, touchPoints: number): boolean {
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1);
}

/** The browser and its system in the person's words, `Firefox on Windows`, for their list. */
export function browserLabel(userAgent: string, touchPoints = 0): string {
  const browsers: [RegExp, string][] = [
    [/Edg(A|iOS)?\//, 'Edge'],
    [/OPR\/|OPT\//, 'Opera'],
    [/SamsungBrowser\//, 'Samsung Internet'],
    [/Firefox\/|FxiOS\//, 'Firefox'],
    [/Chrome\/|CriOS\//, 'Chrome'],
    [/Safari\//, 'Safari'],
  ];
  const systems: [RegExp, string][] = [
    [/iPad/, 'iPad'],
    [/iPhone|iPod/, 'iPhone'],
    [/Android/, 'Android'],
    [/Windows/, 'Windows'],
    [/Macintosh/, touchPoints > 1 ? 'iPad' : 'Mac'],
    [/CrOS/, 'ChromeOS'],
    [/Linux/, 'Linux'],
  ];
  const browser = browsers.find(([is]) => is.test(userAgent))?.[1] ?? 'A browser';
  const system = systems.find(([is]) => is.test(userAgent))?.[1];
  return system ? `${browser} on ${system}` : browser;
}

/** Waits for a registration's first worker: a subscription needs one that is active. */
async function active(registration: ServiceWorkerRegistration): Promise<ServiceWorkerRegistration> {
  const worker = registration.installing ?? registration.waiting;
  if (registration.active || !worker) return registration;
  await new Promise<void>((resolve, reject) => {
    worker.addEventListener('statechange', () => {
      if (worker.state === 'activated') resolve();
      if (worker.state === 'redundant')
        reject(new PushUnavailable('The push worker did not start.'));
    });
  });
  return registration;
}

/**
 * Push notifications on this browser (ADR-0133). Each company has a key of its own and so a
 * registration of the push worker of its own (`/c/<companyId>/`); the server holds the browser under
 * the person who switched it on. What the browser keeps itself is only what renewing and ending a
 * subscription take: a browser may replace a subscription without a word, and signing out ends it,
 * so that a shared computer shows nobody's messages.
 */
@Injectable({ providedIn: 'root' })
export class BrowserPush {
  private readonly api = inject(Api);

  support(): PushSupport {
    if (!globalThis.isSecureContext) return 'insecure';
    const capable =
      'serviceWorker' in navigator && 'PushManager' in globalThis && 'Notification' in globalThis;
    if (!capable) {
      return isApplePhone(navigator.userAgent, navigator.maxTouchPoints)
        ? 'home-screen'
        : 'unsupported';
    }
    return Notification.permission === 'denied' ? 'blocked' : 'ready';
  }

  /** How the server names this browser in the company; null while it takes no push there. */
  async here(companyId: string): Promise<string | null> {
    const subscription = await this.subscription(companyId);
    return subscription ? endpointHash(subscription.endpoint) : null;
  }

  /**
   * Switches push on for the person in this browser. Called from their click: the browser asks for
   * its permission only then. Rejects with `PushNotAllowed`, `PushUnavailable` or the API's error.
   */
  async switchOn(companyId: string, userId: string, publicKey: string): Promise<MyNotifications> {
    if ((await Notification.requestPermission()) !== 'granted') {
      throw new PushNotAllowed('Notifications are not allowed for this site.');
    }
    const subscription = await this.subscribe(companyId, publicKey);
    const { endpoint, keys } = subscription.toJSON();
    const settings = await this.api.invoke(putMyPushDevice, {
      companyId,
      body: {
        endpoint: endpoint ?? subscription.endpoint,
        p256dh: keys?.['p256dh'] ?? '',
        auth: keys?.['auth'] ?? '',
        label: browserLabel(navigator.userAgent, navigator.maxTouchPoints),
      },
    });
    const hash = await endpointHash(subscription.endpoint);
    const device = settings.push.devices.find((d) => d.endpointHash === hash);
    writeKept(
      companyId,
      device ? { userId, deviceId: device.id, endpointHash: hash, publicKey } : null,
    );
    return settings;
  }

  /** Ends the subscription in this browser; what the server holds of it is the caller's to delete. */
  async switchOff(companyId: string): Promise<void> {
    const subscription = await this.subscription(companyId);
    await subscription?.unsubscribe();
    // Last: one that would not end stays known, for the next sign-out to end.
    writeKept(companyId, null);
  }

  /**
   * Tells the server a subscription the browser replaced or dropped by itself since the person
   * switched it on. Does nothing for anyone else, and nothing that would ask for a permission.
   */
  async renew(companyId: string, userId: string): Promise<void> {
    const kept = readKept(companyId);
    if (kept?.userId !== userId || this.support() !== 'ready') return;
    if (Notification.permission !== 'granted') return;
    try {
      if ((await this.here(companyId)) === kept.endpointHash) return;
      await this.switchOn(companyId, userId, kept.publicKey);
    } catch {
      // The Notifications page shows this browser as off, and switches it on again.
    }
  }

  /**
   * Ends every subscription of this browser, before its session ends: here and at the server, each
   * whatever becomes of the other, since either alone keeps the messages from who comes next. Never
   * rejects.
   */
  async signOut(): Promise<void> {
    await Promise.all(
      [...(await this.companies())].map((companyId) => {
        const deviceId = readKept(companyId)?.deviceId;
        return Promise.allSettled([
          this.switchOff(companyId),
          deviceId &&
            this.api.invoke(deleteMyPushDevice, { companyId, deviceId }, skipAuthRedirect()),
        ]);
      }),
    );
  }

  /** The companies this browser keeps a subscription of, or has a push worker of: storage may be off. */
  private async companies(): Promise<Set<string>> {
    const companies = new Set(keptCompanies());
    try {
      for (const { scope } of (await navigator.serviceWorker?.getRegistrations()) ?? []) {
        const companyId = SCOPE.exec(new URL(scope).pathname)?.[1];
        if (companyId) companies.add(companyId);
      }
    } catch {
      // A browser that refuses its workers takes no push either.
    }
    return companies;
  }

  private async subscription(companyId: string): Promise<PushSubscription | null> {
    if (!('serviceWorker' in navigator)) return null;
    const registration = await navigator.serviceWorker.getRegistration(scopeOf(companyId));
    return (await registration?.pushManager?.getSubscription()) ?? null;
  }

  private async subscribe(companyId: string, publicKey: string): Promise<PushSubscription> {
    const key = bytesOf(publicKey);
    try {
      const registration = await active(
        await navigator.serviceWorker.register(WORKER, { scope: scopeOf(companyId) }),
      );
      const existing = await registration.pushManager.getSubscription();
      if (existing) {
        if (sameBytes(existing.options.applicationServerKey, key)) return existing;
        // Made with a key the company no longer has.
        await existing.unsubscribe();
      }
      return await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        throw new PushNotAllowed(error.message);
      }
      throw new PushUnavailable(error instanceof Error ? error.message : String(error));
    }
  }
}
