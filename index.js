const { onSchedule } = require("firebase-functions/v2/scheduler");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");

initializeApp();
const db = getFirestore();
const messaging = getMessaging();

const ZONA_HORARIA = "America/Argentina/Buenos_Aires";

const HITOS_EVENTO = [
    { id: "5d", etiqueta: "5 días", msAntes: 5 * 24 * 60 * 60 * 1000 },
    { id: "48h", etiqueta: "48 horas", msAntes: 48 * 60 * 60 * 1000 },
    { id: "24h", etiqueta: "24 horas", msAntes: 24 * 60 * 60 * 1000 },
    { id: "12h", etiqueta: "12 horas", msAntes: 12 * 60 * 60 * 1000 }
];

// Obtener fecha/hora actual en Argentina (UTC-3)
function obtenerAhoraArgentina() {
    const ahora = new Date();
    const partes = new Intl.DateTimeFormat("en-CA", {
        timeZone: ZONA_HORARIA,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false
    }).formatToParts(ahora);

    const map = {};
    partes.forEach((p) => { map[p.type] = p.value; });

    return {
        ahoraMs: ahora.getTime(),
        anio: Number(map.year),
        mes: Number(map.month),
        dia: Number(map.day),
        hora: Number(map.hour),
        minuto: Number(map.minute),
        claveHoy: `${map.year}-${map.month}-${map.day}`
    };
}

function formatearClave(y, m, d) {
    return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function construirFechaArg(y, m, d, hh = 0, mm = 0) {
    const ultimoDia = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const diaOk = Math.min(d, ultimoDia);
    // Argentina es UTC-3 (sin horario de verano)
    return new Date(Date.UTC(y, m - 1, diaOk, hh + 3, mm, 0, 0));
}

function obtenerComponentesArg(dateObj) {
    const partes = new Intl.DateTimeFormat("en-CA", {
        timeZone: ZONA_HORARIA,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
    }).formatToParts(dateObj);
    const map = {};
    partes.forEach((p) => { map[p.type] = p.value; });
    return {
        anio: Number(map.year),
        mes: Number(map.month),
        dia: Number(map.day),
        hora: Number(map.hour),
        minuto: Number(map.minute),
        clave: `${map.year}-${map.month}-${map.day}`,
        diaSemana: new Date(Date.UTC(Number(map.year), Number(map.month) - 1, Number(map.day))).getUTCDay()
    };
}

function expandirEvento(ev, rangoInicioMs, rangoFinMs) {
    const rep = ev.repeticion || "ninguna";
    const excluidas = new Set(ev.fechas_excluidas || []);

    let baseComp;
    if (ev.todo_el_dia && ev.fecha_dia) {
        const [y, m, d] = ev.fecha_dia.split("-").map(Number);
        baseComp = { anio: y, mes: m, dia: d, hora: 9, minuto: 0, clave: ev.fecha_dia };
    } else {
        baseComp = obtenerComponentesArg(new Date(ev.fecha_hora));
    }

    const baseStartMs = construirFechaArg(baseComp.anio, baseComp.mes, baseComp.dia, 0, 0).getTime();

    if (rep === "ninguna") {
        const objDate = ev.todo_el_dia
            ? construirFechaArg(baseComp.anio, baseComp.mes, baseComp.dia, 9, 0)
            : new Date(ev.fecha_hora);
        const ts = objDate.getTime();
        if (ts >= rangoInicioMs && ts <= rangoFinMs) {
            return [{ ...ev, objetivoMs: ts, claveInstancia: baseComp.clave }];
        }
        return [];
    }

    const instancias = [];
    const inicioComp = obtenerComponentesArg(new Date(Math.max(rangoInicioMs, baseStartMs)));

    if (rep === "semanal") {
        const diaObjetivo = new Date(Date.UTC(baseComp.anio, baseComp.mes - 1, baseComp.dia)).getUTCDay();
        let cursor = construirFechaArg(
            inicioComp.anio,
            inicioComp.mes,
            inicioComp.dia,
            ev.todo_el_dia ? 9 : baseComp.hora,
            ev.todo_el_dia ? 0 : baseComp.minuto
        );
        const diff = (diaObjetivo - inicioComp.diaSemana + 7) % 7;
        cursor = new Date(cursor.getTime() + diff * 86400000);

        while (cursor.getTime() <= rangoFinMs) {
            const c = obtenerComponentesArg(cursor);
            if (!excluidas.has(c.clave) && cursor.getTime() >= baseStartMs) {
                instancias.push({ ...ev, objetivoMs: cursor.getTime(), claveInstancia: c.clave });
            }
            cursor = new Date(cursor.getTime() + 7 * 86400000);
        }
        return instancias;
    }

    if (rep === "mensual") {
        let y = inicioComp.anio;
        let m = inicioComp.mes;
        const finComp = obtenerComponentesArg(new Date(rangoFinMs));

        while (y < finComp.anio || (y === finComp.anio && m <= finComp.mes)) {
            const instDate = construirFechaArg(
                y,
                m,
                baseComp.dia,
                ev.todo_el_dia ? 9 : baseComp.hora,
                ev.todo_el_dia ? 0 : baseComp.minuto
            );
            const clave = formatearClave(y, m, Math.min(baseComp.dia, new Date(Date.UTC(y, m, 0)).getUTCDate()));
            if (instDate.getTime() >= rangoInicioMs && instDate.getTime() <= rangoFinMs && instDate.getTime() >= baseStartMs && !excluidas.has(clave)) {
                instancias.push({ ...ev, objetivoMs: instDate.getTime(), claveInstancia: clave });
            }
            m++;
            if (m > 12) { m = 1; y++; }
        }
        return instancias;
    }

    if (rep === "anual") {
        const finAnio = obtenerComponentesArg(new Date(rangoFinMs)).anio;
        for (let y = inicioComp.anio; y <= finAnio; y++) {
            const instDate = construirFechaArg(
                y,
                baseComp.mes,
                baseComp.dia,
                ev.todo_el_dia ? 9 : baseComp.hora,
                ev.todo_el_dia ? 0 : baseComp.minuto
            );
            const clave = formatearClave(y, baseComp.mes, Math.min(baseComp.dia, new Date(Date.UTC(y, baseComp.mes, 0)).getUTCDate()));
            if (instDate.getTime() >= rangoInicioMs && instDate.getTime() <= rangoFinMs && instDate.getTime() >= baseStartMs && !excluidas.has(clave)) {
                instancias.push({ ...ev, objetivoMs: instDate.getTime(), claveInstancia: clave });
            }
        }
        return instancias;
    }

    return [];
}

async function obtenerFeriados(anio) {
    try {
        const resp = await fetch(`https://api.argentinadatos.com/v1/feriados/${anio}`);
        if (!resp.ok) return {};
        const data = await resp.json();
        const mapa = {};
        data.forEach((f) => { if (f.fecha && f.nombre) mapa[f.fecha] = f.nombre; });
        return mapa;
    } catch {
        return {};
    }
}

exports.enviarNotificacionesProgramadas = onSchedule(
    {
        schedule: "every 15 minutes",
        timeZone: ZONA_HORARIA
    },
    async () => {
        const arg = obtenerAhoraArgentina();
        const feriadosAnio = await obtenerFeriados(arg.anio);
        const mananaDate = new Date(arg.ahoraMs + 24 * 60 * 60 * 1000);
        const mananaComp = obtenerComponentesArg(mananaDate);
        const feriadosManana = mananaComp.anio === arg.anio ? feriadosAnio : await obtenerFeriados(mananaComp.anio);

        const usuariosSnap = await db.collection("usuarios").get();

        for (const userDoc of usuariosSnap.docs) {
            const uid = userDoc.id;

            // 1. Verificar si el usuario tiene tokens push registrados
            const tokensSnap = await db.collection("usuarios").doc(uid).collection("tokens").get();
            if (tokensSnap.empty) continue;

            const tokensDocs = tokensSnap.docs.map((d) => ({ id: d.id, token: d.data().token })).filter((t) => t.token);
            if (tokensDocs.length === 0) continue;

            // 2. Leer preferencias
            const prefSnap = await db.collection("usuarios").doc(uid).collection("config").doc("preferencias").get();
            const prefs = prefSnap.exists ? (prefSnap.data().notificaciones || {}) : {};

            // 3. Leer historial de notificaciones ya enviadas en la nube
            const sentRef = db.collection("usuarios").doc(uid).collection("config").doc("notificaciones_enviadas");
            const sentSnap = await sentRef.get();
            const sentMap = sentSnap.exists ? sentSnap.data() : {};
            const nuevasEnviadas = {};

            const avisosAEnviar = [];

            // 4. Leer eventos del usuario
            const evSnap = await db.collection("usuarios").doc(uid).collection("eventos").get();
            const eventos = evSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

            // A) Eventos cercanos (5d, 48h, 24h, 12h)
            if (prefs.eventos_cercanos !== false && eventos.length > 0) {
                const rangoInicio = arg.ahoraMs;
                const rangoFin = arg.ahoraMs + 6 * 24 * 60 * 60 * 1000;

                for (const ev of eventos) {
                    const instancias = expandirEvento(ev, rangoInicio, rangoFin);
                    for (const inst of instancias) {
                        const diffMs = inst.objetivoMs - arg.ahoraMs;
                        if (diffMs <= 0) continue;

                        for (const hito of HITOS_EVENTO) {
                            if (diffMs <= hito.msAntes) {
                                const clave = `ev_${inst.id}_${inst.claveInstancia}_${hito.id}`;
                                if (!sentMap[clave] && !nuevasEnviadas[clave]) {
                                    avisosAEnviar.push({
                                        title: `⏰ Evento en ${hito.etiqueta}: ${inst.titulo}`,
                                        body: `${inst.claveInstancia}${inst.descripcion ? ` — ${inst.descripcion}` : ""}`,
                                        tag: clave
                                    });
                                    nuevasEnviadas[clave] = arg.ahoraMs;
                                }
                            }
                        }
                    }
                }
            }

            // B) Feriados (hoy y mañana)
            if (prefs.feriados !== false) {
                if (feriadosAnio[arg.claveHoy]) {
                    const clave = `feriado_hoy_${arg.claveHoy}`;
                    if (!sentMap[clave] && !nuevasEnviadas[clave]) {
                        avisosAEnviar.push({
                            title: `🚩 Feriado hoy: ${feriadosAnio[arg.claveHoy]}`,
                            body: "Hoy es feriado nacional en Argentina.",
                            tag: clave
                        });
                        nuevasEnviadas[clave] = arg.ahoraMs;
                    }
                }
                if (feriadosManana[mananaComp.clave]) {
                    const clave = `feriado_manana_${mananaComp.clave}`;
                    if (!sentMap[clave] && !nuevasEnviadas[clave]) {
                        avisosAEnviar.push({
                            title: `🚩 Feriado mañana: ${feriadosManana[mananaComp.clave]}`,
                            body: "Mañana es feriado nacional en Argentina.",
                            tag: clave
                        });
                        nuevasEnviadas[clave] = arg.ahoraMs;
                    }
                }
            }

            // C) Recordatorio diario
            if (prefs.recordatorio_diario !== false) {
                const [hhStr, mmStr] = (prefs.hora_diario || "09:00").split(":");
                const minActuales = arg.hora * 60 + arg.minuto;
                const minProg = Number(hhStr) * 60 + Number(mmStr);

                if (minActuales >= minProg) {
                    const clave = `diario_${arg.claveHoy}`;
                    if (!sentMap[clave] && !nuevasEnviadas[clave]) {
                        const inicioHoyMs = construirFechaArg(arg.anio, arg.mes, arg.dia, 0, 0).getTime();
                        const finHoyMs = construirFechaArg(arg.anio, arg.mes, arg.dia, 23, 59).getTime();

                        const evsHoy = [];
                        eventos.forEach((ev) => {
                            expandirEvento(ev, inicioHoyMs, finHoyMs).forEach((i) => evsHoy.push(i));
                        });

                        const partes = [];
                        if (feriadosAnio[arg.claveHoy]) partes.push(`Feriado: ${feriadosAnio[arg.claveHoy]}`);
                        if (evsHoy.length > 0) {
                            const nombres = evsHoy.slice(0, 3).map((e) => e.titulo).join(", ");
                            partes.push(`${evsHoy.length} evento(s): ${nombres}`);
                        } else {
                            partes.push("No tenés eventos agendados hoy.");
                        }

                        avisosAEnviar.push({
                            title: "☀️ Recordatorio diario de tu agenda",
                            body: partes.join(" • "),
                            tag: clave
                        });
                        nuevasEnviadas[clave] = arg.ahoraMs;
                    }
                }
            }

            if (avisosAEnviar.length === 0) continue;

            // 5. Enviar todos los avisos pendientes a los dispositivos del usuario
            const listaTokens = tokensDocs.map((t) => t.token);
            const tokensInvalidos = new Set();

            for (const aviso of avisosAEnviar) {
                const resp = await messaging.sendEachForMulticast({
                    tokens: listaTokens,
                    notification: {
                        title: aviso.title,
                        body: aviso.body
                    },
                    data: {
                        title: aviso.title,
                        body: aviso.body,
                        tag: aviso.tag
                    },
                    webpush: {
                        notification: {
                            icon: "./Logo-Agenda.png",
                            badge: "./Logo-Agenda.png",
                            tag: aviso.tag
                        }
                    }
                });

                resp.responses.forEach((r, idx) => {
                    if (!r.success) {
                        const code = r.error?.code || "";
                        if (code.includes("registration-token-not-registered") || code.includes("invalid-registration-token")) {
                            tokensInvalidos.add(tokensDocs[idx].id);
                        }
                    }
                });
            }

            // 6. Limpiar tokens vencidos y guardar registro de avisos enviados
            for (const docId of tokensInvalidos) {
                await db.collection("usuarios").doc(uid).collection("tokens").doc(docId).delete();
            }

            // Limpiar claves viejas (> 45 días) para que el documento no crezca infinito
            const limiteViejo = arg.ahoraMs - 45 * 24 * 60 * 60 * 1000;
            const limpieza = {};
            Object.entries(sentMap).forEach(([k, ts]) => {
                if (typeof ts === "number" && ts < limiteViejo) {
                    limpieza[k] = FieldValue.delete();
                }
            });

            await sentRef.set({ ...nuevasEnviadas, ...limpieza }, { merge: true });
        }
    }
);