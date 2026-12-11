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
    updateDoc,
    deleteDoc,
    writeBatch
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import {
    getMessaging,
    getToken,
    onMessage
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-messaging.js";

// 1. Configuración de Firebase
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

const NOTIF_STORAGE_KEY = 'mi_agenda_notif_enviadas_v1';
const NOTIF_PREFS_LOCAL_KEY = 'mi_agenda_notif_prefs_v1';
const APPEARANCE_LOCAL_KEY = 'mi_agenda_apariencia_v1';

const FUENTES_DISPONIBLES = {
    system: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
    modern: "'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
    serif: "Georgia, 'Times New Roman', Times, serif",
    mono: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
    rounded: "'Trebuchet MS', Verdana, 'Segoe UI', sans-serif"
};

const APARIENCIA_POR_DEFECTO = {
    bgColor: '',
    textColor: '',
    btnColor: '',
    fontFamily: 'system',
    cardRadius: 12,
    bgImageDataUrl: '',
    bgImageOpacity: 35
};

let aparienciaUsuario = { ...APARIENCIA_POR_DEFECTO };

// Hitos solicitados para eventos cercanos: 5 días, 48hs, 24hs y 12hs antes
const HITOS_EVENTO_CERCANO = [
    { id: '5d', etiqueta: '5 días', msAntes: 5 * 24 * 60 * 60 * 1000 },
    { id: '48h', etiqueta: '48 horas', msAntes: 48 * 60 * 60 * 1000 },
    { id: '24h', etiqueta: '24 horas', msAntes: 24 * 60 * 60 * 1000 },
    { id: '12h', etiqueta: '12 horas', msAntes: 12 * 60 * 60 * 1000 }
];

let usuarioActual = null;
let eventos = [];
let configUsuario = {
    frecuencia_borrado: 'mensual',
    ultima_limpieza: new Date().toISOString(),
    notificaciones: {
        eventos_cercanos: true,
        feriados: true,
        recordatorio_diario: true,
        hora_diario: '09:00'
    },
    apariencia: {
        bgColor: '',
        textColor: '',
        btnColor: '',
        fontFamily: 'system',
        cardRadius: 12,
        bgImageOpacity: 35
    }
};
let tabActual = 'futuros'; // 'futuros' | 'historial'
let eventoEditandoId = null;
let claveOcurrenciaEditando = null;
let editandoSoloOcurrencia = false;
let textoBusqueda = '';
let filtroFecha = 'todos'; // 'todos' | 'hoy' | 'semana' | 'mes'
let filtroCategoria = 'todas'; // 'todas' | 'general' | 'trabajo' | 'personal' | 'salud' | 'pagos' | 'cumpleanos'
let intervaloNotificaciones = null;

// Estado del Calendario y Feriados
const hoyInit = new Date();
let calAnio = hoyInit.getFullYear();
let calMes = hoyInit.getMonth(); // 0 - 11
let calFechaSeleccionada = formatearClaveFecha(hoyInit); // "YYYY-MM-DD"
const cacheFeriadosPorAnio = {};

// Notificaciones push
const VAPID_KEY = 'BLiiikDrudP8vrO1IkM13p6FYCP29gPc8ClWRsL4RA3ExFgfyeF9DGdUR1ok4le8G-dx8KneXRa_99Ip_mVbvJ8';
let messagingInstance = null;

function obtenerMessaging() {
    if (!messagingInstance && 'Notification' in window && 'serviceWorker' in navigator) {
        messagingInstance = getMessaging(app);

        onMessage(messagingInstance, (payload) => {
            const titulo = payload.notification?.title || payload.data?.title || 'Mi Agenda';
            const cuerpo = payload.notification?.body || payload.data?.body || '';
            dispararNotificacionSistema(titulo, cuerpo, payload.data?.tag || `fg-${Date.now()}`);
        });
    }
    return messagingInstance;
}

async function registrarTokenPushEnFirestore() {
    if (!usuarioActual) return null;
    const estadoPermiso = await solicitarPermisoNotificaciones();
    if (estadoPermiso !== 'granted') return null;

    const swReg = await navigator.serviceWorker.register('./sw.js');
    const msg = obtenerMessaging();
    if (!msg) return null;

    const token = await getToken(msg, {
        vapidKey: VAPID_KEY,
        serviceWorkerRegistration: swReg
    });

    if (token) {
        const tokenDocId = btoa(token).replace(/[^a-zA-Z0-9]/g, '').slice(0, 40);
        await setDoc(
            doc(db, 'usuarios', usuarioActual.uid, 'tokens', tokenDocId),
            {
                token,
                plataforma: 'web-pwa',
                actualizado_en: new Date().toISOString()
            },
            { merge: true }
        );
    }

    return token;
}

// Referencias al DOM
const eventsContainer = document.getElementById('events-container');
const countFuturos = document.getElementById('count-futuros');
const countHistorial = document.getElementById('count-historial');
const cleanupStatus = document.getElementById('cleanup-status');
const authScreen = document.getElementById('auth-screen');
const userGreeting = document.getElementById('user-greeting');
const searchInput = document.getElementById('search-input');
const dateFilter = document.getElementById('date-filter');
const btnClearFilters = document.getElementById('btn-clear-filters');
const eventAllDayCheckbox = document.getElementById('event-all-day');
const eventDateLabel = document.getElementById('event-date-label');
const eventDateInput = document.getElementById('event-datetime');
const eventRepeatSelect = document.getElementById('event-repeat');
const categoryFilter = document.getElementById('category-filter');
const eventCategorySelect = document.getElementById('event-category');

const notifCercanosCheckbox = document.getElementById('notif-cercanos');
const notifFeriadosCheckbox = document.getElementById('notif-feriados');
const notifDiarioCheckbox = document.getElementById('notif-diario');
const notifDiarioHoraInput = document.getElementById('notif-diario-hora');
const notifPermissionBadge = document.getElementById('notif-permission-badge');

// Referencias de Personalización
const customBgLayer = document.getElementById('custom-bg-layer');
const customBgColorInput = document.getElementById('custom-bg-color');
const customTextColorInput = document.getElementById('custom-text-color');
const customBtnColorInput = document.getElementById('custom-btn-color');
const customFontFamilySelect = document.getElementById('custom-font-family');
const customCardRadiusInput = document.getElementById('custom-card-radius');
const customRadiusValue = document.getElementById('custom-radius-value');
const customBgOpacityInput = document.getElementById('custom-bg-opacity');
const customOpacityValue = document.getElementById('custom-opacity-value');
const inputBgImage = document.getElementById('input-bg-image');
const btnRemoveBgImage = document.getElementById('btn-remove-bg-image');
const bgImageStatus = document.getElementById('bg-image-status');

// App Web Android
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js')
            .catch(err => console.error('Error al registrar Service Worker:', err));
    });
}

// Inicialización
document.addEventListener('DOMContentLoaded', () => {
    cargarPreferenciasNotifLocal();
    aplicarTemaGuardado();
    cargarAparienciaLocal();
    aplicarApariencia(aparienciaUsuario);
    sincronizarControlesApariencia();
    inicializarSelectAniosCalendario();
    configurarCampoFechaTodoElDia(false);
    sincronizarFormularioNotificaciones();
    inicializarEventosUI();
    inicializarAuth();
    iniciarMotorNotificaciones();
});

// 2. Autenticación y registro de usuarios
function inicializarAuth() {
    onAuthStateChanged(auth, async (user) => {
        if (user) {
            usuarioActual = user;
            authScreen.classList.add('hidden');
            userGreeting.textContent = `Hola, ${user.email.split('@')[0]}`;
            await cargarDatosNube();
            registrarTokenPushEnFirestore().catch(err =>
                console.warn('No se pudo registrar token push al iniciar sesión:', err)
            );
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
async function guardarPreferenciasNube(parcial = {}) {
    if (!usuarioActual) return;
    const ref = doc(db, 'usuarios', usuarioActual.uid, 'config', 'preferencias');
    await setDoc(ref, parcial, { merge: true });
}

async function cargarDatosNube() {
    if (!usuarioActual) return;
    const uid = usuarioActual.uid;

    try {
        const configRef = doc(db, 'usuarios', uid, 'config', 'preferencias');
        const configSnap = await getDoc(configRef);
        if (configSnap.exists()) {
            const dataConfig = configSnap.data();
            configUsuario = {
                frecuencia_borrado: 'mensual',
                ultima_limpieza: new Date().toISOString(),
                ...dataConfig,
                notificaciones: {
                    eventos_cercanos: true,
                    feriados: true,
                    recordatorio_diario: true,
                    hora_diario: '09:00',
                    ...(dataConfig.notificaciones || {})
                },
                apariencia: {
                    ...configUsuario.apariencia,
                    ...(dataConfig.apariencia || {})
                }
            };
        } else {
            await setDoc(configRef, configUsuario);
        }

        // Sincronizar apariencia desde la nube conservando la imagen local
        aparienciaUsuario = {
            ...aparienciaUsuario,
            ...(configUsuario.apariencia || {})
        };
        guardarAparienciaLocal(aparienciaUsuario);
        aplicarApariencia(aparienciaUsuario);
        sincronizarControlesApariencia();

        guardarPreferenciasNotifLocal(configUsuario.notificaciones);
        sincronizarFormularioNotificaciones();

        const eventosRef = collection(db, 'usuarios', uid, 'eventos');
        const snap = await getDocs(eventosRef);
        eventos = snap.docs.map(d => ({
            $id: d.id,
            todo_el_dia: false,
            repeticion: 'ninguna',
            categoria: 'general',
            fechas_excluidas: [],
            ...d.data(),
        }));

        await ejecutarLimpiezaAutomatica();
        actualizarBannerConfig();
        renderizarEventos();
        await evaluarYEnviarNotificaciones();
    } catch (err) {
        console.error('Error al cargar datos de Firestore:', err);
        alert('Error al cargar tus datos desde la nube.');
    }
}

// 4. Lógica de Limpieza Automática y Manual en Firestore
function esEventoPasadoParaLimpieza(ev, ahoraMs) {
    const rep = ev.repeticion || 'ninguna';
    if (rep !== 'ninguna') return false;
    return obtenerTimestampEvento(ev) < ahoraMs;
}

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
    const pasados = eventos.filter(ev => esEventoPasadoParaLimpieza(ev, ahora));

    if (pasados.length > 0) {
        const batch = writeBatch(db);
        pasados.forEach(ev => {
            batch.delete(doc(db, 'usuarios', uid, 'eventos', ev.$id));
        });
        await batch.commit();
        eventos = eventos.filter(ev => !esEventoPasadoParaLimpieza(ev, ahora));
    }

    configUsuario.ultima_limpieza = new Date().toISOString();
    await guardarPreferenciasNube({ ultima_limpieza: configUsuario.ultima_limpieza });
}

// Exportar / Importar respaldo en JSON
document.getElementById('btn-export-json').addEventListener('click', () => {
    const respaldo = {
        app: 'Mi Agenda Personal',
        version: 1,
        exportado_en: new Date().toISOString(),
        configuracion: {
            frecuencia_borrado: configUsuario.frecuencia_borrado,
            notificaciones: configUsuario.notificaciones
        },
        eventos: eventos.map(({ $id, ...resto }) => resto)
    };

    const blob = new Blob([JSON.stringify(respaldo, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mi-agenda-respaldo-${formatearClaveFecha(new Date())}.json`;
    a.click();
    URL.revokeObjectURL(url);
});

const inputImportJson = document.getElementById('input-import-json');

document.getElementById('btn-import-json').addEventListener('click', () => {
    if (!usuarioActual) {
        alert('Iniciá sesión para importar eventos.');
        return;
    }
    inputImportJson.value = '';
    inputImportJson.click();
});

inputImportJson.addEventListener('change', async (e) => {
    const archivo = e.target.files?.[0];
    if (!archivo || !usuarioActual) return;

    try {
        const texto = await archivo.text();
        const datos = JSON.parse(texto);
        const listaImportar = Array.isArray(datos)
            ? datos
            : Array.isArray(datos.eventos)
                ? datos.eventos
                : null;

        if (!listaImportar) {
            alert('El archivo JSON no tiene una estructura de eventos válida.');
            return;
        }

        const clavesExistentes = new Set(
            eventos.map(ev => `${(ev.titulo || '').trim().toLowerCase()}|${ev.fecha_hora || ''}|${ev.fecha_dia || ''}`)
        );

        const batch = writeBatch(db);
        const nuevosAgregados = [];
        const eventosRef = collection(db, 'usuarios', usuarioActual.uid, 'eventos');

        for (const item of listaImportar) {
            if (!item || !item.titulo) continue;

            const payload = {
                titulo: String(item.titulo).trim(),
                fecha_hora: item.fecha_hora || new Date().toISOString(),
                fecha_dia: item.fecha_dia || formatearClaveFecha(new Date(item.fecha_hora || Date.now())),
                todo_el_dia: Boolean(item.todo_el_dia),
                repeticion: item.repeticion || 'ninguna',
                categoria: item.categoria || 'general',
                descripcion: item.descripcion ? String(item.descripcion).trim() : '',
                fechas_excluidas: Array.isArray(item.fechas_excluidas) ? item.fechas_excluidas : []
            };

            const claveUnica = `${payload.titulo.toLowerCase()}|${payload.fecha_hora}|${payload.fecha_dia}`;
            if (clavesExistentes.has(claveUnica)) continue;

            const nuevoDocRef = doc(eventosRef);
            batch.set(nuevoDocRef, payload);
            nuevosAgregados.push({ $id: nuevoDocRef.id, ...payload });
            clavesExistentes.add(claveUnica);
        }

        if (nuevosAgregados.length > 0) {
            await batch.commit();
            eventos = [...eventos, ...nuevosAgregados];
            renderizarEventos();
            await evaluarYEnviarNotificaciones();
        }

        alert(`Importación finalizada: se agregaron ${nuevosAgregados.length} evento(s) nuevo(s).`);
        cerrarModal('modal-settings');
    } catch (err) {
        console.error('Error al importar JSON:', err);
        alert('No se pudo leer o importar el archivo JSON.');
    }
});

// 5. Helpers de Todo el Día, Repetición y Fechas
function etiquetaRepeticion(rep) {
    const mapa = {
        semanal: '🔁 Cada semana',
        mensual: '🔁 Cada mes',
        anual: '🔁 Cada año'
    };
    return mapa[rep] || '';
}

function obtenerFechaLocalDeEvento(ev) {
    if (ev.todo_el_dia && ev.fecha_dia) {
        const [y, m, d] = ev.fecha_dia.split('-').map(Number);
        return new Date(y, m - 1, d, 0, 0, 0, 0);
    }
    return new Date(ev.fecha_hora);
}

function obtenerTimestampEvento(ev) {
    if (ev.todo_el_dia) {
        const fechaBase = obtenerFechaLocalDeEvento(ev);
        return new Date(fechaBase.getFullYear(), fechaBase.getMonth(), fechaBase.getDate(), 23, 59, 59, 999).getTime();
    }
    return new Date(ev.fecha_hora).getTime();
}

function obtenerTimestampObjetivoNotificacion(instancia) {
    if (instancia.todo_el_dia) {
        const f = obtenerFechaLocalDeEvento(instancia);
        return new Date(f.getFullYear(), f.getMonth(), f.getDate(), 9, 0, 0, 0).getTime();
    }
    return new Date(instancia.fecha_hora).getTime();
}

function construirFechaEnMes(anio, mes, diaDeseado, horas = 0, minutos = 0) {
    const ultimoDiaMes = new Date(anio, mes + 1, 0).getDate();
    const diaAjustado = Math.min(diaDeseado, ultimoDiaMes);
    return new Date(anio, mes, diaAjustado, horas, minutos, 0, 0);
}

function expandirEventoEnRango(ev, rangoInicioMs, rangoFinMs) {
    const rep = ev.repeticion || 'ninguna';
    const baseDate = obtenerFechaLocalDeEvento(ev);
    const excluidas = new Set(ev.fechas_excluidas || []);

    if (rep === 'ninguna') {
        const ts = obtenerTimestampEvento(ev);
        if (ts >= rangoInicioMs && ts <= rangoFinMs) {
            return [{
                ...ev,
                eventoIdOriginal: ev.$id,
                fechaInstancia: baseDate,
                claveFechaInstancia: formatearClaveFecha(baseDate),
                esRepeticion: false
            }];
        }
        return [];
    }

    const instancias = [];
    const baseStartOfDay = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate()).getTime();
    const inicioCursor = new Date(Math.max(rangoInicioMs, baseStartOfDay));

    if (rep === 'semanal') {
        const diaSemanaObjetivo = baseDate.getDay();
        const cursor = new Date(inicioCursor.getFullYear(), inicioCursor.getMonth(), inicioCursor.getDate(), baseDate.getHours(), baseDate.getMinutes());
        const diffDias = (diaSemanaObjetivo - cursor.getDay() + 7) % 7;
        cursor.setDate(cursor.getDate() + diffDias);

        while (cursor.getTime() <= rangoFinMs) {
            const clave = formatearClaveFecha(cursor);
            if (!excluidas.has(clave) && cursor.getTime() >= baseStartOfDay) {
                const fechaInst = new Date(cursor.getTime());
                const fechaHoraIso = ev.todo_el_dia
                    ? new Date(fechaInst.getFullYear(), fechaInst.getMonth(), fechaInst.getDate(), 0, 0, 0).toISOString()
                    : fechaInst.toISOString();

                instancias.push({
                    ...ev,
                    eventoIdOriginal: ev.$id,
                    fecha_hora: fechaHoraIso,
                    fecha_dia: clave,
                    fechaInstancia: fechaInst,
                    claveFechaInstancia: clave,
                    esRepeticion: clave !== formatearClaveFecha(baseDate)
                });
            }
            cursor.setDate(cursor.getDate() + 7);
        }
        return instancias;
    }

    if (rep === 'mensual') {
        const diaObjetivo = baseDate.getDate();
        let anio = inicioCursor.getFullYear();
        let mes = inicioCursor.getMonth();
        const finDate = new Date(rangoFinMs);

        while (anio < finDate.getFullYear() || (anio === finDate.getFullYear() && mes <= finDate.getMonth())) {
            const fechaInst = construirFechaEnMes(anio, mes, diaObjetivo, baseDate.getHours(), baseDate.getMinutes());
            const finDiaInst = new Date(fechaInst.getFullYear(), fechaInst.getMonth(), fechaInst.getDate(), 23, 59, 59, 999).getTime();
            const clave = formatearClaveFecha(fechaInst);

            if (finDiaInst >= rangoInicioMs && fechaInst.getTime() <= rangoFinMs && finDiaInst >= baseStartOfDay && !excluidas.has(clave)) {
                instancias.push({
                    ...ev,
                    eventoIdOriginal: ev.$id,
                    fecha_hora: ev.todo_el_dia
                        ? new Date(fechaInst.getFullYear(), fechaInst.getMonth(), fechaInst.getDate(), 0, 0, 0).toISOString()
                        : fechaInst.toISOString(),
                    fecha_dia: clave,
                    fechaInstancia: fechaInst,
                    claveFechaInstancia: clave,
                    esRepeticion: clave !== formatearClaveFecha(baseDate)
                });
            }

            mes++;
            if (mes > 11) {
                mes = 0;
                anio++;
            }
        }
        return instancias;
    }

    if (rep === 'anual') {
        const mesObjetivo = baseDate.getMonth();
        const diaObjetivo = baseDate.getDate();
        const inicioAnio = inicioCursor.getFullYear();
        const finAnio = new Date(rangoFinMs).getFullYear();

        for (let anio = inicioAnio; anio <= finAnio; anio++) {
            const fechaInst = construirFechaEnMes(anio, mesObjetivo, diaObjetivo, baseDate.getHours(), baseDate.getMinutes());
            const finDiaInst = new Date(fechaInst.getFullYear(), fechaInst.getMonth(), fechaInst.getDate(), 23, 59, 59, 999).getTime();
            const clave = formatearClaveFecha(fechaInst);

            if (finDiaInst >= rangoInicioMs && fechaInst.getTime() <= rangoFinMs && finDiaInst >= baseStartOfDay && !excluidas.has(clave)) {
                instancias.push({
                    ...ev,
                    eventoIdOriginal: ev.$id,
                    fecha_hora: ev.todo_el_dia
                        ? new Date(fechaInst.getFullYear(), fechaInst.getMonth(), fechaInst.getDate(), 0, 0, 0).toISOString()
                        : fechaInst.toISOString(),
                    fecha_dia: clave,
                    fechaInstancia: fechaInst,
                    claveFechaInstancia: clave,
                    esRepeticion: clave !== formatearClaveFecha(baseDate)
                });
            }
        }
        return instancias;
    }

    return [];
}

function obtenerInstanciasParaTab(esFuturo, ahoraDate) {
    const ahoraMs = ahoraDate.getTime();
    const diezAniosMs = 10 * 365.25 * 24 * 60 * 60 * 1000;
    const rangoInicio = esFuturo ? ahoraMs - 86400000 : ahoraMs - diezAniosMs;
    const rangoFin = esFuturo ? ahoraMs + diezAniosMs : ahoraMs;

    const todas = [];
    eventos.forEach(ev => {
        const expandidas = expandirEventoEnRango(ev, rangoInicio, rangoFin);
        expandidas.forEach(inst => {
            const ts = obtenerTimestampEvento(inst);
            if (esFuturo && ts >= ahoraMs) {
                todas.push(inst);
            } else if (!esFuturo && ts < ahoraMs) {
                todas.push(inst);
            }
        });
    });

    return todas.sort((a, b) =>
        esFuturo
            ? new Date(a.fecha_hora) - new Date(b.fecha_hora)
            : new Date(b.fecha_hora) - new Date(a.fecha_hora)
    );
}

// 6. Búsqueda, Filtros y Renderizado de Tarjetas
function normalizarTexto(texto = '') {
    return texto
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
}

function coincideFiltroFecha(ev, esFuturo, ahoraDate) {
    if (filtroFecha === 'todos') return true;

    const fechaEv = obtenerFechaLocalDeEvento(ev);
    const inicioHoy = new Date(ahoraDate.getFullYear(), ahoraDate.getMonth(), ahoraDate.getDate());
    const finHoy = new Date(ahoraDate.getFullYear(), ahoraDate.getMonth(), ahoraDate.getDate(), 23, 59, 59, 999);

    if (filtroFecha === 'hoy') {
        return fechaEv >= inicioHoy && fechaEv <= finHoy;
    }

    if (filtroFecha === 'semana') {
        const sieteDiasMs = 7 * 24 * 60 * 60 * 1000;
        if (esFuturo) {
            return fechaEv.getTime() >= ahoraDate.getTime() && fechaEv.getTime() <= ahoraDate.getTime() + sieteDiasMs;
        } else {
            return fechaEv.getTime() <= ahoraDate.getTime() && fechaEv.getTime() >= ahoraDate.getTime() - sieteDiasMs;
        }
    }

    if (filtroFecha === 'mes') {
        return (
            fechaEv.getFullYear() === ahoraDate.getFullYear() &&
            fechaEv.getMonth() === ahoraDate.getMonth()
        );
    }

    return true;
}

const CATEGORIAS_EVENTO = {
    general: { etiqueta: 'General', clase: 'cat-general' },
    trabajo: { etiqueta: 'Trabajo', clase: 'cat-trabajo' },
    personal: { etiqueta: 'Personal', clase: 'cat-personal' },
    salud: { etiqueta: 'Salud', clase: 'cat-salud' },
    pagos: { etiqueta: 'Pagos', clase: 'cat-pagos' },
    cumpleanos: { etiqueta: 'Cumpleaños', clase: 'cat-cumpleanos' }
};

function obtenerInfoCategoria(cat) {
    return CATEGORIAS_EVENTO[cat] || CATEGORIAS_EVENTO.general;
}

function aplicarFiltros(lista, esFuturo, ahoraDate) {
    const consulta = normalizarTexto(textoBusqueda.trim());

    return lista.filter(ev => {
        if (!coincideFiltroFecha(ev, esFuturo, ahoraDate)) return false;

        const catEv = ev.categoria || 'general';
        if (filtroCategoria !== 'todas' && catEv !== filtroCategoria) return false;

        if (!consulta) return true;
        const tituloNorm = normalizarTexto(ev.titulo || '');
        const descNorm = normalizarTexto(ev.descripcion || '');
        return tituloNorm.includes(consulta) || descNorm.includes(consulta);
    });
}

function actualizarVisibilidadBotonLimpiar() {
    const hayFiltroActivo =
        textoBusqueda.trim() !== '' ||
        filtroFecha !== 'todos' ||
        filtroCategoria !== 'todas';
    btnClearFilters.classList.toggle('hidden', !hayFiltroActivo);
}

function obtenerEtiquetaCuentaRegresiva(ev, ahoraDate) {
    const fechaEv = obtenerFechaLocalDeEvento(ev);
    const inicioHoy = new Date(ahoraDate.getFullYear(), ahoraDate.getMonth(), ahoraDate.getDate());
    const inicioEv = new Date(fechaEv.getFullYear(), fechaEv.getMonth(), fechaEv.getDate());

    const diffDias = Math.round((inicioEv - inicioHoy) / (24 * 60 * 60 * 1000));

    if (diffDias < 0) return null;
    if (diffDias === 0) return { texto: '⏳ Hoy', urgente: true };
    if (diffDias === 1) return { texto: '⏳ Mañana', urgente: true };
    if (diffDias < 14) return { texto: `⏳ En ${diffDias} días`, urgente: diffDias <= 3 };
    if (diffDias < 60) {
        const semanas = Math.round(diffDias / 7);
        return { texto: `⏳ En ${semanas} ${semanas === 1 ? 'semana' : 'semanas'}`, urgente: false };
    }
    const meses = Math.round(diffDias / 30);
    return { texto: `⏳ En ${meses} ${meses === 1 ? 'mes' : 'meses'}`, urgente: false };
}

function renderizarEventos() {
    const ahoraDate = new Date();

    const futurosBase = obtenerInstanciasParaTab(true, ahoraDate);
    const historialBase = obtenerInstanciasParaTab(false, ahoraDate);

    const esFuturo = tabActual === 'futuros';
    const listaFiltrada = aplicarFiltros(
        esFuturo ? futurosBase : historialBase,
        esFuturo,
        ahoraDate
    );

    countFuturos.textContent = futurosBase.length;
    countHistorial.textContent = historialBase.length;
    actualizarVisibilidadBotonLimpiar();

    eventsContainer.innerHTML = '';

    if (listaFiltrada.length === 0) {
        const hayFiltroActivo =
            textoBusqueda.trim() !== '' ||
            filtroFecha !== 'todos' ||
            filtroCategoria !== 'todas';
        let mensajeVacio = esFuturo
            ? 'No tenés eventos próximos agendados.'
            : 'Tu historial de eventos está vacío.';

        if (hayFiltroActivo) {
            mensajeVacio = 'No se encontraron eventos con los filtros seleccionados.';
        }

        eventsContainer.innerHTML = `
            <div class="empty-state">
                <p>${mensajeVacio}</p>
            </div>
        `;
        return;
    }

    listaFiltrada.forEach(ev => {
        const fechaObj = obtenerFechaLocalDeEvento(ev);
        const fechaFormateada = fechaObj.toLocaleDateString('es-AR', {
            weekday: 'short', day: '2-digit', month: 'short', year: 'numeric'
        });

        const horaTexto = ev.todo_el_dia
            ? '☀️ Todo el día'
            : `🕒 ${fechaObj.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })} hs`;

        const textoRep = etiquetaRepeticion(ev.repeticion || 'ninguna');
        const infoCat = obtenerInfoCategoria(ev.categoria || 'general');
        const cuentaRegresiva = esFuturo ? obtenerEtiquetaCuentaRegresiva(ev, ahoraDate) : null;

        let badgesHTML = '';
        if (ev.todo_el_dia || textoRep || infoCat || cuentaRegresiva) {
            badgesHTML = `<div class="event-meta-badges">
                ${cuentaRegresiva ? `<span class="event-badge event-badge-countdown ${cuentaRegresiva.urgente ? 'urgente' : ''}">${cuentaRegresiva.texto}</span>` : ''}
                <span class="event-badge event-badge-cat ${infoCat.clase}">${infoCat.etiqueta}</span>
                ${ev.todo_el_dia ? `<span class="event-badge event-badge-allday">Todo el día</span>` : ''}
                ${textoRep ? `<span class="event-badge">${textoRep}</span>` : ''}
            </div>`;
        }

        const idOriginal = ev.eventoIdOriginal || ev.$id;
        const claveInst = ev.claveFechaInstancia || formatearClaveFecha(fechaObj);

        const botonReagendar = !esFuturo
            ? `<button class="btn-secondary btn-sm" onclick="reagendarEvento('${idOriginal}', '${claveInst}')" title="Reagendar">🔄</button>`
            : '';

        const card = document.createElement('article');
        card.className = `event-card ${!esFuturo ? 'past' : ''}`;
        card.innerHTML = `
            <div>
                <div class="event-date">📅 ${fechaFormateada} • ${horaTexto}</div>
                <h3 class="event-title">${escaparHTML(ev.titulo)}</h3>
                ${badgesHTML}
                ${ev.descripcion ? `<p class="event-desc">${escaparHTML(ev.descripcion)}</p>` : ''}
            </div>
            <div class="event-actions">
                <button class="btn-secondary btn-sm" onclick="duplicarEvento('${idOriginal}', '${claveInst}')">Duplicar</button>
                ${botonReagendar}
                <button class="btn-secondary btn-sm" onclick="prepararEdicionEvento('${idOriginal}', '${claveInst}')" title="Editar">✏️</button>
                <button class="btn-danger-outline btn-sm" onclick="eliminarEvento('${idOriginal}', '${claveInst}', ${Boolean(ev.esRepeticion)})" title="Eliminar">🗑️</button>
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

function configurarCampoFechaTodoElDia(esTodoElDia, valorPrevioIso = null) {
    if (esTodoElDia) {
        eventDateLabel.textContent = 'Fecha (todo el día) *';
        eventDateInput.type = 'date';
        if (valorPrevioIso) {
            eventDateInput.value = formatearClaveFecha(new Date(valorPrevioIso));
        } else if (!eventDateInput.value) {
            eventDateInput.value = formatearClaveFecha(new Date());
        } else if (eventDateInput.value.includes('T')) {
            eventDateInput.value = eventDateInput.value.slice(0, 10);
        }
    } else {
        eventDateLabel.textContent = 'Fecha y Hora *';
        eventDateInput.type = 'datetime-local';
        if (valorPrevioIso) {
            eventDateInput.value = isoParaInputLocal(valorPrevioIso);
        } else if (eventDateInput.value && !eventDateInput.value.includes('T')) {
            eventDateInput.value = `${eventDateInput.value}T09:00`;
        }
    }
}

function isoParaInputLocal(isoString) {
    const fecha = new Date(isoString);
    const offsetMs = fecha.getTimezoneOffset() * 60000;
    const local = new Date(fecha.getTime() - offsetMs);
    return local.toISOString().slice(0, 16);
}

window.prepararEdicionEvento = function(idOriginal, claveInstancia = null) {
    const ev = eventos.find(item => item.$id === idOriginal);
    if (!ev) return;

    const esSerieRepetitiva = (ev.repeticion || 'ninguna') !== 'ninguna';
    editandoSoloOcurrencia = false;
    claveOcurrenciaEditando = claveInstancia || null;

    if (esSerieRepetitiva && claveInstancia) {
        const soloEsta = confirm(
            'Este evento se repite periódicamente.\n\nAceptar: editar solo esta ocurrencia.\nCancelar: editar toda la serie repetitiva.'
        );
        if (soloEsta) {
            editandoSoloOcurrencia = true;
        }
    }

    eventoEditandoId = ev.$id;
    document.getElementById('modal-event-title').textContent = editandoSoloOcurrencia
        ? 'Editar esta ocurrencia'
        : 'Editar Evento';
    document.getElementById('event-title').value = ev.titulo || '';
    document.getElementById('event-desc').value = ev.descripcion || '';
    eventRepeatSelect.value = editandoSoloOcurrencia ? 'ninguna' : (ev.repeticion || 'ninguna');
    eventCategorySelect.value = ev.categoria || 'general';

    const esTodoElDia = Boolean(ev.todo_el_dia);
    eventAllDayCheckbox.checked = esTodoElDia;

    if (esTodoElDia) {
        configurarCampoFechaTodoElDia(true);
        eventDateInput.value = claveInstancia || ev.fecha_dia || formatearClaveFecha(new Date(ev.fecha_hora));
    } else {
        configurarCampoFechaTodoElDia(false);
        if (claveInstancia && esSerieRepetitiva) {
            const base = new Date(ev.fecha_hora);
            const [y, m, d] = claveInstancia.split('-').map(Number);
            const fechaInst = new Date(y, m - 1, d, base.getHours(), base.getMinutes());
            eventDateInput.value = isoParaInputLocal(fechaInst.toISOString());
        } else {
            eventDateInput.value = isoParaInputLocal(ev.fecha_hora);
        }
    }

    abrirModal('modal-event');
};

function resetearModalEvento() {
    eventoEditandoId = null;
    claveOcurrenciaEditando = null;
    editandoSoloOcurrencia = false;
    document.getElementById('modal-event-title').textContent = 'Nuevo Evento';
    document.getElementById('form-event').reset();
    eventAllDayCheckbox.checked = false;
    eventRepeatSelect.value = 'ninguna';
    eventCategorySelect.value = 'general';
    configurarCampoFechaTodoElDia(false);
}

window.reagendarEvento = function(idOriginal, claveInstancia = null) {
    const ev = eventos.find(item => item.$id === idOriginal);
    if (!ev) return;

    eventoEditandoId = null;
    document.getElementById('modal-event-title').textContent = 'Reagendar Evento';
    document.getElementById('event-title').value = ev.titulo || '';
    document.getElementById('event-desc').value = ev.descripcion || '';
    eventRepeatSelect.value = ev.repeticion || 'ninguna';
    eventCategorySelect.value = ev.categoria || 'general';

    const esTodoElDia = Boolean(ev.todo_el_dia);
    eventAllDayCheckbox.checked = esTodoElDia;
    configurarCampoFechaTodoElDia(esTodoElDia);

    const ahora = new Date();
    if (esTodoElDia) {
        eventDateInput.value = formatearClaveFecha(ahora);
    } else {
        const horaOriginal = new Date(ev.fecha_hora);
        const sugerida = new Date(
            ahora.getFullYear(),
            ahora.getMonth(),
            ahora.getDate(),
            horaOriginal.getHours() || 9,
            horaOriginal.getMinutes() || 0
        );
        eventDateInput.value = isoParaInputLocal(sugerida.toISOString());
    }

    abrirModal('modal-event');
};

// 7. Crear, editar y eliminar eventos
document.getElementById('form-event').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!usuarioActual) {
        alert('Iniciá sesión para guardar eventos.');
        return;
    }

    const titulo = document.getElementById('event-title').value.trim();
    const fechaValor = eventDateInput.value;
    const descripcion = document.getElementById('event-desc').value.trim();
    const todoElDia = eventAllDayCheckbox.checked;
    const repeticion = eventRepeatSelect.value || 'ninguna';

    if (!titulo || !fechaValor) return;

    let fechaHoraIso;
    let fechaDiaStr;

    if (todoElDia) {
        const [y, m, d] = fechaValor.split('-').map(Number);
        const fechaLocal = new Date(y, m - 1, d, 0, 0, 0, 0);
        fechaHoraIso = fechaLocal.toISOString();
        fechaDiaStr = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    } else {
        const fechaLocal = new Date(fechaValor);
        fechaHoraIso = fechaLocal.toISOString();
        fechaDiaStr = formatearClaveFecha(fechaLocal);
    }

    const datosEvento = {
        titulo,
        fecha_hora: fechaHoraIso,
        fecha_dia: fechaDiaStr,
        todo_el_dia: todoElDia,
        repeticion,
        categoria: eventCategorySelect.value || 'general',
        descripcion
    };

    try {
        if (eventoEditandoId) {
            const previo = eventos.find(item => item.$id === eventoEditandoId);

            if (editandoSoloOcurrencia && claveOcurrenciaEditando && previo) {
                // 1) Excluir la ocurrencia original en la serie
                const nuevasExcluidas = Array.from(
                    new Set([...(previo.fechas_excluidas || []), claveOcurrenciaEditando])
                );
                await updateDoc(
                    doc(db, 'usuarios', usuarioActual.uid, 'eventos', eventoEditandoId),
                    { fechas_excluidas: nuevasExcluidas }
                );
                eventos = eventos.map(ev =>
                    ev.$id === eventoEditandoId
                        ? { ...ev, fechas_excluidas: nuevasExcluidas }
                        : ev
                );

                // 2) Crear un evento independiente con los nuevos datos
                const payloadNueva = {
                    ...datosEvento,
                    repeticion: 'ninguna',
                    fechas_excluidas: []
                };
                const nuevoRef = await addDoc(
                    collection(db, 'usuarios', usuarioActual.uid, 'eventos'),
                    payloadNueva
                );
                eventos.push({ $id: nuevoRef.id, ...payloadNueva });
            } else {
                const docRef = doc(db, 'usuarios', usuarioActual.uid, 'eventos', eventoEditandoId);
                const payload = {
                    ...datosEvento,
                    fechas_excluidas: previo?.fechas_excluidas || []
                };
                await updateDoc(docRef, payload);

                eventos = eventos.map(ev =>
                    ev.$id === eventoEditandoId ? { $id: eventoEditandoId, ...payload } : ev
                );
            }
        }

        resetearModalEvento();
        cerrarModal('modal-event');
        renderizarEventos();
        await evaluarYEnviarNotificaciones();

        if (!document.getElementById('modal-calendar').classList.contains('hidden')) {
            await renderizarCalendario();
        }
    } catch (err) {
        console.error('Error al guardar/editar evento:', err);
        alert('No se pudo guardar el evento.');
    }
});

window.eliminarEvento = async function(idOriginal, claveInstancia = null, esRepeticion = false) {
    if (!usuarioActual) return;
    const ev = eventos.find(item => item.$id === idOriginal);
    if (!ev) return;

    try {
        if ((ev.repeticion || 'ninguna') !== 'ninguna' && esRepeticion && claveInstancia) {
            const soloEsta = confirm(
                'Este evento se repite periódicamente.\n\nAceptar: eliminar solo esta ocurrencia.\nCancelar: eliminar toda la serie repetitiva.'
            );

            if (soloEsta) {
                const nuevasExcluidas = Array.from(new Set([...(ev.fechas_excluidas || []), claveInstancia]));
                await updateDoc(doc(db, 'usuarios', usuarioActual.uid, 'eventos', idOriginal), {
                    fechas_excluidas: nuevasExcluidas
                });
                eventos = eventos.map(item =>
                    item.$id === idOriginal ? { ...item, fechas_excluidas: nuevasExcluidas } : item
                );
                renderizarEventos();
                if (!document.getElementById('modal-calendar').classList.contains('hidden')) {
                    await renderizarCalendario();
                }
                return;
            }
        }

        await deleteDoc(doc(db, 'usuarios', usuarioActual.uid, 'eventos', idOriginal));
        eventos = eventos.filter(item => item.$id !== idOriginal);
        renderizarEventos();

        if (!document.getElementById('modal-calendar').classList.contains('hidden')) {
            await renderizarCalendario();
        }
    } catch (err) {
        console.error('Error al eliminar evento:', err);
        alert('No se pudo eliminar el evento.');
    }
};

// 8. Calendario Mensual y Feriados (Argentina)
function formatearClaveFecha(fechaObj) {
    const y = fechaObj.getFullYear();
    const m = String(fechaObj.getMonth() + 1).padStart(2, '0');
    const d = String(fechaObj.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function inicializarSelectAniosCalendario() {
    const selectYear = document.getElementById('cal-select-year');
    if (!selectYear) return;
    const anioActual = new Date().getFullYear();
    selectYear.innerHTML = '';
    for (let y = anioActual - 5; y <= anioActual + 10; y++) {
        const opt = document.createElement('option');
        opt.value = y;
        opt.textContent = y;
        selectYear.appendChild(opt);
    }
}

function asegurarAnioEnSelect(anio) {
    const selectYear = document.getElementById('cal-select-year');
    if (![...selectYear.options].some(o => Number(o.value) === anio)) {
        const opt = document.createElement('option');
        opt.value = anio;
        opt.textContent = anio;
        selectYear.appendChild(opt);
    }
    selectYear.value = String(anio);
}

async function obtenerFeriadosAnio(anio) {
    if (cacheFeriadosPorAnio[anio]) return cacheFeriadosPorAnio[anio];

    const respaldoFijos = {
        [`${anio}-01-01`]: 'Año Nuevo',
        [`${anio}-03-24`]: 'Día Nacional de la Memoria por la Verdad y la Justicia',
        [`${anio}-04-02`]: 'Día del Veterano y de los Caídos en la Guerra de Malvinas',
        [`${anio}-05-01`]: 'Día del Trabajador',
        [`${anio}-05-25`]: 'Día de la Revolución de Mayo',
        [`${anio}-06-20`]: 'Paso a la Inmortalidad del Gral. Manuel Belgrano',
        [`${anio}-07-09`]: 'Día de la Independencia',
        [`${anio}-12-08`]: 'Inmaculada Concepción de María',
        [`${anio}-12-25`]: 'Navidad'
    };

    try {
        const resp = await fetch(`https://api.argentinadatos.com/v1/feriados/${anio}`);
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        const data = await resp.json();
        const mapa = {};
        data.forEach(item => {
            if (item.fecha && item.nombre) {
                mapa[item.fecha] = item.nombre;
            }
        });
        cacheFeriadosPorAnio[anio] = Object.keys(mapa).length > 0 ? mapa : respaldoFijos;
    } catch (err) {
        console.warn(`No se pudieron cargar feriados online para ${anio}, usando respaldo:`, err);
        cacheFeriadosPorAnio[anio] = respaldoFijos;
    }

    return cacheFeriadosPorAnio[anio];
}

async function renderizarCalendario() {
    const grid = document.getElementById('calendar-grid');
    const holidaysBox = document.getElementById('calendar-month-holidays');
    const selectMonth = document.getElementById('cal-select-month');

    selectMonth.value = String(calMes);
    asegurarAnioEnSelect(calAnio);

    const feriadosAnio = await obtenerFeriadosAnio(calAnio);

    const inicioMesMs = new Date(calAnio, calMes, 1, 0, 0, 0, 0).getTime();
    const finMesMs = new Date(calAnio, calMes + 1, 0, 23, 59, 59, 999).getTime();

    const eventosPorDia = {};
    eventos.forEach(ev => {
        const ocurrencias = expandirEventoEnRango(ev, inicioMesMs, finMesMs);
        ocurrencias.forEach(inst => {
            const clave = inst.claveFechaInstancia;
            if (!eventosPorDia[clave]) eventosPorDia[clave] = [];
            eventosPorDia[clave].push(inst);
        });
    });

    const hoyClave = formatearClaveFecha(new Date());
    const primerDiaSemana = (new Date(calAnio, calMes, 1).getDay() + 6) % 7;
    const diasEnMes = new Date(calAnio, calMes + 1, 0).getDate();

    const prefijoMes = `${calAnio}-${String(calMes + 1).padStart(2, '0')}`;
    if (!calFechaSeleccionada.startsWith(prefijoMes)) {
        calFechaSeleccionada = hoyClave.startsWith(prefijoMes) ? hoyClave : `${prefijoMes}-01`;
    }

    grid.innerHTML = '';

    for (let i = 0; i < primerDiaSemana; i++) {
        const celdaVacia = document.createElement('div');
        celdaVacia.className = 'cal-cell cal-empty';
        grid.appendChild(celdaVacia);
    }

    const feriadosDelMes = [];

    for (let dia = 1; dia <= diasEnMes; dia++) {
        const clave = `${prefijoMes}-${String(dia).padStart(2, '0')}`;
        const nombreFeriado = feriadosAnio[clave];
        const evsDia = (eventosPorDia[clave] || []).sort((a, b) => {
            if (a.todo_el_dia && !b.todo_el_dia) return -1;
            if (!a.todo_el_dia && b.todo_el_dia) return 1;
            return new Date(a.fecha_hora) - new Date(b.fecha_hora);
        });

        if (nombreFeriado) {
            feriadosDelMes.push({ dia, nombre: nombreFeriado });
        }

        const celda = document.createElement('button');
        celda.type = 'button';
        celda.className = [
            'cal-cell',
            clave === hoyClave ? 'cal-today' : '',
            nombreFeriado ? 'cal-holiday' : '',
            clave === calFechaSeleccionada ? 'cal-selected' : ''
        ].filter(Boolean).join(' ');

        let badgesHTML = '';
        if (nombreFeriado) {
            badgesHTML += `<span class="cal-tag-holiday" title="${escaparHTML(nombreFeriado)}">🚩 ${escaparHTML(nombreFeriado)}</span>`;
        }
        if (evsDia.length > 0) {
            const textoEv = evsDia.length === 1
                ? evsDia[0].titulo
                : `${evsDia.length} eventos`;
            badgesHTML += `<span class="cal-tag-event">• ${escaparHTML(textoEv)}</span>`;
        }

        celda.innerHTML = `
            <div class="cal-day-top">
                <span class="cal-day-num">${dia}</span>
            </div>
            <div class="cal-badges">${badgesHTML}</div>
        `;

        celda.addEventListener('click', () => {
            calFechaSeleccionada = clave;
            renderizarCalendario();
        });

        grid.appendChild(celda);
    }

    if (feriadosDelMes.length === 0) {
        holidaysBox.innerHTML = `<strong>Feriados del mes:</strong> No hay feriados nacionales registrados en este mes.`;
    } else {
        const listaStr = feriadosDelMes
            .map(f => `<strong>${f.dia}:</strong> ${escaparHTML(f.nombre)}`)
            .join(' • ');
        holidaysBox.innerHTML = `🚩 <strong>Feriados del mes:</strong> ${listaStr}`;
    }

    renderizarDetalleDiaCalendario(calFechaSeleccionada, feriadosAnio, eventosPorDia);
}

function renderizarDetalleDiaCalendario(claveFecha, feriadosAnio, eventosPorDia) {
    const detailBox = document.getElementById('calendar-day-detail');
    const [anioStr, mesStr, diaStr] = claveFecha.split('-');
    const fechaObj = new Date(Number(anioStr), Number(mesStr) - 1, Number(diaStr));
    const fechaLegible = fechaObj.toLocaleDateString('es-AR', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
    });

    const feriado = feriadosAnio[claveFecha];
    const evsDia = (eventosPorDia[claveFecha] || []).sort((a, b) => {
        if (a.todo_el_dia && !b.todo_el_dia) return -1;
        if (!a.todo_el_dia && b.todo_el_dia) return 1;
        return new Date(a.fecha_hora) - new Date(b.fecha_hora);
    });

    let contenido = `
        <div class="cal-detail-header">
            <strong style="text-transform: capitalize;">📌 ${fechaLegible}</strong>
            <button type="button" class="btn-primary btn-sm" onclick="agendarEnFechaCalendario('${claveFecha}')">
                + Agendar en este día
            </button>
        </div>
    `;

    if (feriado) {
        contenido += `<p style="color: var(--danger); font-size: 0.86rem; font-weight: 600; margin-bottom: 0.5rem;">🚩 Feriado: ${escaparHTML(feriado)}</p>`;
    }

    if (evsDia.length === 0) {
        contenido += `<p class="text-muted" style="font-size: 0.85rem;">No tenés eventos agendados para este día.</p>`;
    } else {
        contenido += `<div class="cal-detail-list">`;
        evsDia.forEach(ev => {
            const horarioLabel = ev.todo_el_dia
                ? '☀️ Todo el día'
                : `${new Date(ev.fecha_hora).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })} hs`;
            const idOriginal = ev.eventoIdOriginal || ev.$id;
            const infoCat = obtenerInfoCategoria(ev.categoria || 'general');

            contenido += `
                <div class="cal-detail-item">
                    <div>
                        <strong>${horarioLabel}</strong> — ${escaparHTML(ev.titulo)}
                        <span class="event-badge event-badge-cat ${infoCat.clase}" style="margin-left: 0.35rem;">${infoCat.etiqueta}</span>
                        ${ev.descripcion ? `<div class="text-muted" style="font-size: 0.8rem;">${escaparHTML(ev.descripcion)}</div>` : ''}
                    </div>
                    <button type="button" class="btn-secondary btn-sm" onclick="prepararEdicionEvento('${idOriginal}', '${claveFecha}')">Editar</button>
                </div>
            `;
        });
        contenido += `</div>`;
    }

    detailBox.innerHTML = contenido;
}

window.agendarEnFechaCalendario = function(claveFecha) {
    resetearModalEvento();
    eventDateInput.value = eventAllDayCheckbox.checked ? claveFecha : `${claveFecha}T09:00`;
    abrirModal('modal-event');
};

window.duplicarEvento = function(idOriginal, claveInstancia = null) {
    const ev = eventos.find(item => item.$id === idOriginal);
    if (!ev) return;

    eventoEditandoId = null;
    document.getElementById('modal-event-title').textContent = 'Duplicar Evento';
    document.getElementById('event-title').value = ev.titulo || '';
    document.getElementById('event-desc').value = ev.descripcion || '';
    eventRepeatSelect.value = ev.repeticion || 'ninguna';
    eventCategorySelect.value = ev.categoria || 'general';

    const esTodoElDia = Boolean(ev.todo_el_dia);
    eventAllDayCheckbox.checked = esTodoElDia;

    if (esTodoElDia) {
        configurarCampoFechaTodoElDia(true);
        eventDateInput.value = claveInstancia || ev.fecha_dia || formatearClaveFecha(new Date(ev.fecha_hora));
    } else {
        configurarCampoFechaTodoElDia(false);
        if (claveInstancia) {
            const base = new Date(ev.fecha_hora);
            const [y, m, d] = claveInstancia.split('-').map(Number);
            const fechaInst = new Date(y, m - 1, d, base.getHours(), base.getMinutes());
            eventDateInput.value = isoParaInputLocal(fechaInst.toISOString());
        } else {
            eventDateInput.value = isoParaInputLocal(ev.fecha_hora);
        }
    }

    abrirModal('modal-event');
};

// 9. Configuración de Auto-borrado
document.getElementById('form-settings').addEventListener('submit', async (e) => {
    e.preventDefault();
    configUsuario.frecuencia_borrado = document.getElementById('cleanup-freq').value;

    if (usuarioActual) {
        try {
            await guardarPreferenciasNube({ frecuencia_borrado: configUsuario.frecuencia_borrado });
        } catch (err) {
            console.error('Error al guardar preferencia:', err);
        }
    }

    actualizarBannerConfig();
    alert('Preferencia de auto-borrado guardada.');
});

document.getElementById('btn-clean-now').addEventListener('click', async () => {
    try {
        await borrarHistorialNube();
        renderizarEventos();
        alert('Historial vaciado.');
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

// 10. Notificaciones: Eventos cercanos (5d, 48h, 24h, 12h), Feriados y Recordatorio diario
function cargarPreferenciasNotifLocal() {
    try {
        const raw = localStorage.getItem(NOTIF_PREFS_LOCAL_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            configUsuario.notificaciones = {
                ...configUsuario.notificaciones,
                ...parsed
            };
        }
    } catch (err) {
        console.warn('No se pudieron leer preferencias locales de notificación:', err);
    }
}

function guardarPreferenciasNotifLocal(prefs) {
    try {
        localStorage.setItem(NOTIF_PREFS_LOCAL_KEY, JSON.stringify(prefs));
    } catch (err) {
        console.warn('No se pudieron guardar preferencias locales de notificación:', err);
    }
}

function sincronizarFormularioNotificaciones() {
    const prefs = configUsuario.notificaciones || {};
    notifCercanosCheckbox.checked = prefs.eventos_cercanos !== false;
    notifFeriadosCheckbox.checked = prefs.feriados !== false;
    notifDiarioCheckbox.checked = prefs.recordatorio_diario !== false;
    notifDiarioHoraInput.value = prefs.hora_diario || '09:00';
    actualizarEstadoPermisoNotif();
}

function actualizarEstadoPermisoNotif() {
    if (!('Notification' in window)) {
        notifPermissionBadge.textContent = 'Permiso: No soportado';
        notifPermissionBadge.className = 'notif-status-pill denied';
        return;
    }

    const perm = Notification.permission;
    if (perm === 'granted') {
        notifPermissionBadge.textContent = 'Permiso: Activado';
        notifPermissionBadge.className = 'notif-status-pill granted';
    } else if (perm === 'denied') {
        notifPermissionBadge.textContent = 'Permiso: Bloqueado en navegador';
        notifPermissionBadge.className = 'notif-status-pill denied';
    } else {
        notifPermissionBadge.textContent = 'Permiso: Pendiente';
        notifPermissionBadge.className = 'notif-status-pill';
    }
}

async function solicitarPermisoNotificaciones() {
    if (!('Notification' in window)) {
        alert('Este navegador no soporta notificaciones del sistema.');
        actualizarEstadoPermisoNotif();
        return 'denied';
    }

    if (Notification.permission === 'granted') {
        actualizarEstadoPermisoNotif();
        return 'granted';
    }

    const resultado = await Notification.requestPermission();
    actualizarEstadoPermisoNotif();
    return resultado;
}

function obtenerRegistroNotificacionesEnviadas() {
    try {
        return JSON.parse(localStorage.getItem(NOTIF_STORAGE_KEY) || '{}');
    } catch {
        return {};
    }
}

function marcarNotificacionEnviada(claveUnica) {
    const registro = obtenerRegistroNotificacionesEnviadas();
    registro[claveUnica] = Date.now();

    const limiteMs = 45 * 24 * 60 * 60 * 1000;
    const ahora = Date.now();
    Object.keys(registro).forEach(k => {
        if (ahora - registro[k] > limiteMs) {
            delete registro[k];
        }
    });

    try {
        localStorage.setItem(NOTIF_STORAGE_KEY, JSON.stringify(registro));
    } catch (err) {
        console.warn('No se pudo guardar historial de notificaciones enviadas:', err);
    }
}

function yaFueEnviada(claveUnica) {
    const registro = obtenerRegistroNotificacionesEnviadas();
    return Boolean(registro[claveUnica]);
}

async function dispararNotificacionSistema(titulo, cuerpo, tag) {
    if (!('Notification' in window) || Notification.permission !== 'granted') {
        return false;
    }

    try {
        if ('serviceWorker' in navigator) {
            const reg = await navigator.serviceWorker.getRegistration();
            if (reg && typeof reg.showNotification === 'function') {
                await reg.showNotification(titulo, {
                    body: cuerpo,
                    icon: 'Logo-Agenda.png',
                    badge: 'Logo-Agenda.png',
                    tag
                });
                return true;
            }
        }
    } catch (err) {
        console.warn('Fallo showNotification vía SW, usando Notification directa:', err);
    }

    new Notification(titulo, {
        body: cuerpo,
        icon: 'Logo-Agenda.png',
        tag
    });
    return true;
}

function iniciarMotorNotificaciones() {
    if (intervaloNotificaciones) clearInterval(intervaloNotificaciones);
    evaluarYEnviarNotificaciones();
    intervaloNotificaciones = setInterval(() => {
        evaluarYEnviarNotificaciones();
    }, 60 * 1000);
}

async function evaluarYEnviarNotificaciones() {
    const prefs = configUsuario.notificaciones || {};
    if (!('Notification' in window) || Notification.permission !== 'granted') {
        return;
    }

    const ahora = new Date();
    const ahoraMs = ahora.getTime();
    const hoyClave = formatearClaveFecha(ahora);

    // A) Eventos cercanos: 5 días, 48hs, 24hs y 12hs antes
    if (prefs.eventos_cercanos !== false && eventos.length > 0) {
        const rangoInicio = ahoraMs - 24 * 60 * 60 * 1000;
        const rangoFin = ahoraMs + 6 * 24 * 60 * 60 * 1000;

        for (const ev of eventos) {
            const instancias = expandirEventoEnRango(ev, rangoInicio, rangoFin);
            for (const inst of instancias) {
                const objetivoMs = obtenerTimestampObjetivoNotificacion(inst);
                const diferenciaMs = objetivoMs - ahoraMs;

                if (diferenciaMs <= 0) continue;

                for (const hito of HITOS_EVENTO_CERCANO) {
                    if (diferenciaMs <= hito.msAntes) {
                        const claveNotif = `ev_${inst.eventoIdOriginal || inst.$id}_${inst.claveFechaInstancia}_${hito.id}`;
                        if (!yaFueEnviada(claveNotif)) {
                            const fechaStr = obtenerFechaLocalDeEvento(inst).toLocaleDateString('es-AR', {
                                weekday: 'short', day: '2-digit', month: 'short'
                            });
                            const horaStr = inst.todo_el_dia
                                ? 'Todo el día'
                                : `${new Date(inst.fecha_hora).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })} hs`;

                            await dispararNotificacionSistema(
                                `⏰ Evento en ${hito.etiqueta}: ${inst.titulo}`,
                                `${fechaStr} • ${horaStr}${inst.descripcion ? ` — ${inst.descripcion}` : ''}`,
                                claveNotif
                            );
                            marcarNotificacionEnviada(claveNotif);
                        }
                    }
                }
            }
        }
    }

    // B) Feriados (feriado de hoy o próximo en 24h)
    if (prefs.feriados !== false) {
        const feriadosHoyAnio = await obtenerFeriadosAnio(ahora.getFullYear());
        const manana = new Date(ahoraMs + 24 * 60 * 60 * 1000);
        const feriadosMananaAnio = manana.getFullYear() === ahora.getFullYear()
            ? feriadosHoyAnio
            : await obtenerFeriadosAnio(manana.getFullYear());
        const mananaClave = formatearClaveFecha(manana);

        if (feriadosHoyAnio[hoyClave]) {
            const claveFeriadoHoy = `feriado_hoy_${hoyClave}`;
            if (!yaFueEnviada(claveFeriadoHoy)) {
                await dispararNotificacionSistema(
                    `🚩 Feriado hoy: ${feriadosHoyAnio[hoyClave]}`,
                    `Hoy ${ahora.toLocaleDateString('es-AR', { day: '2-digit', month: 'long' })} es feriado nacional.`,
                    claveFeriadoHoy
                );
                marcarNotificacionEnviada(claveFeriadoHoy);
            }
        }

        if (feriadosMananaAnio[mananaClave]) {
            const claveFeriadoManana = `feriado_manana_${mananaClave}`;
            if (!yaFueEnviada(claveFeriadoManana)) {
                await dispararNotificacionSistema(
                    `🚩 Feriado mañana: ${feriadosMananaAnio[mananaClave]}`,
                    `Mañana ${manana.toLocaleDateString('es-AR', { day: '2-digit', month: 'long' })} es feriado nacional.`,
                    claveFeriadoManana
                );
                marcarNotificacionEnviada(claveFeriadoManana);
            }
        }
    }

    // C) Recordatorio diario a la hora configurada
    if (prefs.recordatorio_diario !== false) {
        const [horaProgStr, minProgStr] = (prefs.hora_diario || '09:00').split(':');
        const horaProg = Number(horaProgStr);
        const minProg = Number(minProgStr);

        const programadoHoy = new Date(
            ahora.getFullYear(),
            ahora.getMonth(),
            ahora.getDate(),
            horaProg,
            minProg,
            0,
            0
        ).getTime();

        if (ahoraMs >= programadoHoy) {
            const claveDiario = `diario_${hoyClave}`;
            if (!yaFueEnviada(claveDiario)) {
                const inicioHoy = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate(), 0, 0, 0, 0).getTime();
                const finHoy = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate(), 23, 59, 59, 999).getTime();

                const evsHoy = [];
                eventos.forEach(ev => {
                    expandirEventoEnRango(ev, inicioHoy, finHoy).forEach(inst => evsHoy.push(inst));
                });

                const feriadosAnio = await obtenerFeriadosAnio(ahora.getFullYear());
                const feriadoHoy = feriadosAnio[hoyClave];

                const partes = [];
                if (feriadoHoy) partes.push(`Feriado: ${feriadoHoy}`);
                if (evsHoy.length > 0) {
                    const nombres = evsHoy.slice(0, 3).map(e => e.titulo).join(', ');
                    const extra = evsHoy.length > 3 ? ` (+${evsHoy.length - 3} más)` : '';
                    partes.push(`${evsHoy.length} evento(s): ${nombres}${extra}`);
                } else {
                    partes.push('No tenés eventos agendados hoy.');
                }

                await dispararNotificacionSistema(
                    '☀️ Recordatorio diario de tu agenda',
                    partes.join(' • '),
                    claveDiario
                );
                marcarNotificacionEnviada(claveDiario);
            }
        }
    }
}

document.getElementById('btn-request-notif-perm').addEventListener('click', async () => {
    const estado = await solicitarPermisoNotificaciones();
    if (estado === 'granted') {
        await registrarTokenPushEnFirestore().catch(err =>
            console.warn('No se pudo registrar token push:', err)
        );
        await evaluarYEnviarNotificaciones();
    } else if (estado === 'denied') {
        alert('Las notificaciones están bloqueadas en el navegador. Habilitalas desde la configuración del sitio en Android/navegador.');
    }
});

document.getElementById('btn-test-notif').addEventListener('click', async () => {
    const estado = await solicitarPermisoNotificaciones();
    if (estado !== 'granted') {
        alert('Primero habilitá el permiso de notificaciones en el navegador.');
        return;
    }
    await dispararNotificacionSistema(
        '🔔 Notificaciones activas',
        'Así verás los avisos de eventos cercanos (5d, 48h, 24h, 12h), feriados y recordatorio diario.',
        'test_notif_agenda'
    );
});

document.getElementById('form-notifications').addEventListener('submit', async (e) => {
    e.preventDefault();

    const nuevasPrefs = {
        eventos_cercanos: notifCercanosCheckbox.checked,
        feriados: notifFeriadosCheckbox.checked,
        recordatorio_diario: notifDiarioCheckbox.checked,
        hora_diario: notifDiarioHoraInput.value || '09:00'
    };

    configUsuario.notificaciones = nuevasPrefs;
    guardarPreferenciasNotifLocal(nuevasPrefs);

    if (usuarioActual) {
        try {
            await guardarPreferenciasNube({ notificaciones: configUsuario.notificaciones });
        } catch (err) {
            console.error('Error al guardar configuración de notificaciones:', err);
        }
    }

    if (nuevasPrefs.eventos_cercanos || nuevasPrefs.feriados || nuevasPrefs.recordatorio_diario) {
        const perm = await solicitarPermisoNotificaciones();
        if (perm === 'granted') {
            await registrarTokenPushEnFirestore().catch(err =>
                console.warn('No se pudo registrar token push:', err)
            );
        }
        await evaluarYEnviarNotificaciones();
    }

    alert('Preferencias de notificaciones guardadas.');
});

// 11. Personalización Visual (Colores, Tipografía, Redondeo, Imagen de Fondo y Opacidad)
function cargarAparienciaLocal() {
    try {
        const raw = localStorage.getItem(APPEARANCE_LOCAL_KEY);
        if (raw) {
            aparienciaUsuario = {
                ...APARIENCIA_POR_DEFECTO,
                ...JSON.parse(raw)
            };
        }
    } catch (err) {
        console.warn('No se pudo leer la apariencia guardada:', err);
    }
}

function guardarAparienciaLocal(datos) {
    try {
        localStorage.setItem(APPEARANCE_LOCAL_KEY, JSON.stringify(datos));
    } catch (err) {
        console.warn('No se pudo guardar la apariencia localmente:', err);
    }
}

function oscurecerHex(hex, porcentaje = 15) {
    const limpio = hex.replace('#', '');
    if (limpio.length !== 6) return hex;
    const num = parseInt(limpio, 16);
    const factor = 1 - porcentaje / 100;
    const r = Math.max(0, Math.min(255, Math.round(((num >> 16) & 255) * factor)));
    const g = Math.max(0, Math.min(255, Math.round(((num >> 8) & 255) * factor)));
    const b = Math.max(0, Math.min(255, Math.round((num & 255) * factor)));
    return `#${[r, g, b].map(v => v.toString(16).padStart(2, '0')).join('')}`;
}

function aplicarApariencia(datos) {
    const root = document.documentElement;

    // Color de fondo
    if (datos.bgColor) {
        root.style.setProperty('--bg-body', datos.bgColor);
    } else {
        root.style.removeProperty('--bg-body');
    }

    // Color de texto
    if (datos.textColor) {
        root.style.setProperty('--text-main', datos.textColor);
    } else {
        root.style.removeProperty('--text-main');
    }

    // Color de botones principales
    if (datos.btnColor) {
        root.style.setProperty('--primary', datos.btnColor);
        root.style.setProperty('--primary-hover', oscurecerHex(datos.btnColor, 14));
    } else {
        root.style.removeProperty('--primary');
        root.style.removeProperty('--primary-hover');
    }

    // Tipografía
    const fuenteCss = FUENTES_DISPONIBLES[datos.fontFamily] || FUENTES_DISPONIBLES.system;
    root.style.setProperty('--font-family-custom', fuenteCss);

    // Redondeo de tarjetas
    const radio = Number.isFinite(Number(datos.cardRadius)) ? Number(datos.cardRadius) : 12;
    root.style.setProperty('--card-radius', `${radio}px`);

    // Imagen de fondo y opacidad
    const opacidad = Number.isFinite(Number(datos.bgImageOpacity)) ? Number(datos.bgImageOpacity) : 35;
    root.style.setProperty('--bg-image-opacity', String(opacidad / 100));

    if (datos.bgImageDataUrl) {
        root.style.setProperty('--bg-image-url', `url("${datos.bgImageDataUrl}")`);
        customBgLayer.classList.remove('hidden');
    } else {
        root.style.setProperty('--bg-image-url', 'none');
        customBgLayer.classList.add('hidden');
    }
}

function sincronizarControlesApariencia() {
    const esOscuro = document.documentElement.getAttribute('data-theme') === 'dark';

    customBgColorInput.value = aparienciaUsuario.bgColor || (esOscuro ? '#0f172a' : '#f4f6f9');
    customTextColorInput.value = aparienciaUsuario.textColor || (esOscuro ? '#f8fafc' : '#1e293b');
    customBtnColorInput.value = aparienciaUsuario.btnColor || (esOscuro ? '#3b82f6' : '#2563eb');
    customFontFamilySelect.value = aparienciaUsuario.fontFamily || 'system';

    const radio = Number.isFinite(Number(aparienciaUsuario.cardRadius)) ? Number(aparienciaUsuario.cardRadius) : 12;
    customCardRadiusInput.value = String(radio);
    customRadiusValue.textContent = `${radio} px`;

    const opacidad = Number.isFinite(Number(aparienciaUsuario.bgImageOpacity)) ? Number(aparienciaUsuario.bgImageOpacity) : 35;
    customBgOpacityInput.value = String(opacidad);
    customOpacityValue.textContent = `${opacidad}%`;

    const tieneImagen = Boolean(aparienciaUsuario.bgImageDataUrl);
    btnRemoveBgImage.classList.toggle('hidden', !tieneImagen);
    bgImageStatus.textContent = tieneImagen
        ? 'Imagen personalizada activa.'
        : 'Ninguna imagen seleccionada.';
}

function redimensionarImagenADataUrl(file, maxAncho = 1600, calidad = 0.82) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
        reader.onload = () => {
            const img = new Image();
            img.onerror = () => reject(new Error('Formato de imagen inválido.'));
            img.onload = () => {
                let ancho = img.width;
                let alto = img.height;
                if (ancho > maxAncho) {
                    alto = Math.round((alto * maxAncho) / ancho);
                    ancho = maxAncho;
                }
                const canvas = document.createElement('canvas');
                canvas.width = ancho;
                canvas.height = alto;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, ancho, alto);
                resolve(canvas.toDataURL('image/jpeg', calidad));
            };
            img.src = reader.result;
        };
        reader.readAsDataURL(file);
    });
}

// 12. Utilidades de UI, Menú Móvil, Modales y Tema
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

    eventAllDayCheckbox.addEventListener('change', (e) => {
        configurarCampoFechaTodoElDia(e.target.checked);
    });

    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            tabActual = btn.dataset.tab;
            renderizarEventos();
        });
    });

    // Búsqueda y filtro por período
    searchInput.addEventListener('input', (e) => {
        textoBusqueda = e.target.value;
        renderizarEventos();
    });

    categoryFilter.addEventListener('change', (e) => {
        filtroCategoria = e.target.value;
        renderizarEventos();
    });

    dateFilter.addEventListener('change', (e) => {
        filtroFecha = e.target.value;
        renderizarEventos();
    });

    btnClearFilters.addEventListener('click', () => {
        textoBusqueda = '';
        filtroFecha = 'todos';
        filtroCategoria = 'todas';
        searchInput.value = '';
        dateFilter.value = 'todos';
        categoryFilter.value = 'todas';
        renderizarEventos();
    });

    // Abrir calendario y navegación de meses/años
    document.getElementById('btn-calendar').addEventListener('click', async () => {
        const hoy = new Date();
        calAnio = hoy.getFullYear();
        calMes = hoy.getMonth();
        calFechaSeleccionada = formatearClaveFecha(hoy);
        abrirModal('modal-calendar');
        if (navActions.classList.contains('open')) toggleMenu();
        await renderizarCalendario();
    });

    document.getElementById('cal-prev-month').addEventListener('click', async () => {
        calMes--;
        if (calMes < 0) {
            calMes = 11;
            calAnio--;
        }
        await renderizarCalendario();
    });

    document.getElementById('cal-next-month').addEventListener('click', async () => {
        calMes++;
        if (calMes > 11) {
            calMes = 0;
            calAnio++;
        }
        await renderizarCalendario();
    });

    document.getElementById('cal-today').addEventListener('click', async () => {
        const hoy = new Date();
        calAnio = hoy.getFullYear();
        calMes = hoy.getMonth();
        calFechaSeleccionada = formatearClaveFecha(hoy);
        await renderizarCalendario();
    });

    document.getElementById('cal-select-month').addEventListener('change', async (e) => {
        calMes = Number(e.target.value);
        await renderizarCalendario();
    });

    document.getElementById('cal-select-year').addEventListener('change', async (e) => {
        calAnio = Number(e.target.value);
        await renderizarCalendario();
    });

    document.getElementById('btn-new-event').addEventListener('click', () => {
        resetearModalEvento();
        abrirModal('modal-event');
    });

    // Abrir modal unificado de Ajustes
    document.getElementById('btn-settings').addEventListener('click', () => {
        sincronizarControlesApariencia();
        sincronizarFormularioNotificaciones();
        actualizarBannerConfig();
        abrirModal('modal-settings');
        if (navActions.classList.contains('open')) toggleMenu();
    });

    // Controles en vivo de Personalización
    customBgColorInput.addEventListener('input', (e) => {
        aparienciaUsuario.bgColor = e.target.value;
        aplicarApariencia(aparienciaUsuario);
    });

    customTextColorInput.addEventListener('input', (e) => {
        aparienciaUsuario.textColor = e.target.value;
        aplicarApariencia(aparienciaUsuario);
    });

    customBtnColorInput.addEventListener('input', (e) => {
        aparienciaUsuario.btnColor = e.target.value;
        aplicarApariencia(aparienciaUsuario);
    });

    document.querySelectorAll('[data-reset-color]').forEach(btn => {
        btn.addEventListener('click', () => {
            const campo = btn.dataset.resetColor;
            aparienciaUsuario[campo] = '';
            aplicarApariencia(aparienciaUsuario);
            sincronizarControlesApariencia();
        });
    });

    customFontFamilySelect.addEventListener('change', (e) => {
        aparienciaUsuario.fontFamily = e.target.value;
        aplicarApariencia(aparienciaUsuario);
    });

    customCardRadiusInput.addEventListener('input', (e) => {
        const val = Number(e.target.value);
        aparienciaUsuario.cardRadius = val;
        customRadiusValue.textContent = `${val} px`;
        aplicarApariencia(aparienciaUsuario);
    });

    customBgOpacityInput.addEventListener('input', (e) => {
        const val = Number(e.target.value);
        aparienciaUsuario.bgImageOpacity = val;
        customOpacityValue.textContent = `${val}%`;
        aplicarApariencia(aparienciaUsuario);
    });

    document.getElementById('btn-upload-bg-image').addEventListener('click', () => {
        inputBgImage.value = '';
        inputBgImage.click();
    });

    inputBgImage.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
            const dataUrl = await redimensionarImagenADataUrl(file);
            aparienciaUsuario.bgImageDataUrl = dataUrl;
            aplicarApariencia(aparienciaUsuario);
            sincronizarControlesApariencia();
        } catch (err) {
            console.error('Error al cargar imagen de fondo:', err);
            alert('No se pudo cargar la imagen seleccionada.');
        }
    });

    btnRemoveBgImage.addEventListener('click', () => {
        aparienciaUsuario.bgImageDataUrl = '';
        aplicarApariencia(aparienciaUsuario);
        sincronizarControlesApariencia();
    });

    document.getElementById('btn-save-appearance').addEventListener('click', async () => {
        guardarAparienciaLocal(aparienciaUsuario);

        if (usuarioActual) {
            try {
                const { bgImageDataUrl, ...aparienciaNube } = aparienciaUsuario;
                configUsuario.apariencia = aparienciaNube;
                await guardarPreferenciasNube({ apariencia: aparienciaNube });
            } catch (err) {
                console.error('Error al guardar apariencia en la nube:', err);
            }
        }

        alert('Apariencia guardada.');
    });

    document.getElementById('btn-reset-appearance').addEventListener('click', async () => {
        aparienciaUsuario = { ...APARIENCIA_POR_DEFECTO };
        guardarAparienciaLocal(aparienciaUsuario);
        aplicarApariencia(aparienciaUsuario);
        sincronizarControlesApariencia();

        if (usuarioActual) {
            try {
                const { bgImageDataUrl, ...aparienciaNube } = aparienciaUsuario;
                configUsuario.apariencia = aparienciaNube;
                await guardarPreferenciasNube({ apariencia: aparienciaNube });
            } catch (err) {
                console.error('Error al restaurar apariencia en la nube:', err);
            }
        }
    });

    document.querySelectorAll('[data-close]').forEach(btn => {
        btn.addEventListener('click', () => {
            if (btn.dataset.close === 'modal-event') resetearModalEvento();
            cerrarModal(btn.dataset.close);
        });
    });

    document.getElementById('btn-theme').addEventListener('click', () => {
        const html = document.documentElement;
        const nuevoTema = html.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
        html.setAttribute('data-theme', nuevoTema);
        localStorage.setItem('agenda_theme', nuevoTema);
        sincronizarControlesApariencia();
    });
}

function abrirModal(id) { document.getElementById(id).classList.remove('hidden'); }
function cerrarModal(id) { document.getElementById(id).classList.add('hidden'); }

function aplicarTemaGuardado() {
    const tema = localStorage.getItem('agenda_theme') || 'light';
    document.documentElement.setAttribute('data-theme', tema);
}