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

importScripts('https://www.gstatic.com/firebasejs/11.0.2/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/11.0.2/firebase-messaging-compat.js');

firebase.initializeApp({
    apiKey: "AIzaSyB9j60uhx3psV0QlY67BUr4gIAih2CErvQ",
    authDomain: "mi-agenda-web-15df7.firebaseapp.com",
    projectId: "mi-agenda-web-15df7",
    storageBucket: "mi-agenda-web-15df7.firebasestorage.app",
    messagingSenderId: "890729753432",
    appId: "1:890729753432:web:fdd0b1655d580bdfd0132d"
});

const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
    const titulo = payload.notification?.title || payload.data?.title || 'Mi Agenda';
    const cuerpo = payload.notification?.body || payload.data?.body || 'Tenés un aviso pendiente.';
    const tag = payload.data?.tag || `fcm-${Date.now()}`;

    self.registration.showNotification(titulo, {
        body: cuerpo,
        icon: 'Logo-Agenda.png',
        badge: 'Logo-Agenda.png',
        tag
    });
});