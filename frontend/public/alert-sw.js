// Only here so tablets (Android) can show order notifications. It caches nothing and handles no requests.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))

// Tapping a notification brings the restaurant screen back to the front.
self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windows => {
      const open = windows.find(client => 'focus' in client)
      return open ? open.focus() : self.clients.openWindow('/')
    })
  )
})
