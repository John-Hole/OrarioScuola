/**
 * widget_helper.js - Utilità di supporto e integrazione per Samsung Galaxy S24
 * Calcola i payload per KWGT / Lock screen e offre formule pronte per One UI.
 */

import { timeToMinutes } from './timeline.js';
import { cleanRoom, shortenSubject, getSubjectColor, canonicalizeDayName } from './subject_normalizer.js';

export { cleanRoom, shortenSubject, getSubjectColor };

export function generateKWGTCodeSnippet(jsonUrl) {
  return {
    materia_e_aula: `$wg("${jsonUrl}", json, .title)$ - $wg("${jsonUrl}", json, .room)$`,
    tempo_rimasto: `$wg("${jsonUrl}", json, .time_left)$`,
    prossima_materia: `$wg("${jsonUrl}", json, .next_title)$`,
    prossima_aula: `$wg("${jsonUrl}", json, .next_room)$`,
    stato_generale: `$wg("${jsonUrl}", json, .badge)$`,
    scalo_aereo_multilinea: `$if(wg("${jsonUrl}", json, .flight_visible) = 1, wg("${jsonUrl}", json, .flight_multiline), "")$`,
    scalo_aereo_riga_singola: `$if(wg("${jsonUrl}", json, .flight_visible) = 1, wg("${jsonUrl}", json, .flight_single_line), "")$`,
    scalo_partenza_materia: `$wg("${jsonUrl}", json, .flight_origin_sub)$`,
    scalo_partenza_aula: `$wg("${jsonUrl}", json, .flight_origin_room)$`,
    scalo_orario_freccia: `$wg("${jsonUrl}", json, .flight_time)$`,
    scalo_arrivo_materia: `$wg("${jsonUrl}", json, .flight_dest_sub)$`,
    scalo_arrivo_aula: `$wg("${jsonUrl}", json, .flight_dest_room)$`,
    scalo_visibilita_layer: `$if(wg("${jsonUrl}", json, .flight_visible) = 1, ALWAYS, NEVER)$`
  };
}

/**
 * Calcola i dati per il widget "Scalo / Volo Aereo":
 * - Trasparente (<07:00 e >uscita + 1 ora e weekend)
 * - Dalle 07:00: Casa [Partenza] ── 08:00 ✈ ──> Prima Materia [Aula]
 * - Lezioni: Materia [Aula] ── Orario Cambio ✈ ──> Prossima Materia [Aula]
 * - Ultima ora (4ª, 6ª o 8ª ora): Materia [Aula] ── Orario Uscita ✈ ──> Casa [Uscita]
 * - Fino a 1h dopo uscita: Scuola [Terminata] ── Orario Uscita ✈ ──> Casa [Rientro]
 */
export function computeFlightWidgetState(timetable, simulatedDate = new Date()) {
  const itDays = ["Domenica", "Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato"];
  const dayIdx = simulatedDate.getDay();
  const currentMinutes = simulatedDate.getHours() * 60 + simulatedDate.getMinutes();

  const emptyFlight = {
    flight_visible: 0,
    flight_origin_sub: "",
    flight_origin_room: "",
    flight_arrow: "───>",
    flight_time: "",
    flight_dest_sub: "",
    flight_dest_room: "",
    flight_single_line: "",
    flight_multiline: "",
    flight_board: "",
    flight_board_2lines: "",
    flight_compact: "",
    flight_bbcode: "",
    flight_clean: "",
    flight_clean_plain: "",
    flight_flag: "",
    flight_left_col: "",
    flight_center_col: "",
    flight_right_col: "",
    flight_col_left: "",
    flight_col_center: "",
    flight_col_right: "",
    flight_col_left_plain: "",
    flight_col_center_plain: "",
    flight_col_right_plain: "",
    flight_left_col_plain: "",
    flight_center_col_plain: "",
    flight_right_col_plain: ""
  };

  // Weekend
  if (dayIdx === 0 || dayIdx === 6) {
    return emptyFlight;
  }

  const currentDayName = itDays[dayIdx];
  const dayData = (timetable?.giorni || []).find(d => canonicalizeDayName(d?.giorno) === currentDayName);

  if (!dayData || !dayData.lezioni || dayData.lezioni.length === 0) {
    return emptyFlight;
  }

  const lessons = dayData.lezioni;
  const firstStart = timeToMinutes(lessons[0].inizio);
  const lastEnd = timeToMinutes(lessons[lessons.length - 1].fine);

  // Prima delle 07:00 (420 min) -> invisibile / trasparente
  if (currentMinutes < 420) {
    return emptyFlight;
  }

  // Oltre 1 ora dall'uscita (lastEnd + 60 min) -> invisibile / trasparente
  if (currentMinutes >= lastEnd + 60) {
    return emptyFlight;
  }

  let originSub = "";
  let originRoom = "";
  let flightTime = "";
  let destSub = "";
  let destRoom = "";

  // Fascia 1: Dalle 07:00 alla prima ora
  if (currentMinutes < firstStart) {
    originSub = "Casa";
    originRoom = "Partenza";
    flightTime = lessons[0].inizio;
    destSub = lessons[0].materia;
    destRoom = lessons[0].aula;
  }
  // Fascia 2: Dopo l'uscita scolastica entro 1 ora
  else if (currentMinutes >= lastEnd) {
    originSub = "Scuola";
    originRoom = lessons[lessons.length - 1].aula || "Terminata";
    flightTime = lessons[lessons.length - 1].fine;
    destSub = "Casa";
    destRoom = "Rientro";
  }
  // Fascia 3: Durante la giornata scolastica
  else {
    let found = false;
    for (let i = 0; i < lessons.length; i++) {
      const s = timeToMinutes(lessons[i].inizio);
      const e = timeToMinutes(lessons[i].fine);

      // Durante la lezione i
      if (currentMinutes >= s && currentMinutes < e) {
        originSub = lessons[i].materia;
        originRoom = lessons[i].aula;

        // Se è l'ultima ora di oggi (dinamica: 4ª, 6ª o 8ª ora)
        if (i === lessons.length - 1) {
          flightTime = lessons[i].fine; // Orario di uscita! (es. 11:42, 13:36, 15:34)
          destSub = "Casa";
          destRoom = "Uscita";
        } else {
          flightTime = lessons[i].fine; // Orario del cambio ora
          destSub = lessons[i + 1].materia;
          destRoom = lessons[i + 1].aula;
        }
        found = true;
        break;
      }

      // Durante intervallo o cambio ora
      if (i + 1 < lessons.length) {
        const nextS = timeToMinutes(lessons[i + 1].inizio);
        if (currentMinutes >= e && currentMinutes < nextS) {
          originSub = lessons[i].materia;
          originRoom = lessons[i].aula;
          flightTime = lessons[i + 1].inizio; // Orario inizio ora successiva
          destSub = lessons[i + 1].materia;
          destRoom = lessons[i + 1].aula;
          found = true;
          break;
        }
      }
    }

    if (!found) {
      originSub = lessons[0].materia;
      originRoom = lessons[0].aula;
      flightTime = lessons[0].inizio;
      destSub = "Scuola";
      destRoom = "";
    }
  }

  const s1 = shortenSubject(originSub);
  const s2 = shortenSubject(destSub);
  const r1 = cleanRoom(originRoom);
  const r2 = cleanRoom(destRoom);
  const singleLine = `${s1} [${r1}]  ── ${flightTime} ✈ ──>  ${s2} [${r2}]`;
  const r1Flag = r1 ? `🚩 ${r1}` : "";
  const r2Flag = r2 ? `🚩 ${r2}` : "";

  const leftColPlain = `${s1}\n${r1Flag}`.trim();
  const centerColPlain = `───>\n${flightTime}`;
  const rightColPlain = `${s2}\n${r2Flag}`.trim();

  const colLeftBbcode = r1 ? `[b]${s1}[/b]\n[c=#38bdf8]🚩 ${r1}[/c]` : `[b]${s1}[/b]`;
  const colCenterBbcode = `[c=#38bdf8]───>[/c]\n[b][c=#f59e0b]${flightTime}[/c][/b]`;
  const colRightBbcode = r2 ? `[b]${s2}[/b]\n[c=#4ade80]🚩 ${r2}[/c]` : `[b]${s2}[/b]`;

  const board2lines = `${s1}   ───>   ${s2}\n🚩 ${r1}   ${flightTime}   🚩 ${r2}`;
  const flightCompact = `[b]${s1}[/b]   [c=#38bdf8]───>[/c]   [b]${s2}[/b]\n[c=#38bdf8]🚩 ${r1}[/c]   [b][c=#f59e0b]${flightTime}[/c][/b]   [c=#4ade80]🚩 ${r2}[/c]`;

  return {
    flight_visible: 1,
    flight_origin_sub: s1,
    flight_origin_room: r1,
    flight_arrow: "───>",
    flight_time: flightTime,
    flight_dest_sub: s2,
    flight_dest_room: r2,
    flight_single_line: singleLine,
    flight_multiline: board2lines,
    flight_board: board2lines,
    flight_board_2lines: board2lines,
    flight_compact: flightCompact,
    flight_bbcode: flightCompact,
    flight_clean: flightCompact,
    flight_clean_plain: board2lines,
    flight_flag: flightCompact,
    flight_left_col: colLeftBbcode,
    flight_center_col: colCenterBbcode,
    flight_right_col: colRightBbcode,
    flight_col_left: colLeftBbcode,
    flight_col_center: colCenterBbcode,
    flight_col_right: colRightBbcode,
    flight_col_left_plain: leftColPlain,
    flight_col_center_plain: centerColPlain,
    flight_col_right_plain: rightColPlain,
    flight_left_col_plain: leftColPlain,
    flight_center_col_plain: centerColPlain,
    flight_right_col_plain: rightColPlain
  };
}

export function computeClientWidgetState(timetable, simulatedDate = new Date()) {
  const flight = computeFlightWidgetState(timetable, simulatedDate);
  const itDays = ["Domenica", "Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato"];
  const dayIdx = simulatedDate.getDay();
  const currentMinutes = simulatedDate.getHours() * 60 + simulatedDate.getMinutes();
  const timeStr = `${String(simulatedDate.getHours()).padStart(2, '0')}:${String(simulatedDate.getMinutes()).padStart(2, '0')}`;

  const currentDayName = itDays[dayIdx];
  const dayData = (timetable?.giorni || []).find(d => canonicalizeDayName(d?.giorno) === currentDayName);

  function getFirstOf(dayName) {
    const d = (timetable?.giorni || []).find(x => canonicalizeDayName(x?.giorno) === canonicalizeDayName(dayName));
    return d && d.lezioni && d.lezioni.length > 0 ? d.lezioni[0] : null;
  }

  function finalizeState(s) {
    const sc = getSubjectColor(s.title);
    const nsc = getSubjectColor(s.next_title);
    return {
      ...s,
      subject_color: sc.bg,
      subject_text_color: sc.text,
      next_subject_color: nsc.bg,
      next_subject_text_color: nsc.text
    };
  }

  // Weekend
  if (dayIdx === 0 || dayIdx === 6) {
    const monFirst = getFirstOf("Lunedì");
    return finalizeState({
      ...flight,
      status: "WEEKEND",
      badge: "WEEKEND",
      title: "Buon Fine Settimana",
      subtitle: monFirst ? `Lunedì ore ${monFirst.inizio}: ${monFirst.materia} (${cleanRoom(monFirst.aula)})` : "Riposo",
      room: "",
      time_left: "",
      next_title: monFirst ? monFirst.materia : "",
      next_room: monFirst ? cleanRoom(monFirst.aula) : "",
      next_time: monFirst ? monFirst.inizio : "",
      updated_at: timeStr,
      class_name: timetable.classe || "4 BINF"
    });
  }

  if (!dayData || !dayData.lezioni || dayData.lezioni.length === 0) {
    return finalizeState({
      ...flight,
      status: "NO_LESSONS",
      badge: "LIBERO",
      title: "Nessuna lezione oggi",
      subtitle: "Nessun impegno a calendario",
      room: "",
      time_left: "",
      next_title: "",
      next_room: "",
      next_time: "",
      updated_at: timeStr,
      class_name: timetable.classe || "4 BINF"
    });
  }

  const lessons = dayData.lezioni;
  const firstStart = timeToMinutes(lessons[0].inizio);
  const lastEnd = timeToMinutes(lessons[lessons.length - 1].fine);

  const nextDayIdx = (dayIdx + 1) % 7;
  const nextDayName = itDays[nextDayIdx < 6 && nextDayIdx > 0 ? nextDayIdx : 1];
  const nextDayFirst = getFirstOf(nextDayName);
  const tomorrowPreview = nextDayFirst ? `${nextDayIdx === 1 ? 'Lunedì' : 'Domani'} ore ${nextDayFirst.inizio}: ${nextDayFirst.materia} (${cleanRoom(nextDayFirst.aula)})` : "Fine lezioni";

  if (currentMinutes < firstStart) {
    const rem = firstStart - currentMinutes;
    return finalizeState({
      ...flight,
      status: "BEFORE_SCHOOL",
      badge: "PRIMA ORA",
      title: lessons[0].materia,
      subtitle: `Inizio ore ${lessons[0].inizio} (tra ${rem} min)`,
      room: cleanRoom(lessons[0].aula),
      time_left: `${rem}m all'inizio`,
      next_title: lessons[0].materia,
      next_room: cleanRoom(lessons[0].aula),
      next_time: lessons[0].inizio,
      updated_at: timeStr,
      class_name: timetable.classe || "4 BINF"
    });
  }

  if (currentMinutes >= lastEnd) {
    return finalizeState({
      ...flight,
      status: "FINISHED",
      badge: "FINITO",
      title: "Giornata terminata!",
      subtitle: tomorrowPreview,
      room: "",
      time_left: "",
      next_title: nextDayFirst ? nextDayFirst.materia : "",
      next_room: nextDayFirst ? cleanRoom(nextDayFirst.aula) : "",
      next_time: nextDayFirst ? nextDayFirst.inizio : "",
      updated_at: timeStr,
      class_name: timetable.classe || "4 BINF"
    });
  }

  for (let i = 0; i < lessons.length; i++) {
    const s = timeToMinutes(lessons[i].inizio);
    const e = timeToMinutes(lessons[i].fine);

    if (currentMinutes >= s && currentMinutes < e) {
      const left = e - currentMinutes;
      const nextL = lessons[i + 1];
      return finalizeState({
        ...flight,
        status: "IN_CLASS",
        badge: "IN CORSO",
        title: lessons[i].materia,
        subtitle: nextL ? `Poi: ${nextL.materia} (${cleanRoom(nextL.aula)})` : "Ultima ora!",
        room: cleanRoom(lessons[i].aula),
        time_left: `Fine tra ${left} min`,
        next_title: nextL ? nextL.materia : "Uscita",
        next_room: nextL ? cleanRoom(nextL.aula) : "",
        next_time: nextL ? nextL.inizio : lessons[i].fine,
        updated_at: timeStr,
        class_name: timetable.classe || "4 BINF"
      });
    }

    if (i + 1 < lessons.length) {
      const nextS = timeToMinutes(lessons[i + 1].inizio);
      if (currentMinutes >= e && currentMinutes < nextS) {
        const toNext = nextS - currentMinutes;
        const gap = nextS - e;
        const isRecess = gap >= 8;
        return finalizeState({
          ...flight,
          status: "BREAK",
          badge: isRecess ? "RICREAZIONE" : "CAMBIO ORA",
          title: isRecess ? "Ricreazione in corso" : `Prossima: ${lessons[i + 1].materia}`,
          subtitle: isRecess
            ? `Prossima: ${lessons[i + 1].materia} in ${cleanRoom(lessons[i + 1].aula)} (${toNext} min)`
            : `Inizio ore ${lessons[i + 1].inizio} (tra ${toNext} min)`,
          room: `Spostati in: ${cleanRoom(lessons[i + 1].aula)}`,
          time_left: `${toNext}m al suono`,
          next_title: lessons[i + 1].materia,
          next_room: cleanRoom(lessons[i + 1].aula),
          next_time: lessons[i + 1].inizio,
          updated_at: timeStr,
          class_name: timetable.classe || "4 BINF"
        });
      }
    }
  }

  return finalizeState({
    ...flight,
    status: "UNKNOWN",
    badge: "SCUOLA",
    title: "Orario scolastico",
    subtitle: "",
    room: "",
    time_left: "",
    next_title: "",
    next_room: "",
    next_time: "",
    updated_at: timeStr,
    class_name: timetable.classe || "4 BINF"
  });
}

/**
 * Genera il codice JavaScript pronto all'uso per l'app iOS Scriptable,
 * con l'URL base configurato dinamicamente.
 */
export function generateScriptableCode(baseUrl) {
  const cleanBaseUrl = (baseUrl || window.location.origin).replace(/\/$/, '');
  return `// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: blue; icon-glyph: graduation-cap;

/**
 * OrarioScuola - Scriptable Widget per iPhone / iPad
 * Supporta widget Piccolo, Medio e Lock Screen (Schermata di blocco iOS 16+)
 */

const BASE_URL = "${cleanBaseUrl}"; 
const TIMETABLE_URL = \`\${BASE_URL}/data/timetable.json\`;
const API_WIDGET_URL = \`\${BASE_URL}/api/widget\`;
const WIDGET_DATA_URL = \`\${BASE_URL}/data/widget_data.json\`;

const CACHE_FILE = "timetable_cache.json";
const IT_DAYS = ["Domenica", "Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato"];

function normalizeDayKey(name) {
  if (!name) return "";
  return String(name).normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").trim().toLowerCase();
}

function findDayByName(giorni, targetName) {
  if (!Array.isArray(giorni)) return null;
  const targetKey = normalizeDayKey(targetName);
  return giorni.find(d => normalizeDayKey(d && d.giorno) === targetKey) || null;
}

function timeToMinutes(str) {
  if (!str) return 0;
  const [h, m] = str.split(":").map(Number);
  return h * 60 + m;
}

async function loadTimetable() {
  const fm = FileManager.local();
  const cachePath = fm.joinPath(fm.documentsDirectory(), CACHE_FILE);

  try {
    const req = new Request(TIMETABLE_URL);
    req.timeoutInterval = 5;
    const data = await req.loadJSON();
    fm.writeString(cachePath, JSON.stringify(data));
    return data;
  } catch (err) {
    if (fm.fileExists(cachePath)) {
      return JSON.parse(fm.readString(cachePath));
    }
  }

  try {
    const req = new Request(API_WIDGET_URL);
    req.timeoutInterval = 5;
    return await req.loadJSON();
  } catch (_apiErr) {}

  try {
    const req = new Request(WIDGET_DATA_URL);
    req.timeoutInterval = 5;
    return await req.loadJSON();
  } catch (e) {
    return null;
  }
}

function cleanRoom(room) {
  if (!room) return '';
  const cleaned = room.trim();
  const special = ['casa', 'partenza', 'scuola', 'uscita', 'rientro', 'terminata'];
  for (const s of special) {
    if (cleaned.toLowerCase() === s) {
      return cleaned.charAt(0).toUpperCase() + cleaned.slice(1).toLowerCase();
    }
  }
  if (cleaned.toLowerCase().includes('palestra')) {
    return 'Palestra';
  }
  const olmoMatch = cleaned.match(/\\bolmo\\b\\s*(\\d+)/i);
  if (olmoMatch) {
    return \`Olmo \${olmoMatch[1]}\`;
  }
  const voltaMatch = cleaned.match(/([A-Za-z])\\s*(\\d{2,3})/);
  if (voltaMatch) {
    return \`\${voltaMatch[1].toUpperCase()} \${voltaMatch[2]}\`;
  }
  return cleaned
    .replace(/\\(?[0-9]°?\\s*p\\.?\\s*(est|ovest)\\)?/gi, '')
    .replace(/\\(?p\\.?\\s*t\\.?\\s*(est|ovest)\\)?/gi, '')
    .replace(/\\blab\\b\\.?\\s*[^,;)]*/gi, '')
    .replace(/[()\\-*]/g, '')
    .trim() || cleaned;
}

function computeState(timetable, date = new Date()) {
  if (timetable && !timetable.giorni && (timetable.status || timetable.badge)) {
    const colorMap = {
      IN_CLASS: "#30D158",
      BREAK: "#FF9F0A",
      BEFORE_SCHOOL: "#007AFF",
      FINISHED: "#FF9500",
      WEEKEND: "#5856D6",
      NO_LESSONS: "#34C759"
    };
    return {
      badge: timetable.badge || "LIVE",
      title: timetable.title || "Orario",
      subtitle: timetable.subtitle || "",
      room: timetable.room || "",
      timeLeft: timetable.time_left || "",
      accentColor: timetable.subject_color || colorMap[timetable.status] || "#0A84FF"
    };
  }

  if (!timetable || !timetable.giorni) {
    return {
      badge: "OFFLINE",
      title: "Orario non disponibile",
      subtitle: "Apri l'app per aggiornare",
      room: "",
      timeLeft: "",
      accentColor: "#8E8E93"
    };
  }

  const dayIdx = date.getDay();
  const currentMinutes = date.getHours() * 60 + date.getMinutes();
  const currentDayName = IT_DAYS[dayIdx];
  const dayData = findDayByName(timetable.giorni, currentDayName);

  function getFirstOf(dayName) {
    const d = findDayByName(timetable.giorni, dayName);
    return d && d.lezioni && d.lezioni.length > 0 ? d.lezioni[0] : null;
  }

  if (dayIdx === 0 || dayIdx === 6) {
    const monFirst = getFirstOf("Lunedì");
    return {
      badge: "WEEKEND",
      title: "Buon Fine Settimana!",
      subtitle: monFirst ? \`Lunedì ore \${monFirst.inizio}: \${monFirst.materia} (\${cleanRoom(monFirst.aula)})\` : "Riposo",
      room: "",
      timeLeft: "",
      accentColor: "#5856D6"
    };
  }

  if (!dayData || !dayData.lezioni || dayData.lezioni.length === 0) {
    return {
      badge: "LIBERO",
      title: "Nessuna lezione oggi",
      subtitle: "Giornata libera da calendario",
      room: "",
      timeLeft: "",
      accentColor: "#34C759"
    };
  }

  const lessons = dayData.lezioni;
  const firstStart = timeToMinutes(lessons[0].inizio);
  const lastEnd = timeToMinutes(lessons[lessons.length - 1].fine);

  const nextDayIdx = (dayIdx + 1) % 7;
  const nextDayName = IT_DAYS[nextDayIdx < 6 && nextDayIdx > 0 ? nextDayIdx : 1];
  const nextDayFirst = getFirstOf(nextDayName);
  const tomorrowPreview = nextDayFirst ? \`\${nextDayIdx === 1 ? 'Lunedì' : 'Domani'} \${nextDayFirst.inizio}: \${nextDayFirst.materia} (\${cleanRoom(nextDayFirst.aula)})\` : "Fine lezioni";

  if (currentMinutes < firstStart) {
    const rem = firstStart - currentMinutes;
    return {
      badge: "PRIMA ORA",
      title: lessons[0].materia,
      subtitle: \`Inizio ore \${lessons[0].inizio} (tra \${rem} min)\`,
      room: cleanRoom(lessons[0].aula),
      timeLeft: \`tra \${rem}m\`,
      accentColor: "#007AFF"
    };
  }

  if (currentMinutes >= lastEnd) {
    return {
      badge: "FINITO",
      title: "Giornata terminata!",
      subtitle: tomorrowPreview,
      room: "",
      timeLeft: "A casa",
      accentColor: "#FF9500"
    };
  }

  for (let i = 0; i < lessons.length; i++) {
    const s = timeToMinutes(lessons[i].inizio);
    const e = timeToMinutes(lessons[i].fine);

    if (currentMinutes >= s && currentMinutes < e) {
      const left = e - currentMinutes;
      const nextL = lessons[i + 1];
      return {
        badge: "IN CORSO",
        title: lessons[i].materia,
        subtitle: nextL ? \`Poi: \${nextL.materia} (\${cleanRoom(nextL.aula)})\` : "Ultima ora!",
        room: cleanRoom(lessons[i].aula),
        timeLeft: \`\${left} min rimasti\`,
        accentColor: "#30D158"
      };
    }

    if (i + 1 < lessons.length) {
      const nextS = timeToMinutes(lessons[i + 1].inizio);
      if (currentMinutes >= e && currentMinutes < nextS) {
        const toNext = nextS - currentMinutes;
        const isRecess = (nextS - e) >= 8;
        return {
          badge: isRecess ? "RICREAZIONE" : "CAMBIO ORA",
          title: isRecess ? "Ricreazione" : lessons[i + 1].materia,
          subtitle: \`Prossima: \${lessons[i + 1].materia} in \${cleanRoom(lessons[i + 1].aula)}\`,
          room: cleanRoom(lessons[i + 1].aula),
          timeLeft: \`tra \${toNext}m\`,
          accentColor: "#FF9F0A"
        };
      }
    }
  }

  return {
    badge: "SCUOLA",
    title: "Orario scolastico",
    subtitle: "",
    room: "",
    timeLeft: "",
    accentColor: "#0A84FF"
  };
}

async function createWidget() {
  const timetable = await loadTimetable();
  const state = computeState(timetable);

  const listWidget = new ListWidget();
  listWidget.url = BASE_URL;
  listWidget.setPadding(14, 14, 14, 14);

  const gradient = new LinearGradient();
  gradient.locations = [0, 1];
  gradient.colors = [new Color("#1C1C1E"), new Color("#121214")];
  listWidget.backgroundGradient = gradient;

  const headerStack = listWidget.addStack();
  headerStack.layoutHorizontally();
  headerStack.centerAlignContent();

  const badgeText = headerStack.addText(state.badge.toUpperCase());
  badgeText.font = Font.boldSystemFont(10);
  badgeText.textColor = new Color(state.accentColor);

  headerStack.addSpacer();

  const now = new Date();
  const timeStr = \`\${String(now.getHours()).padStart(2, '0')}:\${String(now.getMinutes()).padStart(2, '0')}\`;
  const timeText = headerStack.addText(timeStr);
  timeText.font = Font.systemFont(11);
  timeText.textColor = new Color("#8E8E93");

  listWidget.addSpacer(8);

  const titleText = listWidget.addText(state.title);
  titleText.font = Font.boldSystemFont(16);
  titleText.textColor = Color.white();
  titleText.lineLimit = 1;

  listWidget.addSpacer(4);

  if (state.room || state.timeLeft) {
    const infoStack = listWidget.addStack();
    infoStack.layoutHorizontally();
    infoStack.centerAlignContent();

    if (state.room) {
      const roomText = infoStack.addText(\`📍 \${state.room}\`);
      roomText.font = Font.semiboldSystemFont(13);
      roomText.textColor = new Color("#64D2FF");
    }

    if (state.room && state.timeLeft) {
      infoStack.addSpacer(8);
    }

    if (state.timeLeft) {
      const leftText = infoStack.addText(\`⏱️ \${state.timeLeft}\`);
      leftText.font = Font.systemFont(13);
      leftText.textColor = new Color("#FFD60A");
    }
  }

  listWidget.addSpacer(6);

  if (state.subtitle) {
    const subText = listWidget.addText(state.subtitle);
    subText.font = Font.systemFont(12);
    subText.textColor = new Color("#EBEBF5", 0.7);
    subText.lineLimit = 1;
  }

  return listWidget;
}

const widget = await createWidget();

if (config.runsInWidget) {
  Scriptable.setWidget(widget);
} else {
  await widget.presentMedium();
}
Scriptable.complete();
`;
}

