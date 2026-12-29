import type { Mock } from 'vitest';

/** The browser's push API as a spec stubs it, which jsdom has none of. */
export interface StubbedPush {
  /** The permission the site has now. */
  permission: NotificationPermission;
  /** What the person answers when asked. */
  answer: NotificationPermission;
  userAgent: string;
  readonly register: Mock;
  readonly subscribe: Mock;
  /** Called before a subscription ends. */
  readonly unsubscribe: Mock;
  readonly requestPermission: Mock;
  /** The endpoint of the newest subscription. */
  endpoint(): string;
  /** The browser replaces its subscriptions by itself. */
  replace(): void;
  without(name: 'PushManager' | 'Notification'): void;
}

/**
 * Stubs service workers, push and notifications with a browser that allows them. Undo it with
 * `vi.unstubAllGlobals()`.
 */
export function stubPush(): StubbedPush {
  let count = 0;
  const registrations = new Map<string, { active: object; pushManager: object; scope: string }>();
  const subscriptions = new Map<string, PushSubscription>();

  function subscription(scope: string, key: Uint8Array<ArrayBuffer>): PushSubscription {
    const endpoint = `https://fcm.googleapis.com/fcm/send/${++count}`;
    return {
      endpoint,
      options: { applicationServerKey: key.slice().buffer, userVisibleOnly: true },
      toJSON: () => ({ endpoint, keys: { p256dh: 'cDI1NmRo', auth: 'YXV0aA' } }),
      unsubscribe: async () => {
        await unsubscribe();
        return subscriptions.delete(scope);
      },
    } as unknown as PushSubscription;
  }

  const subscribe = vi.fn();
  const unsubscribe = vi.fn();
  const register = vi.fn(async (_url: string, { scope }: { scope: string }) => {
    const registration = {
      active: {},
      scope: `https://tinfirm.example${scope}`,
      pushManager: {
        getSubscription: async () => subscriptions.get(scope) ?? null,
        subscribe: async (options: { applicationServerKey: Uint8Array<ArrayBuffer> }) => {
          await subscribe(options);
          const made = subscription(scope, options.applicationServerKey);
          subscriptions.set(scope, made);
          return made;
        },
      },
    };
    registrations.set(scope, registration);
    return registration;
  });

  const browser: StubbedPush = {
    permission: 'default',
    answer: 'granted',
    userAgent:
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
    register,
    subscribe,
    unsubscribe,
    requestPermission: vi.fn(async () => (browser.permission = browser.answer)),
    endpoint: () => `https://fcm.googleapis.com/fcm/send/${count}`,
    replace: () => {
      for (const [scope, old] of subscriptions) {
        const key = new Uint8Array(old.options.applicationServerKey!);
        subscriptions.set(scope, subscription(scope, key));
      }
    },
    without: (name) => {
      vi.stubGlobal(name, undefined);
      delete (globalThis as Record<string, unknown>)[name];
    },
  };

  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('Notification', {
    get permission() {
      return browser.permission;
    },
    requestPermission: browser.requestPermission,
  });
  vi.stubGlobal('navigator', {
    get userAgent() {
      return browser.userAgent;
    },
    maxTouchPoints: 0,
    serviceWorker: {
      register,
      getRegistration: async (scope: string) => registrations.get(scope),
      getRegistrations: async () => [...registrations.values()],
    },
  });
  return browser;
}
