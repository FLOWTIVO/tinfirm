/*
 * The push worker (ADR-0133, CONVENTIONS §15.39): shows what an agent tells a person on a browser they
 * switched push notifications on for, and opens Tinfirm when they click it. One registration per
 * company, with the scope `/c/<companyId>/`, holds that company's subscription. It caches nothing and
 * handles no request of the app. The message is the JSON of Declarative Web Push, which a browser that
 * knows it (Safari) can show without this worker.
 */
'use strict';

self.addEventListener('install', () => {
  void self.skipWaiting();
});

self.addEventListener('push', (event) => {
  event.waitUntil(show(read(event)));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(open(event.notification.data?.navigate));
});

/** The message's notification; empty when it cannot be read, for every push has to show one. */
function read(event) {
  try {
    return event.data?.json()?.notification ?? {};
  } catch {
    return {};
  }
}

function show(message) {
  return self.registration.showNotification(text(message.title) || 'Tinfirm', {
    body: text(message.body) || 'An agent sent you a message. Open Tinfirm to read it.',
    // A message sent twice replaces itself.
    tag: text(message.tag) || undefined,
    icon: '/icons/icon-192.png',
    data: { navigate: text(message.navigate) },
  });
}

/** Opens the page of a notification: the tab that shows it already, else a new one. */
async function open(navigate) {
  let url = new URL(navigate || self.registration.scope, self.registration.scope);
  // Only ever this Tinfirm, whatever the message says.
  if (url.origin !== self.location.origin) url = new URL(self.registration.scope);
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const shown = windows.find((client) => client.url === url.href);
  await (shown ? shown.focus() : self.clients.openWindow(url.href));
}

function text(value) {
  return typeof value === 'string' ? value : '';
}
