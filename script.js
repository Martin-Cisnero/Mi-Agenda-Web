import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {
    getAuth,
    onAuthStateChanged,
    signInWithEmailAndPassword,
    createUserWithEmailAndPassword,
    signOut
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
    getFirestore,
    collection,
    doc,
    getDocs,
    getDoc,
    setDoc,
    addDoc,
    deleteDoc,
    writeBatch
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

// 1. Configuración de Firebase (copiá los valores exactos desde Configuración del proyecto > Tus apps)
const firebaseConfig = {
  apiKey: "AIzaSyB9j60uhx3psV0QlY67BUr4gIAih2CErvQ",
  authDomain: "mi-agenda-web-15df7.firebaseapp.com",
  projectId: "mi-agenda-web-15df7",
  storageBucket: "mi-agenda-web-15df7.firebasestorage.app",
  messagingSenderId: "890729753432",
  appId: "1:890729753432:web:fdd0b1655d580bdfd0132d"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

let usuarioActual = null;
let eventos = [];
let configUsuario = {
    frecuencia_borrado: 'mensual',
    ultima_limpieza: new Date().toISOString()
};
let tabActual = 'futuros'; // 'futuros' | 'historial'

// Referencias al DOM
const eventsContainer = document.getElementById('events-container');
const countFuturos = document.getElementById('count-futuros');
const countHistorial = document.getElementById('count-historial');
const cleanupStatus = document.getElementById('cleanup-status');
const authScreen = document.getElementById('auth-screen');
const userGreeting = document.getElementById('user-greeting');

// Inicialización
document.addEventListener('DOMContentLoaded', () => {
    aplicarTemaGuardado();
    inicializarEventosUI();
    inicializarAuth();
});

// 2. Autenticación y registro de usuarios
function inicializarAuth() {
    onAuthStateChanged(auth, async (user) => {
        if (user) {
            usuarioActual = user;
            authScreen.classList.add('hidden');
            userGreeting.textContent = `Hola, ${user.email.split('@')[0]}`;
            await cargarDatosNube();
        } else {
            usuarioActual = null;
            eventos = [];
            userGreeting.textContent = 'Hola, Usuario';
            authScreen.classList.remove('hidden');
            actualizarBannerConfig();
            renderizarEventos();
        }
    });

    const formLogin = document.getElementById('form-login');
    const inputEmail = document.getElementById('login-email');
    const inputPass = document.getElementById('login-pass');
    const btnRegister = document.getElementById('btn-register');

    formLogin.addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = inputEmail.value.trim();
        const pass = inputPass.value;

        if (!email || !inputEmail.checkValidity()) {
            inputEmail.reportValidity();
            return;
        }
        if (pass.length < 6) {
            alert('La contraseña debe tener al menos 6 caracteres.');
            inputPass.focus();
            return;
        }

        try {
            await signInWithEmailAndPassword(auth, email, pass);
            formLogin.reset();
        } catch (err) {
            console.error('Error al iniciar sesión:', err);
            alert('No se pudo iniciar sesión: ' + traducirErrorAuth(err.code, err.message));
        }
    });

    btnRegister.addEventListener('click', async () => {
        const email = inputEmail.value.trim();
        const pass = inputPass.value;

        if (!email || !inputEmail.checkValidity()) {
            inputEmail.reportValidity();
            return;
        }
        if (pass.length < 6) {
            alert('La contraseña debe tener al menos 6 caracteres.');
            inputPass.focus();
            return;
        }

        btnRegister.disabled = true;
        try {
            await createUserWithEmailAndPassword(auth, email, pass);
            formLogin.reset();
        } catch (err) {
            console.error('Error al crear cuenta:', err);
            alert('No se pudo crear la cuenta: ' + traducirErrorAuth(err.code, err.message));
        } finally {
            btnRegister.disabled = false;
        }
    });

    document.getElementById('btn-logout').addEventListener('click', async () => {
        try {
            await signOut(auth);
        } catch (err) {
            console.error('Error al cerrar sesión:', err);
        }
    });
}

function traducirErrorAuth(code, fallbackMsg) {
    const mensajes = {
        'auth/email-already-in-use': 'Ese email ya está registrado. Probá iniciar sesión.',
        'auth/invalid-email': 'El formato del email no es válido.',
        'auth/weak-password': 'La contraseña es muy débil (mínimo 6 caracteres).',
        'auth/invalid-credential': 'Email o contraseña incorrectos.',
        'auth/operation-not-allowed': 'El acceso con email/contraseña no está habilitado en Firebase.',
        'auth/api-key-not-valid.-please-pass-a-valid-api-key.': 'La API Key de Firebase no es válida. Revisá firebaseConfig.'
    };
    return mensajes[code] || fallbackMsg;
}

// 3. Lectura desde Firestore
async function cargarDatosNube() {
    if (!usuarioActual) return;
    const uid = usuarioActual.uid;

    try {
        const configRef = doc(db, 'usuarios', uid, 'config', 'preferencias');
        const configSnap = await getDoc(configRef);
        if (configSnap.exists()) {
            configUsuario = {
                frecuencia_borrado: 'mensual',
                ultima_limpieza: new Date().toISOString(),
                ...configSnap.data()
            };
        } else {
            configUsuario = {
                frecuencia_borrado: 'mensual',
                ultima_limpieza: new Date().toISOString()
            };
            await setDoc(configRef, configUsuario);
        }

        const eventosRef = collection(db, 'usuarios', uid, 'eventos');
        const snap = await getDocs(eventosRef);
        eventos = snap.docs.map(d => ({ $id: d.id, ...d.data() }));

        await ejecutarLimpiezaAutomatica();
        actualizarBannerConfig();
        renderizarEventos();
    } catch (err) {
        console.error('Error al cargar datos de Firestore:', err);
        alert('Error al cargar tus datos desde la nube.');
    }
}

// 4. Lógica de Limpieza Automática y Manual en Firestore
async function ejecutarLimpiezaAutomatica() {
    if (!usuarioActual) return;
    const freq = configUsuario.frecuencia_borrado;
    if (freq === 'nunca') return;

    const diasMap = {
        diario: 1,
        semanal: 7,
        mensual: 30,
        trimestral: 90
    };

    const diasLimite = diasMap[freq] || 30;
    const ultimaLimpieza = new Date(configUsuario.ultima_limpieza).getTime();
    const ahora = Date.now();
    const msTranscurridos = ahora - ultimaLimpieza;
    const msLimite = diasLimite * 24 * 60 * 60 * 1000;

    if (msTranscurridos >= msLimite) {
        await borrarHistorialNube();
    }
}

async function borrarHistorialNube() {
    if (!usuarioActual) return;
    const uid = usuarioActual.uid;
    const ahora = Date.now();
    const pasados = eventos.filter(ev => new Date(ev.fecha_hora).getTime() < ahora);

    if (pasados.length > 0) {
        const batch = writeBatch(db);
        pasados.forEach(ev => {
            batch.delete(doc(db, 'usuarios', uid, 'eventos', ev.$id));
        });
        await batch.commit();
        eventos = eventos.filter(ev => new Date(ev.fecha_hora).getTime() >= ahora);
    }

    configUsuario.ultima_limpieza = new Date().toISOString();
    await setDoc(doc(db, 'usuarios', uid, 'config', 'preferencias'), configUsuario);
}

// 5. Renderizado y clasificación (Próximos vs Historial)
function renderizarEventos() {
    const ahora = Date.now();

    const futuros = eventos
        .filter(ev => new Date(ev.fecha_hora).getTime() >= ahora)
        .sort((a, b) => new Date(a.fecha_hora) - new Date(b.fecha_hora));

    const historial = eventos
        .filter(ev => new Date(ev.fecha_hora).getTime() < ahora)
        .sort((a, b) => new Date(b.fecha_hora) - new Date(a.fecha_hora));

    countFuturos.textContent = futuros.length;
    countHistorial.textContent = historial.length;

    const listaMostrar = tabActual === 'futuros' ? futuros : historial;
    eventsContainer.innerHTML = '';

    if (listaMostrar.length === 0) {
        eventsContainer.innerHTML = `
            <div class="empty-state">
                <p>${tabActual === 'futuros'
                    ? 'No tenés eventos próximos agendados.'
                    : 'Tu historial de eventos está vacío.'}</p>
            </div>
        `;
        return;
    }

    listaMostrar.forEach(ev => {
        const fechaObj = new Date(ev.fecha_hora);
        const fechaFormateada = fechaObj.toLocaleDateString('es-AR', {
            weekday: 'short', day: '2-digit', month: 'short', year: 'numeric'
        });
        const horaFormateada = fechaObj.toLocaleTimeString('es-AR', {
            hour: '2-digit', minute: '2-digit'
        });

        const card = document.createElement('article');
        card.className = `event-card ${tabActual === 'historial' ? 'past' : ''}`;
        card.innerHTML = `
            <div>
                <div class="event-date">📅 ${fechaFormateada} • 🕒 ${horaFormateada} hs</div>
                <h3 class="event-title">${escaparHTML(ev.titulo)}</h3>
                ${ev.descripcion ? `<p class="event-desc">${escaparHTML(ev.descripcion)}</p>` : ''}
            </div>
            <div class="event-actions">
                <button class="btn-danger-outline btn-sm" onclick="eliminarEvento('${ev.$id}')">Eliminar</button>
            </div>
        `;
        eventsContainer.appendChild(card);
    });
}

function escaparHTML(texto = '') {
    return texto
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

// 6. Crear y eliminar eventos
document.getElementById('form-event').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!usuarioActual) {
        alert('Iniciá sesión para guardar eventos.');
        return;
    }

    const titulo = document.getElementById('event-title').value.trim();
    const fechaInput = document.getElementById('event-datetime').value;
    const descripcion = document.getElementById('event-desc').value.trim();

    if (!titulo || !fechaInput) return;

    const nuevoEvento = {
        titulo,
        fecha_hora: new Date(fechaInput).toISOString(),
        descripcion
    };

    try {
        const docRef = await addDoc(collection(db, 'usuarios', usuarioActual.uid, 'eventos'), nuevoEvento);
        eventos.push({ $id: docRef.id, ...nuevoEvento });
        cerrarModal('modal-event');
        e.target.reset();
        renderizarEventos();
    } catch (err) {
        console.error('Error al guardar evento:', err);
        alert('No se pudo guardar el evento.');
    }
});

window.eliminarEvento = async function(id) {
    if (!usuarioActual) return;
    try {
        await deleteDoc(doc(db, 'usuarios', usuarioActual.uid, 'eventos', id));
        eventos = eventos.filter(ev => ev.$id !== id);
        renderizarEventos();
    } catch (err) {
        console.error('Error al eliminar evento:', err);
        alert('No se pudo eliminar el evento.');
    }
};

// 7. Configuración de Auto-borrado
document.getElementById('form-settings').addEventListener('submit', async (e) => {
    e.preventDefault();
    configUsuario.frecuencia_borrado = document.getElementById('cleanup-freq').value;

    if (usuarioActual) {
        try {
            await setDoc(doc(db, 'usuarios', usuarioActual.uid, 'config', 'preferencias'), configUsuario);
        } catch (err) {
            console.error('Error al guardar preferencia:', err);
        }
    }

    actualizarBannerConfig();
    cerrarModal('modal-settings');
});

document.getElementById('btn-clean-now').addEventListener('click', async () => {
    try {
        await borrarHistorialNube();
        renderizarEventos();
        cerrarModal('modal-settings');
    } catch (err) {
        console.error('Error al limpiar historial:', err);
        alert('No se pudo limpiar el historial.');
    }
});

function actualizarBannerConfig() {
    const textos = {
        diario: 'Diaria (cada 24 horas)',
        semanal: 'Semanal (cada 7 días)',
        mensual: 'Mensual (cada 30 días)',
        trimestral: 'Trimestral (cada 90 días)',
        nunca: 'Desactivada (se conserva todo el historial)'
    };
    document.getElementById('cleanup-freq').value = configUsuario.frecuencia_borrado;
    cleanupStatus.innerHTML = `Limpieza automática del historial: <strong>${textos[configUsuario.frecuencia_borrado]}</strong>`;
}

// 8. Utilidades de UI, Menú Móvil, Modales y Tema
function inicializarEventosUI() {
    const btnMenu = document.getElementById('btn-menu');
    const navActions = document.getElementById('nav-actions');

    const toggleMenu = () => {
        btnMenu.classList.toggle('open');
        navActions.classList.toggle('open');
    };

    btnMenu.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleMenu();
    });

    document.addEventListener('click', (e) => {
        if (navActions.classList.contains('open') && !navActions.contains(e.target) && e.target !== btnMenu) {
            toggleMenu();
        }
    });

    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            tabActual = btn.dataset.tab;
            renderizarEventos();
        });
    });

    document.getElementById('btn-new-event').addEventListener('click', () => {
        abrirModal('modal-event');
    });

    document.getElementById('btn-settings').addEventListener('click', () => {
        abrirModal('modal-settings');
        if (navActions.classList.contains('open')) toggleMenu();
    });

    document.querySelectorAll('[data-close]').forEach(btn => {
        btn.addEventListener('click', () => cerrarModal(btn.dataset.close));
    });

    document.getElementById('btn-theme').addEventListener('click', () => {
        const html = document.documentElement;
        const nuevoTema = html.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
        html.setAttribute('data-theme', nuevoTema);
        localStorage.setItem('agenda_theme', nuevoTema);
    });
}

function abrirModal(id) { document.getElementById(id).classList.remove('hidden'); }
function cerrarModal(id) { document.getElementById(id).classList.add('hidden'); }

function aplicarTemaGuardado() {
    const tema = localStorage.getItem('agenda_theme') || 'light';
    document.documentElement.setAttribute('data-theme', tema);
}