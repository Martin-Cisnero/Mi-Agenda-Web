const CACHE_NAME = 'mi-agenda-v1';
const ASSETS_TO_CACHE = [
  './',
  './index.html',
  './styles.css',
  './script.js',
  './manifest.json',
  './Logo-Agenda.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS_TO_CACHE))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});

// Notificaciones push

importScripts("https://www.gstatic.com/firebasejs/11.0.2/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/11.0.2/firebase-messaging-compat.js");

firebase.initializeApp({
    apiKey: "AIzaSyB9j60uhx3psV0QlY67BUr4gIAih2CErvQ",
    authDomain: "mi-agenda-web-15df7.firebaseapp.com",
    projectId: "mi-agenda-web-15df7",
    storageBucket: "mi-agenda-web-15df7.firebasestorage.app",
    messagingSenderId: "890729753432",
    appId: "1:890729753432:web:fdd0b1655d580bdfd0132d"
});

const messaging = firebase.messaging();

// Mostrar notificación cuando llega un push con la app cerrada o en segundo plano
messaging.onBackgroundMessage((payload) => {
    const titulo = payload.notification?.title || payload.data?.title || "Mi Agenda";
    const opciones = {
        body: payload.notification?.body || payload.data?.body || "",
        icon: "./Logo-Agenda.png",
        badge: "./Logo-Agenda.png",
        tag: payload.data?.tag || `push-${Date.now()}`,
        data: payload.data || {}
    };

    self.registration.showNotification(titulo, opciones);
});

// Al tocar la notificación, abrir o enfocar la app
self.addEventListener("notificationclick", (event) => {
    event.notification.close();
    event.waitUntil(
        clients.matchAll({ type: "window", includeUncontrolled: true }).then((lista) => {
            for (const client of lista) {
                if ("focus" in client) return client.focus();
            }
            if (clients.openWindow) return clients.openWindow("./");
        })
    );
});