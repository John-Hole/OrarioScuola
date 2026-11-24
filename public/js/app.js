/**
 * app.js - Controller Principale dell'Applicazione PWA OrarioScuola
 * Interfaccia dark AMOLED fedele al mockup: tutti gli orari visibili, linee guida sottili,
 * cursore live su Giorno e Settimana, card pulite solo Materia e Aula.
 */

import {
  timeToMinutes,
  minutesToTime,
  getSubjectThemeClass,
  getSmartDefaultDay,
  getDayOfWeekIndex,
  areDaysEqual,
  getFormattedDateForDay,
  extractTimetableStructure,
  updateTimelineCursor,
  updateWeeklyLiveCursor,
  autoScrollToActiveLesson
} from './timeline.js';

import {
  computeClientWidgetState,
  generateScriptableCode
} from './widget_helper.js';

import { getSubjectColor, canonicalizeDayName } from './subject_normalizer.js';

import {
  getActiveTimetableId,
  setActiveTimetableId,
  getAllSavedTimetables,
  getTimetableById,
  saveOrUpdateTimetable,
  deleteTimetable,
  loadPresetVolta4Binf,
  getFavoriteTimetable,
  fetchVoltaClassesList,
  loadVoltaClassTimetable,
  normalizeTimetableMultiHourSlots,
  parseTimetableDecorrenzaTime,
  isServerTimetableNewer,
  computeTimetableContentSignature,
  VOLTA_PRESET_ID
} from './timetable_store.js';

/**
 * Gestione Cookie e Rilevamento PC / Dispositivo Desktop
 */
function getCookie(name) {
  try {
    const match = document.cookie.match(new RegExp('(^|;\\s*)' + name + '=([^;]*)'));
    return match ? decodeURIComponent(match[2]) : null;
  } catch (_) {
    return null;
  }
}

function setCookie(name, value, days = 365) {
  try {
    const d = new Date();
    d.setTime(d.getTime() + (days * 24 * 60 * 60 * 1000));
    document.cookie = `${name}=${encodeURIComponent(value)};expires=${d.toUTCString()};path=/;SameSite=Lax`;
  } catch (_) {}
}

function isIPadDevice() {
  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  const maxTouch = navigator.maxTouchPoints || 0;
  return /iPad/i.test(ua) || (platform === 'MacIntel' && maxTouch > 1) || (/Macintosh/i.test(ua) && maxTouch > 1);
}

function isTabletOrMobileDevice() {
  if (isIPadDevice()) return true;
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPod|BlackBerry|IEMobile|Opera Mini|Tablet|Silk/i.test(ua)) return true;
  const maxTouch = navigator.maxTouchPoints || 0;
  return ('ontouchstart' in window) && maxTouch > 1;
}

function isDesktopDevice() {
  if (isIPadDevice() || isTabletOrMobileDevice()) {
    return false; // iPad (sia orizzontale che verticale) e smartphone: SEMPRE GIORNO
  }
  const ua = navigator.userAgent || '';
  const maxTouch = navigator.maxTouchPoints || 0;
  const isRealDesktopOS = /Windows NT/i.test(ua) || (/Macintosh/i.test(ua) && maxTouch === 0) || (/Linux/i.test(ua) && !/Android/i.test(ua));
  return isRealDesktopOS && window.innerWidth >= 900;
}

function getInitialView() {
  // Su iPad (qualsiasi orientamento, sia verticale che orizzontale) e su mobile: SEMPRE GIORNO
  if (isIPadDevice() || isTabletOrMobileDevice()) {
    try {
      localStorage.removeItem('orario_initial_view');
      localStorage.removeItem('orario_preferred_view');
      setCookie('orario_initial_view', 'daily', 365);
      setCookie('orario_device', 'ipad', 365);
    } catch (_) {}
    return 'daily';
  }

  // Su PC Desktop: SEMPRE SETTIMANA
  if (isDesktopDevice()) {
    setCookie('orario_initial_view', 'weekly', 365);
    setCookie('orario_device', 'pc', 365);
    return 'weekly';
  }

  return 'daily';
}

const initialView = getInitialView();

// Stato globale dell'applicazione
const state = {
  timetable: null,
  currentClass: localStorage.getItem('school_class') || '4 BINF',
  currentView: initialView, // 'daily' | 'weekly'
  lastScheduleView: initialView,
  selectedDay: 'Lunedì',
  lastCalendarDay: null,
  simulatedTime: null, // null = ora reale, altrimenti Date
  hasAutoScrolled: false,
  voltaClasses: [],
  voltaSearchQuery: '',
  voltaFilterYear: 'all',
  selectedSubjectFilter: null,
  notificationsEnabled: localStorage.getItem('orario_notifications_enabled') === '1',
  lastNotifiedSlotKey: null
};

const DAY_ORDER = ['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì'];

// Elementi DOM
const elements = {
  appHeader: document.querySelector('.app-header'),
  btnOpenDrawer: document.getElementById('btn-open-drawer'),
  btnViewDaily: document.getElementById('btn-view-daily'),
  btnViewWeekly: document.getElementById('btn-view-weekly'),
  viewDaily: document.getElementById('view-daily'),
  viewWeekly: document.getElementById('view-weekly'),

  // Filtro Materia nel Drawer Laterale
  navItemFilterSubject: document.getElementById('nav-item-filter-subject'),
  drawerFilterAccordion: document.getElementById('drawer-filter-accordion'),
  drawerFilterChevron: document.getElementById('drawer-filter-chevron'),
  drawerFilterSubTag: document.getElementById('drawer-filter-sub-tag'),
  filterSubjectsList: document.getElementById('filter-subjects-list'),
  btnClearSubjectFilter: document.getElementById('btn-clear-subject-filter'),
  activeFilterIndicator: document.getElementById('active-filter-indicator'),
  activeFilterDot: document.getElementById('active-filter-dot'),
  activeFilterText: document.getElementById('active-filter-text'),
  btnDismissActiveFilter: document.getElementById('btn-dismiss-active-filter'),

  // Switcher Flottante Scroll
  floatingViewSwitch: document.getElementById('floating-view-switch'),
  btnFloatDaily: document.getElementById('btn-float-daily'),
  btnFloatWeekly: document.getElementById('btn-float-weekly'),

  // Vista Giorno
  dailyDateTitle: document.getElementById('daily-date-title'),
  btnPrevDay: document.getElementById('btn-prev-day'),
  btnNextDay: document.getElementById('btn-next-day'),
  daysNav: document.querySelector('.days-nav'),
  timelineViewport: document.getElementById('timeline-viewport'),
  timelineContainer: document.getElementById('timeline-container'),
  timelineTimeColumn: document.getElementById('timeline-time-column'),
  lessonsList: document.getElementById('lessons-list'),

  // Vista Settimana
  weeklyScrollWrapper: document.getElementById('weekly-scroll-wrapper'),
  weeklyGridContainer: document.getElementById('weekly-grid-container'),

  // Drawer
  sidebarDrawer: document.getElementById('sidebar-drawer'),
  drawerOverlay: document.getElementById('drawer-overlay'),
  btnCloseDrawer: document.getElementById('btn-close-drawer'),
  drawerClassName: document.getElementById('drawer-class-name'),
  classSelect: document.getElementById('class-select'),
  btnToggleClassMenu: document.getElementById('btn-toggle-class-menu'),
  navItemSchedule: document.getElementById('nav-item-schedule'),
  navItemChangeClass: document.getElementById('nav-item-change-class'),
  navItemOriginalSchedule: document.getElementById('nav-item-original-schedule'),
  navItemSync: document.getElementById('nav-item-sync'),
  navItemWidget: document.getElementById('nav-item-widget'),
  navItemNotifications: document.getElementById('nav-item-notifications'),
  drawerNotificationsTag: document.getElementById('drawer-notifications-tag'),
  navItemSettings: document.getElementById('nav-item-settings'),
  drawerStatusText: document.getElementById('drawer-status-text'),
  drawerStatusDate: document.getElementById('drawer-status-date'),
  btnSyncNow: document.getElementById('btn-sync-now'),
  syncIcon: document.getElementById('sync-icon'),
  syncBtnLabel: document.getElementById('sync-btn-label'),

  // Banner / Pop-up Notifica Sincronizzazione al Centro
  syncBannerOverlay: document.getElementById('sync-banner-overlay'),
  syncBanner: document.getElementById('sync-banner'),
  syncBannerIconBox: document.getElementById('sync-banner-icon-box'),
  syncBannerSpinner: document.getElementById('sync-banner-spinner'),
  syncBannerCheck: document.getElementById('sync-banner-check'),
  syncBannerError: document.getElementById('sync-banner-error'),
  syncBannerTitle: document.getElementById('sync-banner-title'),
  syncBannerSubtitle: document.getElementById('sync-banner-subtitle'),

  // Modali
  modalWidget: document.getElementById('modal-widget'),
  btnCloseModalWidget: document.getElementById('btn-close-modal-widget'),
  widgetModalTitle: document.getElementById('widget-modal-title'),
  widgetPlatformTabs: document.getElementById('widget-platform-tabs'),
  platformTabButtons: document.querySelectorAll('.platform-tab-btn'),
  stepperAndroid: document.getElementById('tutorial-stepper-android'),
  stepperIos: document.getElementById('tutorial-stepper-ios'),
  containerAndroid: document.getElementById('tutorial-android-container'),
  containerIos: document.getElementById('tutorial-ios-container'),
  tutorialDotsContainer: document.getElementById('tutorial-dots'),
  btnTutorialPrev: document.getElementById('btn-tutorial-prev'),
  btnTutorialNext: document.getElementById('btn-tutorial-next'),
  widgetUrlDisplay: document.getElementById('widget-url-display'),
  btnCopyWidgetUrl: document.getElementById('btn-copy-widget-url'),
  widgetFormulaFull: document.getElementById('widget-formula-full'),
  btnCopyFormulaFull: document.getElementById('btn-copy-formula-full'),
  widgetFormulaFlight: document.getElementById('widget-formula-flight'),
  btnCopyFormulaFlight: document.getElementById('btn-copy-formula-flight'),
  mfCodeSub: document.getElementById('mf-code-sub'),
  mfCodeTime: document.getElementById('mf-code-time'),
  mfCodeNext: document.getElementById('mf-code-next'),
  mfCodeFlightSingle: document.getElementById('mf-code-flight-single'),
  mfCodeFlightLayer: document.getElementById('mf-code-flight-layer'),
  btnMiniCopies: document.querySelectorAll('.btn-mini-copy'),
  btnCopyScriptableCode: document.getElementById('btn-copy-scriptable-code'),
  iosCodeSnippetPreview: document.getElementById('ios-code-snippet-preview'),

  modalSettings: document.getElementById('modal-settings'),
  btnCloseModalSettings: document.getElementById('btn-close-modal-settings'),
  simButtons: document.querySelectorAll('.sim-btn'),

  // Pagina Dedicata Cambia Orario (4 Modalità)
  appHeader: document.querySelector('.app-header'),
  viewChangeSchedule: document.getElementById('view-change-schedule'),
  btnBackToSchedule: document.getElementById('btn-back-to-schedule'),

  // Pagina Dedicata Orario Originale Scuola (EDT)
  viewOriginalSchedule: document.getElementById('view-original-schedule'),
  btnBackFromOriginal: document.getElementById('btn-back-from-original'),
  iframeOriginalSchedule: document.getElementById('iframe-original-schedule'),
  btnReloadOriginalIframe: document.getElementById('btn-reload-original-iframe'),
  btnExternalSchoolLink: document.getElementById('btn-external-school-link'),

  changeModePills: document.querySelectorAll('.change-mode-pill'),
  modalManageTimetables: document.getElementById('modal-manage-timetables'),
  btnCloseModalTimetable: document.getElementById('btn-close-modal-timetable'),
  btnOpenAddTimetable: document.getElementById('btn-open-add-timetable'),
  savedTimetablesList: document.getElementById('saved-timetables-list'),
  ttTabButtons: document.querySelectorAll('.tt-tab-btn'),
  ttTabContents: document.querySelectorAll('.tt-tab-content'),

  // Tab 1: Volta & Salvati
  inputSearchVoltaClasses: document.getElementById('input-search-volta-classes'),
  btnClearVoltaSearch: document.getElementById('btn-clear-volta-search'),
  catalogYearFilters: document.querySelectorAll('.year-filter-btn'),
  voltaAllClassesGrid: document.getElementById('volta-all-classes-grid'),
  voltaClassesCount: document.getElementById('volta-classes-count'),
  voltaPillCount: document.getElementById('volta-pill-count'),
  modalSavedTimetablesList: document.getElementById('modal-saved-timetables-list'),

  // Tab 2: PDF
  pdfDropzone: document.getElementById('pdf-dropzone'),
  inputTimetablePdf: document.getElementById('input-timetable-pdf'),
  pdfDropzoneText: document.getElementById('pdf-dropzone-text'),
  btnScanPdfClasses: document.getElementById('btn-scan-pdf-classes'),
  pdfClassesDiscoveryContainer: document.getElementById('pdf-classes-discovery-container'),
  pdfClassesCount: document.getElementById('pdf-classes-count'),
  btnSelectAllPdfClasses: document.getElementById('btn-select-all-pdf-classes'),
  btnDeselectAllPdfClasses: document.getElementById('btn-deselect-all-pdf-classes'),
  inputFilterPdfClasses: document.getElementById('input-filter-pdf-classes'),
  pdfClassesGrid: document.getElementById('pdf-classes-grid'),
  pdfBatchProgressBox: document.getElementById('pdf-batch-progress-box'),
  pdfBatchProgressText: document.getElementById('pdf-batch-progress-text'),
  pdfBatchProgressBar: document.getElementById('pdf-batch-progress-bar'),
  btnExtractSelectedPdfClasses: document.getElementById('btn-extract-selected-pdf-classes'),

  // Tab 3: Immagine
  imageDropzone: document.getElementById('image-dropzone'),
  inputTimetableImage: document.getElementById('input-timetable-image'),
  imageDropzoneText: document.getElementById('image-dropzone-text'),
  inputImageClassname: document.getElementById('input-image-classname'),
  btnExtractFromImage: document.getElementById('btn-extract-from-image'),

  // Tab 4: URL
  inputTimetableUrl: document.getElementById('input-timetable-url'),
  inputUrlClassname: document.getElementById('input-url-classname'),
  btnExtractFromUrl: document.getElementById('btn-extract-from-url'),

  // Feedback Estrazione
  extractionLoading: document.getElementById('extraction-loading'),
  extractionError: document.getElementById('extraction-error'),
  extractionErrorMsg: document.getElementById('extraction-error-msg')
};

const TUTORIAL_PLATFORMS = {
  android: {
    name: 'Android (Samsung)',
    title: 'Tutorial Widget Android (Samsung S24)',
    totalSteps: 4,
    stepperId: 'tutorial-stepper-android',
    containerId: 'tutorial-android-container'
  },
  ios: {
    name: 'iOS Apple (iPhone)',
    title: 'Tutorial Widget Apple iOS (iPhone)',
    totalSteps: 5,
    stepperId: 'tutorial-stepper-ios',
    containerId: 'tutorial-ios-container'
  }
};

let currentWidgetPlatform = 'android';
let currentTutorialStep = 0;

/**
 * Rileva la piattaforma iniziale dell'utente (iOS vs Android)
 */
function detectDefaultPlatform() {
  const saved = localStorage.getItem('orario_widget_platform');
  if (saved === 'android' || saved === 'ios') return saved;
  const isApple = /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
                  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return isApple ? 'ios' : 'android';
}

/**
 * Cambia settore/piattaforma del tutorial: Android (4 step) vs iOS Apple (5 step)
 */
function switchWidgetPlatform(platform) {
  if (!TUTORIAL_PLATFORMS[platform]) platform = 'android';
  currentWidgetPlatform = platform;
  localStorage.setItem('orario_widget_platform', platform);

  // Aggiorna tab selettore
  if (elements.platformTabButtons) {
    elements.platformTabButtons.forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-platform') === platform);
    });
  }

  // Aggiorna titolo modale
  if (elements.widgetModalTitle) {
    elements.widgetModalTitle.textContent = TUTORIAL_PLATFORMS[platform].title;
  }

  // Mostra/Nascondi Stepper corrispondente
  if (elements.stepperAndroid) {
    elements.stepperAndroid.classList.toggle('hidden', platform !== 'android');
  }
  if (elements.stepperIos) {
    elements.stepperIos.classList.toggle('hidden', platform !== 'ios');
  }

  // Mostra/Nascondi Container corrispondente
  if (elements.containerAndroid) {
    elements.containerAndroid.classList.toggle('hidden', platform !== 'android');
  }
  if (elements.containerIos) {
    elements.containerIos.classList.toggle('hidden', platform !== 'ios');
  }

  // Ricostruisci i pallini di navigazione
  renderTutorialDots();

  // Reset allo step 0 per la nuova piattaforma
  setTutorialStep(0);
}

/**
 * Renderizza i pallini dots in base al numero di passi della piattaforma attiva
 */
function renderTutorialDots() {
  if (!elements.tutorialDotsContainer) return;
  elements.tutorialDotsContainer.innerHTML = '';
  const total = TUTORIAL_PLATFORMS[currentWidgetPlatform].totalSteps;

  for (let i = 0; i < total; i++) {
    const dot = document.createElement('span');
    dot.className = 'dot' + (i === currentTutorialStep ? ' active' : '');
    dot.setAttribute('data-step', String(i));
    dot.addEventListener('click', () => setTutorialStep(i));
    elements.tutorialDotsContainer.appendChild(dot);
  }
}

/**
 * Gestione dello stato del tutorial guidato Widget
 */
function setTutorialStep(stepIndex) {
  const totalSteps = TUTORIAL_PLATFORMS[currentWidgetPlatform].totalSteps;
  if (stepIndex < 0) stepIndex = 0;
  if (stepIndex >= totalSteps) stepIndex = totalSteps - 1;
  currentTutorialStep = stepIndex;

  // Mostra lo step corretto nel container attivo
  const activeContainer = currentWidgetPlatform === 'android' ? elements.containerAndroid : elements.containerIos;
  if (activeContainer) {
    const steps = activeContainer.querySelectorAll('.tutorial-step');
    steps.forEach((step, idx) => {
      step.classList.toggle('active', idx === currentTutorialStep);
    });
  }

  // Aggiorna stepper tabs
  const activeStepper = currentWidgetPlatform === 'android' ? elements.stepperAndroid : elements.stepperIos;
  if (activeStepper) {
    const indicators = activeStepper.querySelectorAll('.step-indicator');
    indicators.forEach((ind, idx) => {
      ind.classList.toggle('active', idx === currentTutorialStep);
    });
  }

  // Aggiorna dots
  if (elements.tutorialDotsContainer) {
    const dots = elements.tutorialDotsContainer.querySelectorAll('.dot');
    dots.forEach((dot, idx) => {
      dot.classList.toggle('active', idx === currentTutorialStep);
    });
  }

  // Aggiorna bottoni nav
  if (elements.btnTutorialPrev) {
    elements.btnTutorialPrev.disabled = (currentTutorialStep === 0);
  }
  if (elements.btnTutorialNext) {
    if (currentTutorialStep === totalSteps - 1) {
      elements.btnTutorialNext.textContent = 'Fatto ✓';
    } else {
      elements.btnTutorialNext.textContent = 'Avanti ›';
    }
  }
}

function openWidgetTutorialModal(preferredPlatform) {
  const targetPlatform = preferredPlatform || currentWidgetPlatform || detectDefaultPlatform();
  switchWidgetPlatform(targetPlatform);
  if (elements.modalWidget) {
    elements.modalWidget.classList.add('open');
  }
}

function closeWidgetTutorialModal() {
  if (elements.modalWidget) {
    elements.modalWidget.classList.remove('open');
  }
}

/**
 * Ottiene la data corrente o simulata
 */
function getCurrentDate() {
  return state.simulatedTime ? new Date(state.simulatedTime) : new Date();
}

/**
 * Inizializzazione PWA
 */
async function init() {
  registerServiceWorker();
  setupEventListeners();
  updateNotificationsTag();

  // Applica la visualizzazione iniziale (settimanale da PC, giornaliera da smartphone)
  applyView(state.currentView);

  const initialNow = getCurrentDate();
  state.lastCalendarDay = initialNow.toDateString();
  state.selectedDay = getSmartDefaultDay(null, initialNow);
  renderDailyHeader();

  const cleanOrigin = window.location.origin.replace(/\/$/, '');
  const widgetFullPath = `${cleanOrigin}/api/widget`;
  if (elements.widgetUrlDisplay) {
    elements.widgetUrlDisplay.textContent = widgetFullPath;
  }
  if (elements.widgetFormulaFull) {
    elements.widgetFormulaFull.textContent = `$if(wg("${widgetFullPath}", json, .status) = "IN_CLASS", "🟢 " + wg("${widgetFullPath}", json, .title) + " (" + wg("${widgetFullPath}", json, .room) + ") - " + wg("${widgetFullPath}", json, .time_left), "🔔 " + wg("${widgetFullPath}", json, .title) + " - " + wg("${widgetFullPath}", json, .subtitle))$`;
  }
  if (elements.widgetFormulaFlight) {
    elements.widgetFormulaFlight.textContent = `$if(wg("${widgetFullPath}", json, .flight_visible) = 1, wg("${widgetFullPath}", json, .flight_multiline), "")$`;
  }
  if (elements.mfCodeSub) {
    elements.mfCodeSub.textContent = `$wg("${widgetFullPath}", json, .title)$ ($wg("${widgetFullPath}", json, .room)$)`;
  }
  if (elements.mfCodeTime) {
    elements.mfCodeTime.textContent = `$wg("${widgetFullPath}", json, .time_left)$`;
  }
  if (elements.mfCodeNext) {
    elements.mfCodeNext.textContent = `$wg("${widgetFullPath}", json, .next_title)$ ($wg("${widgetFullPath}", json, .next_room)$)`;
  }
  if (elements.mfCodeFlightSingle) {
    elements.mfCodeFlightSingle.textContent = `$if(wg("${widgetFullPath}", json, .flight_visible) = 1, wg("${widgetFullPath}", json, .flight_single_line), "")$`;
  }
  if (elements.mfCodeFlightLayer) {
    elements.mfCodeFlightLayer.textContent = `$if(wg("${widgetFullPath}", json, .flight_visible) = 1, ALWAYS, NEVER)$`;
  }
  if (elements.iosCodeSnippetPreview) {
    elements.iosCodeSnippetPreview.textContent = `// OrarioScuola - Scriptable Widget iPhone
const BASE_URL = "${window.location.origin}";
const TIMETABLE_URL = \`\${BASE_URL}/data/timetable.json\`;
// Premi "Copia Script iOS" per copiare il codice completo già pronto!`;
  }

  renderSavedTimetablesList();
  initVoltaClassesCatalog().catch(e => console.warn('[INIT CATALOG WARN]', e));

  try {
    const activeId = getActiveTimetableId() || VOLTA_PRESET_ID;
    await loadTimetableById(activeId);
  } catch (err) {
    console.error('[INIT LOAD TIMETABLE ERROR]', err);
    try {
      const preset = await loadPresetVolta4Binf();
      await loadTimetableById(preset.id);
    } catch (e2) {
      console.error('[CRITICAL FALLBACK ERROR]', e2);
      try {
        const resp = await fetch('data/timetable.json?t=' + Date.now(), { cache: 'no-store' });
        if (resp.ok) {
          state.timetable = await resp.json();
          state.currentClass = state.timetable.classe || '4 BINF';
          const now = getCurrentDate();
          state.lastCalendarDay = now.toDateString();
          state.selectedDay = getSmartDefaultDay(state.timetable.giorni, now);
          render();
          updateDrawerSyncStatus();
        }
      } catch (e3) {
        console.error('[FATAL FALLBACK]', e3);
      }
    }
  }
  // Popola il menu materie per il filtro rapido
  renderSubjectFilterDropdown();

  // Controllo automatico orario in background all'avvio
  checkForTimetableUpdates(true).catch(() => {});

  // Avvio ciclo di aggiornamento real-time (con sospensione automatica in background)
  startLiveTimer();
}

/**
 * Registrazione Service Worker per funzionamento offline
 */
function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js')
      .then((reg) => {
        reg.update().catch(() => {});
      })
      .catch((err) => console.warn('[PWA] Errore Service Worker:', err));

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      // Notifica non distruttiva senza forzare reload della pagina durante l'uso
      console.log('[PWA] Service Worker aggiornato con successo');
    });
  }
}

/**
 * Caricamento orario attivo per ID (preset Volta o orario custom)
 */
async function loadTimetableById(id) {
  if (!id) return;

  let item = getTimetableById(id);
  if (!item && id === VOLTA_PRESET_ID) {
    try {
      item = await loadPresetVolta4Binf();
    } catch (e) {
      console.warn('[DATI] Errore caricamento preset:', e);
    }
  }

  if (item && item.type === 'preset') {
    try {
      const response = await fetch('data/timetable.json?t=' + Date.now(), { cache: 'no-store' });
      if (response.ok) {
        const fetchedData = await response.json();
        // Anti-regressione: aggiorna solo se il file del server è più recente dei dati locali già sincronizzati
        if (!item.data || isServerTimetableNewer(fetchedData, item.data)) {
          state.timetable = normalizeTimetableMultiHourSlots(fetchedData);
          item.data = state.timetable;
          item.lastUpdated = fetchedData.data_decorrenza || fetchedData.data_aggiornamento || item.lastUpdated;
          saveOrUpdateTimetable(item, false);
          try {
            localStorage.setItem('cached_timetable', JSON.stringify(state.timetable));
          } catch (_) {}
        } else {
          state.timetable = normalizeTimetableMultiHourSlots(item.data);
        }
      } else if (item.data) {
        state.timetable = normalizeTimetableMultiHourSlots(item.data);
      }
    } catch (e) {
      if (item.data) state.timetable = normalizeTimetableMultiHourSlots(item.data);
    }
  } else if (item && item.data) {
    state.timetable = normalizeTimetableMultiHourSlots(item.data);
  }

  if (!state.timetable) {
    try {
      const cached = localStorage.getItem('cached_timetable');
      if (cached) {
        state.timetable = JSON.parse(cached);
      }
    } catch (_) {}
  }

  if (!state.timetable) {
    try {
      const resp = await fetch('data/timetable.json?t=' + Date.now(), { cache: 'no-store' });
      if (resp.ok) {
        state.timetable = await resp.json();
        setActiveTimetableId(VOLTA_PRESET_ID);
      }
    } catch (fallbackErr) {
      console.warn('[DATI] Errore fetch fallback data/timetable.json:', fallbackErr);
    }
  }

  if (!state.timetable) {
    console.warn('[DATI] Nessun dato orario per ID:', id);
    openTimetableModal('preset');
    return;
  }

  state.timetable = normalizeTimetableMultiHourSlots(state.timetable);

  setActiveTimetableId(id || VOLTA_PRESET_ID);
  state.currentClass = (item && item.name) || state.timetable.classe || '4 BINF';
  if (elements.drawerClassName) {
    elements.drawerClassName.textContent = state.currentClass;
  }

  if (state.timetable) {
    updateDrawerSyncStatus();
  }

  // Giorno di partenza (giorno corrente fino alle 23:59 dello stesso giorno)
  const now = getCurrentDate();
  state.lastCalendarDay = now.toDateString();
  state.selectedDay = getSmartDefaultDay(state.timetable.giorni, now);

  renderSavedTimetablesList();
  updateClassSelectOptions();
  renderVoltaClassesGrid();

  if (state.currentView === 'change-schedule') {
    returnToScheduleView();
  } else {
    render();
  }

  setTimeout(() => {
    autoScrollToActiveLesson(elements.timelineContainer);
    state.hasAutoScrolled = true;
  }, 350);
}

/**
 * Inizializza il catalogo completo delle classi dell'Istituto A. Volta
 */
async function initVoltaClassesCatalog() {
  try {
    state.voltaClasses = await fetchVoltaClassesList();
    if (elements.voltaPillCount && state.voltaClasses.length > 0) {
      elements.voltaPillCount.textContent = `Tutte le ${state.voltaClasses.length} classi`;
    }
    renderVoltaClassesGrid();
  } catch (err) {
    console.warn('[VOLTA CATALOG] Errore caricamento catalogo classi:', err);
  }
}

/**
 * Renderizza la griglia filtrabile delle classi del Volta
 */
function renderVoltaClassesGrid() {
  if (!elements.voltaAllClassesGrid) return;
  elements.voltaAllClassesGrid.innerHTML = '';

  const query = (state.voltaSearchQuery || '').toLowerCase().trim();
  const yearFilter = state.voltaFilterYear || 'all';

  const filtered = (state.voltaClasses || []).filter(cls => {
    // Filtro per anno
    if (yearFilter !== 'all' && cls.year !== parseInt(yearFilter, 10)) {
      return false;
    }
    // Filtro per ricerca testuale
    if (query) {
      const matchName = cls.name.toLowerCase().includes(query);
      const matchCode = cls.code.toLowerCase().includes(query);
      return matchName || matchCode;
    }
    return true;
  });

  if (elements.voltaClassesCount) {
    elements.voltaClassesCount.textContent = `${filtered.length} classi`;
  }

  if (filtered.length === 0) {
    const emptyEl = document.createElement('div');
    emptyEl.style.gridColumn = '1 / -1';
    emptyEl.style.padding = '20px 10px';
    emptyEl.style.textAlign = 'center';
    emptyEl.style.color = 'var(--text-dim)';
    emptyEl.style.fontSize = '0.78rem';
    emptyEl.textContent = 'Nessuna classe trovata per questo filtro.';
    elements.voltaAllClassesGrid.appendChild(emptyEl);
    return;
  }

  filtered.forEach(cls => {
    const card = document.createElement('div');
    const isActive = cls.name.trim().toUpperCase() === (state.currentClass || '').trim().toUpperCase();
    card.className = `volta-class-card ${isActive ? 'is-active' : ''}`;
    card.setAttribute('data-class', cls.name);

    const nameEl = document.createElement('span');
    nameEl.className = 'volta-class-name';
    nameEl.textContent = cls.name;

    const subEl = document.createElement('span');
    subEl.className = 'volta-class-sub';
    subEl.textContent = cls.year ? `${cls.year}° Anno` : 'Volta';

    card.appendChild(nameEl);
    card.appendChild(subEl);

    card.addEventListener('click', async () => {
      try {
        if (elements.extractionLoading) {
          elements.extractionLoading.classList.remove('hidden');
        }
        closeTimetableModal();
        const item = await loadVoltaClassTimetable(cls);
        if (item) {
          await loadTimetableById(item.id);
        }
      } catch (err) {
        console.error('[LOAD VOLTA CLASS ERROR]', err);
        alert(`Impossibile caricare l'orario della classe ${cls.name}: ${err.message}`);
      } finally {
        if (elements.extractionLoading) {
          elements.extractionLoading.classList.add('hidden');
        }
      }
    });

    elements.voltaAllClassesGrid.appendChild(card);
  });
}

/**
 * Caricamento dati da timetable.json (mantenuto per compatibilità sincronizzazione)
 */
async function loadTimetableData() {
  const activeId = getActiveTimetableId();
  if (activeId) {
    await loadTimetableById(activeId);
  } else {
    const fav = getFavoriteTimetable();
    if (fav) {
      await loadTimetableById(fav.id);
    } else {
      openTimetableModal('preset');
    }
  }
}

/**
 * Popola il selettore a capsula (elenco orari salvati) nel drawer in alto sotto MENU
 */
function updateClassSelectOptions() {
  if (!elements.classSelect) return;
  elements.classSelect.innerHTML = '';

  const list = getAllSavedTimetables();
  const activeId = getActiveTimetableId();

  // Gruppo Orari Salvati
  const group = document.createElement('optgroup');
  group.label = '— ORARI SALVATI —';

  list.forEach(item => {
    const opt = document.createElement('option');
    opt.value = item.id;
    const isAct = item.id === activeId;
    opt.textContent = `${isAct ? '✓ ' : ''}${item.name} (${item.school || 'Orario'})`;
    if (isAct) {
      opt.selected = true;
    }
    group.appendChild(opt);
  });
  elements.classSelect.appendChild(group);

  // Azione per caricare un altro orario
  const actionGroup = document.createElement('optgroup');
  actionGroup.label = '— AZIONI —';
  const newOpt = document.createElement('option');
  newOpt.value = '__new__';
  newOpt.textContent = '➕ Carica un altro orario...';
  actionGroup.appendChild(newOpt);
  elements.classSelect.appendChild(actionGroup);

  // Aggiorna etichetta sul selettore pill a capsula
  const activeItem = getTimetableById(activeId);
  if (elements.drawerClassName) {
    elements.drawerClassName.textContent = (activeItem && activeItem.name) || state.currentClass || '4 BINF';
  }
}

/**
 * Renderizza l'elenco degli orari salvati e aggiorna il selettore
 */
function renderSavedTimetablesList() {
  const list = getAllSavedTimetables();
  const activeId = getActiveTimetableId();

  // Aggiorna il selettore a capsula in cima sotto MENU
  updateClassSelectOptions();

  // Popolamento Lista nella Pagina Dedicata "Cambia Orario" (In alto: Orari già caricati)
  if (elements.modalSavedTimetablesList) {
    elements.modalSavedTimetablesList.innerHTML = '';

    list.forEach((item) => {
      const card = createTimetableCardElement(item, activeId, () => {
        closeTimetableModal();
        loadTimetableById(item.id);
      });
      elements.modalSavedTimetablesList.appendChild(card);
    });
  }
}

/**
 * Crea un elemento DOM per una card di orario salvato (design essenziale, senza stelline)
 */
function createTimetableCardElement(item, activeId, onSelect) {
  const card = document.createElement('div');
  const isActive = item.id === activeId;
  card.className = `saved-tt-item ${isActive ? 'is-active' : ''}`;

  // Icona basata sulla provenienza dell'orario
  let typeIcon = '🏛️';
  let defaultSchool = 'Istituto Tecnico A. Volta';
  if (item.type === 'custom_image') {
    typeIcon = '📷';
    defaultSchool = 'Orario da Immagine';
  } else if (item.type === 'custom_pdf') {
    typeIcon = '📄';
    defaultSchool = 'Orario da PDF';
  } else if (item.type === 'custom_url') {
    typeIcon = '🔗';
    defaultSchool = 'Orario da URL';
  } else if (item.type === 'volta_class') {
    typeIcon = '🏫';
    defaultSchool = 'Istituto Tecnico A. Volta';
  } else if (item.id === VOLTA_PRESET_ID) {
    typeIcon = '🏛️';
    defaultSchool = 'Istituto Volta • Predefinito';
  }

  const leftDiv = document.createElement('div');
  leftDiv.className = 'saved-tt-left';

  const iconBox = document.createElement('div');
  iconBox.className = 'saved-tt-icon-box';
  iconBox.textContent = typeIcon;

  const infoDiv = document.createElement('div');
  infoDiv.className = 'saved-tt-info';

  const nameSpan = document.createElement('div');
  nameSpan.className = 'saved-tt-name';
  nameSpan.innerHTML = `<span>${escapeHtml(item.name)}</span> ${isActive ? '<span class="active-tag"><span class="active-dot-live"></span>ATTIVO</span>' : ''}`;

  const schoolSpan = document.createElement('div');
  schoolSpan.className = 'saved-tt-school';
  schoolSpan.textContent = item.school || defaultSchool;

  infoDiv.appendChild(nameSpan);
  infoDiv.appendChild(schoolSpan);

  leftDiv.appendChild(iconBox);
  leftDiv.appendChild(infoDiv);

  const actionsDiv = document.createElement('div');
  actionsDiv.className = 'saved-tt-actions';

  // Bottone Elimina solo icona (disponibile per tutti tranne il preset principale 4 BINF)
  if (item.id !== VOLTA_PRESET_ID) {
    const delBtn = document.createElement('button');
    delBtn.className = 'btn-tt-delete-icon';
    delBtn.title = 'Elimina questo orario';
    delBtn.setAttribute('aria-label', 'Elimina orario');
    delBtn.innerHTML = `
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="3 6 5 6 21 6"></polyline>
        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
      </svg>
    `;
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (confirm(`Vuoi rimuovere l'orario "${item.name}"?`)) {
        deleteTimetable(item.id);
        renderSavedTimetablesList();
        const newActive = getActiveTimetableId();
        if (newActive) {
          loadTimetableById(newActive);
        } else {
          loadPresetVolta4Binf().then(preset => loadTimetableById(preset.id));
        }
      }
    });
    actionsDiv.appendChild(delBtn);
  } else {
    const presetBadge = document.createElement('span');
    presetBadge.className = 'preset-tag-pill';
    presetBadge.textContent = 'Predefinito';
    actionsDiv.appendChild(presetBadge);
  }

  card.appendChild(leftDiv);
  card.appendChild(actionsDiv);

  // Click per selezionare e attivare l'orario
  card.addEventListener('click', () => {
    if (onSelect) onSelect();
  });

  return card;
}

/**
 * Gestione Pagina Dedicata Cambia Orario (Schermata Intera)
 */
function openChangeScheduleView(tab = 'image') {
  if (state.currentView === 'daily' || state.currentView === 'weekly') {
    state.lastScheduleView = state.currentView;
  }
  state.currentView = 'change-schedule';
  if (elements.viewDaily) {
    elements.viewDaily.classList.add('hidden-view');
    elements.viewDaily.classList.remove('active-view');
  }
  if (elements.viewWeekly) {
    elements.viewWeekly.classList.add('hidden-view');
    elements.viewWeekly.classList.remove('active-view');
  }
  if (elements.viewOriginalSchedule) {
    elements.viewOriginalSchedule.classList.add('hidden-view');
    elements.viewOriginalSchedule.classList.remove('active-view');
  }
  if (elements.viewChangeSchedule) {
    elements.viewChangeSchedule.classList.remove('hidden-view');
    elements.viewChangeSchedule.classList.add('active-view');
  }
  if (elements.appHeader) {
    elements.appHeader.style.display = 'none';
  }
  setChangeScheduleTab(tab);
  if (elements.extractionLoading) elements.extractionLoading.classList.add('hidden');
  if (elements.extractionError) elements.extractionError.classList.add('hidden');
}

/**
 * Gestione Pagina Dedicata Orario Originale Scuola (Portale EDT)
 */
function openOriginalScheduleView() {
  if (state.currentView === 'daily' || state.currentView === 'weekly') {
    state.lastScheduleView = state.currentView;
  }
  state.currentView = 'original-schedule';
  if (elements.viewDaily) {
    elements.viewDaily.classList.add('hidden-view');
    elements.viewDaily.classList.remove('active-view');
  }
  if (elements.viewWeekly) {
    elements.viewWeekly.classList.add('hidden-view');
    elements.viewWeekly.classList.remove('active-view');
  }
  if (elements.viewChangeSchedule) {
    elements.viewChangeSchedule.classList.add('hidden-view');
    elements.viewChangeSchedule.classList.remove('active-view');
  }
  if (elements.viewOriginalSchedule) {
    elements.viewOriginalSchedule.classList.remove('hidden-view');
    elements.viewOriginalSchedule.classList.add('active-view');
  }
  if (elements.appHeader) {
    elements.appHeader.style.display = 'none';
  }

  if (elements.iframeOriginalSchedule) {
    const targetClass = state.currentClass || (state.timetable && state.timetable.classe) || '4 BINF';
    const targetUrl = `/orario-originale/?classe=${encodeURIComponent(targetClass)}&_t=${Date.now()}`;
    elements.iframeOriginalSchedule.src = targetUrl;
  }
}

function returnToScheduleView() {
  const targetView = state.lastScheduleView || (isDesktopDevice() ? 'weekly' : 'daily');
  applyView(targetView);
  if (elements.viewOriginalSchedule) {
    elements.viewOriginalSchedule.classList.add('hidden-view');
    elements.viewOriginalSchedule.classList.remove('active-view');
  }
  if (elements.viewChangeSchedule) {
    elements.viewChangeSchedule.classList.add('hidden-view');
    elements.viewChangeSchedule.classList.remove('active-view');
  }
  if (elements.appHeader) {
    elements.appHeader.style.display = '';
  }
  render();
}

function setChangeScheduleTab(tabName) {
  if (elements.changeModePills) {
    elements.changeModePills.forEach(btn => {
      const isSel = btn.getAttribute('data-tab') === tabName;
      btn.classList.toggle('active', isSel);
      btn.setAttribute('aria-selected', isSel ? 'true' : 'false');
    });
  }
  if (elements.ttTabContents) {
    elements.ttTabContents.forEach(content => {
      content.classList.toggle('active', content.id === `tab-content-${tabName}`);
    });
  }
}

// Retrocompatibilità per chiamate legacy
function openTimetableModal(initialTab = 'preset') {
  openChangeScheduleView(initialTab);
}

function closeTimetableModal() {
  returnToScheduleView();
}

function setTimetableModalTab(tabName) {
  setChangeScheduleTab(tabName);
}


/**
 * Raggruppa ore consecutive della stessa materia e aula in blocchi unici per qualsiasi numero di ore (es. 4, 5, 6 ore)
 * Se materia e aula sono uguali e non c'è ricreazione in mezzo -> blocco unico continuo
 * Riconosce dinamicamente tutte le ricreazioni (gap >= 8 min)
 */
function groupConsecutiveLessons(lessons) {
  if (!lessons || lessons.length === 0) return [];

  const groups = [];
  let i = 0;

  while (i < lessons.length) {
    const curr = lessons[i];
    const next = lessons[i + 1];

    let hasBreakAfter = false;
    let breakStart = '';
    let breakEnd = '';
    let breakDuration = 0;

    if (next) {
      const gap = timeToMinutes(next.inizio) - timeToMinutes(curr.fine);
      if (gap >= 8) {
        hasBreakAfter = true;
        breakStart = curr.fine;
        breakEnd = next.inizio;
        breakDuration = gap;
      }
    }

    if (next && curr.materia === next.materia && curr.aula === next.aula && !hasBreakAfter) {
      const afterDouble = lessons[i + 2];
      let breakAfterDouble = false;
      let dBreakStart = '';
      let dBreakEnd = '';
      let dBreakDuration = 0;
      if (afterDouble) {
        const gap2 = timeToMinutes(afterDouble.inizio) - timeToMinutes(next.fine);
        if (gap2 >= 8) {
          breakAfterDouble = true;
          dBreakStart = next.fine;
          dBreakEnd = afterDouble.inizio;
          dBreakDuration = gap2;
        }
      }

      groups.push({
        inizio: curr.inizio,
        fine: next.fine,
        materia: curr.materia,
        aula: curr.aula,
        is_double: true,
        has_break_after: breakAfterDouble
      });

      if (breakAfterDouble) {
        groups.push({
          is_break: true,
          inizio: dBreakStart,
          fine: dBreakEnd,
          duration: dBreakDuration
        });
      }

      i += 2;
    } else {
      groups.push({
        inizio: curr.inizio,
        fine: curr.fine,
        materia: curr.materia,
        aula: curr.aula,
        is_double: false,
        has_gap_after: !hasBreakAfter && next !== undefined,
        has_break_after: hasBreakAfter
      });

      if (hasBreakAfter) {
        groups.push({
          is_break: true,
          inizio: breakStart,
          fine: breakEnd,
          duration: breakDuration
        });
      }

      i += 1;
    }
  }

  return groups;
}

/**
 * Applica la modalità di visualizzazione (Giorno vs Settimana)
 * Sincronizza i selettori a capsula nell'header e i contenitori principali
 */
function applyView(viewMode) {
  state.currentView = viewMode;
  const isWeekly = viewMode === 'weekly';
  if (elements.viewDaily) {
    elements.viewDaily.classList.toggle('hidden-view', isWeekly);
    elements.viewDaily.classList.toggle('active-view', !isWeekly);
  }
  if (elements.viewWeekly) {
    elements.viewWeekly.classList.toggle('hidden-view', !isWeekly);
    elements.viewWeekly.classList.toggle('active-view', isWeekly);
  }
  if (elements.btnViewDaily) {
    elements.btnViewDaily.classList.toggle('active', !isWeekly);
    elements.btnViewDaily.setAttribute('aria-selected', !isWeekly ? 'true' : 'false');
  }
  if (elements.btnViewWeekly) {
    elements.btnViewWeekly.classList.toggle('active', isWeekly);
    elements.btnViewWeekly.setAttribute('aria-selected', isWeekly ? 'true' : 'false');
  }
  if (elements.btnFloatDaily) {
    elements.btnFloatDaily.classList.toggle('active', !isWeekly);
    elements.btnFloatDaily.setAttribute('aria-selected', !isWeekly ? 'true' : 'false');
  }
  if (elements.btnFloatWeekly) {
    elements.btnFloatWeekly.classList.toggle('active', isWeekly);
    elements.btnFloatWeekly.setAttribute('aria-selected', isWeekly ? 'true' : 'false');
  }
}

/**
 * Render dell'intera interfaccia
 */
function render() {
  if (!state.timetable) return;

  renderDailyHeader();
  renderDaysNav();

  applyView(state.currentView);

  if (state.currentView === 'daily') {
    renderDailyTimeline();
  } else {
    renderWeeklyView();
  }

  // Applica le classi visive per evidenziare/oscurare le materie se un filtro è attivo
  applySubjectHighlightClasses();
}

/**
 * Render dell'intestazione data nel formato dinamico es. "LUNEDÌ 21 SETTEMBRE"
 */
function renderDailyHeader() {
  const now = getCurrentDate();
  const title = getFormattedDateForDay(state.selectedDay, now);
  if (elements.dailyDateTitle) {
    elements.dailyDateTitle.textContent = title;
  }
}

/**
 * Render chip compatti giorni (LUN, MAR, MER, GIO, VEN)
 */
function renderDaysNav() {
  if (!elements.daysNav) return;
  const chips = elements.daysNav.querySelectorAll('.day-chip');
  chips.forEach((chip) => {
    const day = chip.getAttribute('data-day');
    if (areDaysEqual(day, state.selectedDay)) {
      chip.classList.add('active');
    } else {
      chip.classList.remove('active');
    }
  });
}

/**
 * Crea uno slot lezione (singolo o unito) nella timeline giornaliera
 */
function createDailyLessonSlot(lesson, start, end, slotClass) {
  const slot = document.createElement('div');
  slot.className = `timeline-lesson-row ${slotClass}`;
  slot.setAttribute('data-start', start);
  slot.setAttribute('data-end', end);

  const themeClass = getSubjectThemeClass(lesson.materia);
  const isLongName = (lesson.materia || '').length > 18;
  const compactClass = isLongName ? 'compact-text' : '';

  slot.innerHTML = `
    <article class="lesson-card ${themeClass} ${compactClass}" data-start="${start}" data-end="${end}" data-subject="${escapeHtml(lesson.materia)}">
      <div class="lesson-card-header">
        <h2 class="subject-title">${escapeHtml(lesson.materia)}</h2>
        <div class="room-title">${escapeHtml(lesson.aula)}</div>
      </div>
      <div class="card-active-footer">
        <span class="badge-in-corso">IN CORSO</span>
        <span class="time-left-text">Calcolo...</span>
      </div>
    </article>
  `;
  return slot;
}

/**
 * Crea la linea di base con cambio ora (08:54 / 08:58 o 10:48 / 10:52 o 12:42 / 12:46)
 * La linea orizzontale raggiunge la colonna oraria a sinistra
 * e passa sotto i blocchi uniti di 2 ore senza tagliarli.
 */
function createDailyDivider(startChange, endChange, dividerClass = '') {
  const div = document.createElement('div');
  div.className = `timeline-divider ${dividerClass}`;
  div.innerHTML = `
    <div class="divider-time-col">
      <span class="time-above">${startChange}</span>
      <span class="divider-notch-line"></span>
      <span class="time-below">${endChange}</span>
    </div>
    <div class="divider-line-col">
      <div class="divider-line"></div>
    </div>
  `;
  return div;
}

/**
 * Crea la linea estrema superiore (es. 08:00) o inferiore (es. 11:42 o 13:36)
 */
function createDailyEdge(timeStr, isBottom = false) {
  const edge = document.createElement('div');
  edge.className = `timeline-edge-row ${isBottom ? 'edge-bottom' : 'edge-top'}`;
  if (!isBottom) {
    edge.innerHTML = `
      <div class="edge-time-col">
        <span class="time-above">${timeStr}</span>
        <div class="edge-notch-line"></div>
      </div>
      <div class="edge-line-col">
        <div class="edge-line"></div>
      </div>
    `;
  } else {
    edge.innerHTML = `
      <div class="edge-time-col">
        <div class="edge-notch-line"></div>
        <span class="time-below">${timeStr}</span>
      </div>
      <div class="edge-line-col">
        <div class="edge-line"></div>
      </div>
    `;
  }
  return edge;
}

/**
 * Crea la riga della Ricreazione (supporta 1ª ricreazione 09:48-09:58 e 2ª ricreazione 11:42-11:52 o personalizzate)
 */
function createDailyBreakRow(start = '09:48', end = '09:58', label = '🔔 RICREAZIONE (10 MIN)') {
  const row = document.createElement('div');
  row.className = 'timeline-break-row';
  row.setAttribute('data-start', start);
  row.setAttribute('data-end', end);
  row.innerHTML = `
    <div class="break-time-col">
      <span class="time-above">${start}</span>
      <span class="time-below">${end}</span>
    </div>
    <div class="timeline-break-bar">
      <span>${escapeHtml(label)}</span>
    </div>
  `;
  return row;
}

/**
 * Render Timeline Giornaliera Continua Dinamica:
 * - Si adatta automaticamente a 4, 5 o 6 ore e a 1 o 2 ricreazioni
 * - Griglia continua a 2 colonne (Asse orari 52px + Area Card 1fr)
 * - Nei blocchi uniti (2 ore consecutive della stessa materia): blocco unico continuo SENZA linea interna
 * - Nella base: le linee divisorie passano sotto al blocco e raggiungono l'orario a sinistra
 * - Tra ore separate: la linea di base fa da separatore visivo con giunzione a filo e zero gap
 */
function renderDailyTimeline() {
  elements.viewDaily.classList.remove('hidden-view');
  elements.viewWeekly.classList.add('hidden-view');

  const dayData = (state.timetable.giorni || []).find(d => areDaysEqual(d.giorno, state.selectedDay));
  elements.lessonsList.innerHTML = '';
  if (elements.timelineTimeColumn) {
    elements.timelineTimeColumn.innerHTML = '';
  }

  if (!dayData || !dayData.lezioni || dayData.lezioni.length === 0) {
    elements.lessonsList.innerHTML = `
      <div style="padding: 50px 20px; text-align: center; color: var(--text-muted);">
        <p style="font-size: 1.1rem; font-weight: 700; margin-bottom: 6px;">Nessuna lezione in programma</p>
        <p style="font-size: 0.85rem;">Nessun orario previsto per ${state.selectedDay}</p>
      </div>
    `;
    return;
  }

  const grid = document.createElement('div');
  grid.className = 'daily-timeline-grid';
  grid.setAttribute('data-day', state.selectedDay);

  const dayLessons = dayData.lezioni || [];
  const maxDayHour = Math.max(6, ...dayLessons.map(l => l.ora || 0));

  // 1. Estrai la struttura completa (minimo 6 ore) e adattala alla giornata corrente
  const structure = extractTimetableStructure(state.timetable, 6);
  if (structure.length === 0) return;

  const dayStructure = structure.filter(item => {
    if (item.type === 'lesson') {
      return item.ora <= maxDayHour;
    }
    if (item.type === 'break') {
      // Includi la ricreazione solo se c'è almeno una lezione che inizia alla o dopo la fine della pausa
      return dayLessons.some(l => timeToMinutes(l.inizio) >= item.endMin);
    }
    return true;
  });

  const templateRows = ['0px']; // Row 1: Edge Top
  const hourRowMap = new Map();  // ora -> gridRow
  let currentRow = 2;
  let dividerCount = 0;

  // Costruisci le righe della griglia CSS, divisori e ricreazioni
  for (let sIdx = 0; sIdx < dayStructure.length; sIdx++) {
    const item = dayStructure[sIdx];

    if (item.type === 'lesson') {
      hourRowMap.set(item.ora, currentRow);
      templateRows.push('var(--timeline-slot-height)');
      currentRow++;

      // Se il prossimo elemento è anch'esso una lezione, aggiungiamo il cambio ora ordinario (0px)
      const nextItem = dayStructure[sIdx + 1];
      if (nextItem && nextItem.type === 'lesson') {
        dividerCount++;
        const div = createDailyDivider(item.end, nextItem.start, `divider-${dividerCount}`);
        div.style.gridRow = String(currentRow);
        grid.appendChild(div);

        templateRows.push('0px');
        currentRow++;
      }
    } else if (item.type === 'break') {
      templateRows.push('var(--timeline-break-height)');
      const breakIcon = item.label === 'PRANZO' ? '🍽️' : '🔔';
      const breakRow = createDailyBreakRow(item.start, item.end, `${breakIcon} ${item.label} (${item.duration} MIN)`);
      breakRow.style.gridRow = String(currentRow);
      grid.appendChild(breakRow);
      currentRow++;
    }
  }

  // Riga finale: Edge Bottom (orario fine ultima ora del giorno, es. 13:36 o 14:50)
  const edgeBottomRow = currentRow;
  templateRows.push('0px');
  grid.style.gridTemplateRows = templateRows.join(' ');

  // 2. Inizio Giornata (Edge Top: inizio ora 1, es. 08:00)
  const firstSlot = dayStructure.find(s => s.type === 'lesson' && s.ora === 1) || dayStructure[0];
  const edgeTop = createDailyEdge(firstSlot.start, false);
  edgeTop.style.gridRow = '1';
  grid.appendChild(edgeTop);

  // 3. Fine Giornata (Edge Bottom: fine ultima ora del giorno)
  const lastSlot = dayStructure.filter(s => s.type === 'lesson').pop() || dayStructure[dayStructure.length - 1];
  const edgeBottom = createDailyEdge(lastSlot.end, true);
  edgeBottom.style.gridRow = String(edgeBottomRow);
  grid.appendChild(edgeBottom);

  // 4. Inserimento Card per il giorno selezionato:
  // Valuta dinamicamente blocchi a ore doppie o singole per qualsiasi numero di ore (es. 4, 5, 6, 7 o 8)
  const lessonSlots = dayStructure.filter(s => s.type === 'lesson');
  const handledHours = new Set();

  for (let i = 0; i < lessonSlots.length; i++) {
    const slotA = lessonSlots[i];
    const hA = slotA.ora;
    if (handledHours.has(hA)) continue;

    const slotB = lessonSlots[i + 1];
    const hB = slotB ? slotB.ora : null;
    const lA = dayLessons.find(l => l.ora === hA);
    const lB = hB ? dayLessons.find(l => l.ora === hB) : null;
    const rA = hourRowMap.get(hA);
    const rB = hB ? hourRowMap.get(hB) : null;

    // Controlla se c'è una ricreazione tra slotA e slotB confrontando i minuti reali
    const hasBreakBetween = dayStructure.some(s => s.type === 'break' && s.startMin >= slotA.endMin && s.endMin <= (slotB ? slotB.startMin : 0));

    const isSameSubject = lA && lB && (lA.materia || '').trim().toLowerCase() === (lB.materia || '').trim().toLowerCase();
    const isSameRoom = !lA?.aula || !lB?.aula || (lA.aula || '').trim().toLowerCase() === (lB.aula || '').trim().toLowerCase();
    const isConsecutive = hB === hA + 1;

    if (slotB && !hasBreakBetween && isSameSubject && isSameRoom && isConsecutive && rA && rB) {
      // Blocco doppio continuo (stessa materia e aula senza ricreazione in mezzo)
      const slot = createDailyLessonSlot(lA, lA.inizio, lB.fine, 'lesson-slot-double');
      slot.style.gridRow = `${rA} / ${rB + 1}`;
      grid.appendChild(slot);
      handledHours.add(hA);
      handledHours.add(hB);
    } else {
      if (lA && rA) {
        const slot = createDailyLessonSlot(lA, lA.inizio, lA.fine, 'lesson-slot-single');
        slot.style.gridRow = String(rA);
        grid.appendChild(slot);
      } else if (rA && slotA) {
        // Slot non riempito: elemento trasparente senza card per non mostrare nulla
        const emptySlot = document.createElement('div');
        emptySlot.className = 'timeline-lesson-row is-empty';
        emptySlot.setAttribute('data-start', slotA.start);
        emptySlot.setAttribute('data-end', slotA.end);
        emptySlot.style.gridRow = String(rA);
        grid.appendChild(emptySlot);
      }
      handledHours.add(hA);
    }
  }

  elements.lessonsList.appendChild(grid);

  requestAnimationFrame(() => {
    updateTimelineCursor(elements.timelineContainer, getCurrentDate());
  });
}

/**
 * Render Vista Settimanale:
 * - Griglia permanente con linee guida sottili grigie sotto (5 righe x 6 colonne)
 * - Asse orari a sinistra compatto (48px) attaccato direttamente alle colonne dei giorni
 * - Blocchi unici continui a tutta altezza per materie da 2 ore consecutive (stessa materia e aula)
 * - Nessuna linea laser invasiva sopra il testo delle card
 */
function renderWeeklyView() {
  elements.viewDaily.classList.add('hidden-view');
  elements.viewWeekly.classList.remove('hidden-view');

  // Re-inizializza container con linea live e cursore
  elements.weeklyGridContainer.innerHTML = `
    <div class="weekly-live-line" id="weekly-live-line"></div>
    <div class="weekly-live-cursor" id="weekly-live-cursor">
      <span class="cursor-dot"></span>
      <span class="cursor-time" id="weekly-cursor-time">--:--</span>
    </div>
  `;

  const giorni = state.timetable.giorni || [];
  const now = getCurrentDate();
  const currentDayIndex = now.getDay(); // 1 = Lun, 2 = Mar, ..., 5 = Ven

  // Estrai la struttura globale dinamica (ore 1..N e ricreazioni)
  const structure = extractTimetableStructure(state.timetable);
  if (structure.length === 0) return;

  const numCols = giorni.length + 1; // 1 colonna asse tempo + N colonne giorni
  elements.weeklyGridContainer.style.gridTemplateColumns = `48px repeat(${giorni.length}, minmax(115px, 1fr))`;

  // 1. CELLE DI SFONDO DELLA GRIGLIA PERMANENTE
  structure.forEach((item) => {
    for (let col = 1; col <= numCols; col++) {
      const slotBg = document.createElement('div');
      slotBg.className = `grid-slot-bg ${item.type === 'break' ? 'slot-break' : ''}`;
      slotBg.style.gridRow = String(item.gridRow);
      slotBg.style.gridColumn = String(col);
      elements.weeklyGridContainer.appendChild(slotBg);
    }
  });

  // 2. RIGA 1: Intestazioni (Angolo + Colonne Giorni)
  const cornerHeader = document.createElement('div');
  cornerHeader.className = 'grid-header-corner';
  cornerHeader.style.gridRow = '1';
  cornerHeader.style.gridColumn = '1';
  elements.weeklyGridContainer.appendChild(cornerHeader);

  giorni.forEach((day, dIdx) => {
    const colHeader = document.createElement('div');
    const isToday = getDayOfWeekIndex(day.giorno) === currentDayIndex;
    colHeader.className = `grid-header-day ${isToday ? 'is-today' : ''}`;
    colHeader.style.gridRow = '1';
    colHeader.style.gridColumn = String(dIdx + 2);

    const shortDay = day.giorno.slice(0, 3).toUpperCase();
    const todayBadgeHtml = isToday ? `<div class="today-chip-badge">OGGI</div>` : '';

    colHeader.innerHTML = `
      <div class="grid-day-name">${shortDay}</div>
      ${todayBadgeHtml}
    `;
    elements.weeklyGridContainer.appendChild(colHeader);
  });

  // 3. ASSE ORARI A SINISTRA (Colonna 1) E RIGHE RICREAZIONE A TUTTA LARGHEZZA
  const hourRowMap = new Map(); // ora -> item.gridRow

  structure.forEach((item) => {
    if (item.type === 'lesson') {
      hourRowMap.set(item.ora, item.gridRow);

      const timeBox = document.createElement('div');
      timeBox.className = 'grid-time-slot-box';
      timeBox.setAttribute('data-row', String(item.ora));
      timeBox.setAttribute('data-start-min', item.startMin);
      timeBox.setAttribute('data-end-min', item.endMin);
      timeBox.style.gridColumn = '1';
      timeBox.style.gridRow = String(item.gridRow);
      timeBox.innerHTML = `
        <span class="grid-time-start">${item.start}</span>
        <span class="grid-time-end">${item.end}</span>
      `;
      elements.weeklyGridContainer.appendChild(timeBox);
    } else if (item.type === 'break') {
      // Label orario ricreazione sull'asse sinistro
      const breakTimeBox = document.createElement('div');
      breakTimeBox.className = 'grid-break-time-label';
      breakTimeBox.setAttribute('data-start-min', item.startMin);
      breakTimeBox.setAttribute('data-end-min', item.endMin);
      breakTimeBox.style.gridColumn = '1';
      breakTimeBox.style.gridRow = String(item.gridRow);
      breakTimeBox.innerHTML = `<span>${item.start}</span><span>${item.end}</span>`;
      elements.weeklyGridContainer.appendChild(breakTimeBox);

      // Barra ricreazione che attraversa tutte le colonne dei giorni
      const breakCell = document.createElement('div');
      breakCell.className = 'grid-cell-break';
      breakCell.setAttribute('data-start-min', item.startMin);
      breakCell.setAttribute('data-end-min', item.endMin);
      breakCell.style.gridColumn = `2 / ${numCols + 1}`;
      breakCell.style.gridRow = String(item.gridRow);
      const breakIcon = item.label === 'PRANZO' ? '🍽️' : '🔔';
      breakCell.innerHTML = `<span>${breakIcon} ${item.label} (${item.duration} MIN)</span>`;
      elements.weeklyGridContainer.appendChild(breakCell);
    }
  });

  // 4. CELLE LEZIONI PER OGNI GIORNO (con unione blocchi continui da 2 ore)
  giorni.forEach((day, dIdx) => {
    const colStr = String(dIdx + 2);
    const lezioni = day.lezioni || [];
    let lIdx = 0;

    while (lIdx < lezioni.length) {
      const curr = lezioni[lIdx];
      const next = lezioni[lIdx + 1];

      // Controlla se curr e next possono essere uniti:
      // - stessa materia e stessa aula
      // - ore consecutive (next.ora === curr.ora + 1)
      // - nessuna ricreazione presente tra la fine di curr e l'inizio di next
      const hasBreakBetween = structure.some(s => s.type === 'break' && s.startMin >= timeToMinutes(curr.fine) && s.endMin <= timeToMinutes(next?.inizio));
      const isSameSubject = next && (curr.materia || '').trim().toLowerCase() === (next.materia || '').trim().toLowerCase();
      const isSameRoom = !curr.aula || !next?.aula || (curr.aula || '').trim().toLowerCase() === (next.aula || '').trim().toLowerCase();
      const isDouble = next && isSameSubject && isSameRoom && (next.ora === curr.ora + 1) && !hasBreakBetween;

      const rStart = hourRowMap.get(curr.ora);

      if (isDouble && rStart) {
        const rEnd = hourRowMap.get(next.ora) + 1;
        const doubleCell = createGridCell(curr, day.giorno, timeToMinutes(curr.inizio), timeToMinutes(next.fine), true);
        doubleCell.style.gridColumn = colStr;
        doubleCell.style.gridRow = `${rStart} / ${rEnd}`;
        elements.weeklyGridContainer.appendChild(doubleCell);
        lIdx += 2;
      } else if (rStart) {
        const singleCell = createGridCell(curr, day.giorno, timeToMinutes(curr.inizio), timeToMinutes(curr.fine), false);
        singleCell.style.gridColumn = colStr;
        singleCell.style.gridRow = String(rStart);
        elements.weeklyGridContainer.appendChild(singleCell);
        lIdx += 1;
      } else {
        lIdx += 1;
      }
    }
  });

  // Aggiorna cursore live nella settimana
  requestAnimationFrame(() => {
    updateWeeklyLiveCursor(elements.weeklyGridContainer, getCurrentDate());
  });
}

/**
 * Crea una cella per la griglia settimanale pulita (solo Materia e Aula)
 */
function createGridCell(lesson, giorno, startMin, endMin, isDouble = false) {
  const cell = document.createElement('div');
  const themeClass = getSubjectThemeClass(lesson.materia);
  const doubleClass = isDouble ? 'span-2-hours' : '';

  const matLen = (lesson.materia || '').length;
  let textScaleClass = '';
  if (matLen >= 18) {
    textScaleClass = 'very-compact-text';
  } else if (matLen >= 12) {
    textScaleClass = 'compact-text';
  }

  cell.className = `grid-cell-lesson ${themeClass} ${doubleClass} ${textScaleClass}`.trim();
  cell.setAttribute('data-day', giorno);
  cell.setAttribute('data-start-min', startMin);
  cell.setAttribute('data-end-min', endMin);
  cell.setAttribute('data-subject', lesson.materia || '');

  // Gestione clic interattivo per evidenziare la materia in tutta la settimana
  cell.addEventListener('click', (e) => {
    e.stopPropagation();
    if (state.selectedSubjectFilter && isSameSubject(state.selectedSubjectFilter, lesson.materia)) {
      selectSubjectFilter(null); // Se già evidenziata, ripristina la visuale normale
    } else {
      selectSubjectFilter(lesson.materia); // Evidenzia la materia cliccata
    }
  });

  cell.innerHTML = `
    <div class="grid-lesson-name">${escapeHtml(lesson.materia)}</div>
    <div class="grid-lesson-room">${escapeHtml(lesson.aula)}</div>
  `;

  return cell;
}

/**
 * ==========================================================================
 * GESTIONE FILTRO ED EVIDENZIAZIONE MATERIA
 * ==========================================================================
 */

function normalizeSubjectKey(name) {
  if (!name) return '';
  return name.trim().toUpperCase()
    .replace(/[.,]/g, '')
    .replace(/\s+/g, ' ');
}

function isSameSubject(subA, subB) {
  if (!subA || !subB) return false;
  const kA = normalizeSubjectKey(subA);
  const kB = normalizeSubjectKey(subB);
  if (kA === kB) return true;
  // Confronto intelligente radice: es. "INFORMATICA LAB" corrisponde a "INFORMATICA"
  const cleanA = kA.replace(/\s+LAB$/i, '').trim();
  const cleanB = kB.replace(/\s+LAB$/i, '').trim();
  return cleanA === cleanB;
}

function getDistinctTimetableSubjects() {
  if (!state.timetable || !Array.isArray(state.timetable.giorni)) return [];
  const map = new Map();
  state.timetable.giorni.forEach(d => {
    (d.lezioni || []).forEach(l => {
      const name = (l.materia || '').trim();
      if (!name) return;
      const key = normalizeSubjectKey(name);
      if (!map.has(key)) {
        map.set(key, {
          name: name,
          key: key,
          themeClass: getSubjectThemeClass(name),
          color: getSubjectColor(name)
        });
      }
    });
  });
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
}

function toggleSubjectFilterAccordion(open) {
  if (!elements.drawerFilterAccordion) return;
  const shouldOpen = typeof open === 'boolean' ? open : elements.drawerFilterAccordion.classList.contains('hidden');
  if (shouldOpen) {
    renderSubjectFilterDropdown();
    elements.drawerFilterAccordion.classList.remove('hidden');
    if (elements.navItemFilterSubject) {
      elements.navItemFilterSubject.classList.add('accordion-expanded');
    }
  } else {
    elements.drawerFilterAccordion.classList.add('hidden');
    if (elements.navItemFilterSubject) {
      elements.navItemFilterSubject.classList.remove('accordion-expanded');
    }
  }
}

function renderSubjectFilterDropdown() {
  if (!elements.filterSubjectsList) return;
  elements.filterSubjectsList.innerHTML = '';

  const subjects = getDistinctTimetableSubjects();
  if (subjects.length === 0) {
    elements.filterSubjectsList.innerHTML = '<div style="padding: 10px; color: var(--text-dim); font-size: 0.8rem; text-align: center;">Nessuna materia trovata</div>';
    return;
  }

  // Opzione predefinita: Tutte le materie
  const allBtn = document.createElement('button');
  allBtn.className = `subject-filter-item ${!state.selectedSubjectFilter ? 'active' : ''}`;
  allBtn.innerHTML = `
    <span class="filter-subject-color-dot" style="background-color: var(--live-blue);"></span>
    <span style="flex:1;">Tutte le materie (Mostra tutte)</span>
    ${!state.selectedSubjectFilter ? '<span style="color:var(--live-line-color);font-size:0.85rem;">✓</span>' : ''}
  `;
  allBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    selectSubjectFilter(null);
    toggleSubjectFilterAccordion(false);
    toggleDrawer(false);
  });
  elements.filterSubjectsList.appendChild(allBtn);

  // Elenco materie con pallino colorato coordinato
  subjects.forEach(sub => {
    const btn = document.createElement('button');
    const isSelected = state.selectedSubjectFilter && isSameSubject(state.selectedSubjectFilter, sub.name);
    btn.className = `subject-filter-item ${isSelected ? 'active' : ''}`;
    const dotBg = sub.color?.bg || '#94A3B8';
    btn.innerHTML = `
      <span class="filter-subject-color-dot" style="background-color: ${dotBg};"></span>
      <span style="flex:1;">${escapeHtml(sub.name)}</span>
      ${isSelected ? '<span style="color:var(--live-line-color);font-size:0.85rem;">✓</span>' : ''}
    `;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      selectSubjectFilter(sub.name);
      // Passa automaticamente alla vista settimanale per visualizzare la materia evidenziata
      applyView('weekly');
      render();
      toggleSubjectFilterAccordion(false);
      toggleDrawer(false);
    });
    elements.filterSubjectsList.appendChild(btn);
  });
}

function selectSubjectFilter(subjectName) {
  state.selectedSubjectFilter = subjectName ? subjectName.trim() : null;

  // 1. Aggiorna etichetta nel Drawer Menu
  if (elements.drawerFilterSubTag) {
    elements.drawerFilterSubTag.textContent = state.selectedSubjectFilter || 'Tutte';
  }

  // 2. Applica stili visivi alle card ed aggiorna indicatore pill flottante
  applySubjectHighlightClasses();

  // 3. Aggiorna stato selezionato nella lista dell'accordion nel drawer
  renderSubjectFilterDropdown();
}

function applySubjectHighlightClasses() {
  const filter = state.selectedSubjectFilter;
  const isWeekly = state.currentView === 'weekly';

  // Aggiorna indicatore pill flottante (visibile solo ed esclusivamente in vista settimanale con filtro attivo)
  if (elements.activeFilterIndicator) {
    if (filter && isWeekly) {
      elements.activeFilterIndicator.classList.remove('hidden');
      if (elements.activeFilterText) {
        elements.activeFilterText.textContent = `Evidenziata: ${filter}`;
      }
      if (elements.activeFilterDot) {
        const col = getSubjectColor(filter);
        elements.activeFilterDot.style.backgroundColor = col?.bg || 'var(--live-line-color)';
      }
    } else {
      elements.activeFilterIndicator.classList.add('hidden');
    }
  }

  // Vista Settimanale: evidenzia la materia selezionata e oscura le altre
  const gridCells = document.querySelectorAll('.grid-cell-lesson');
  gridCells.forEach(cell => {
    const cardSubject = cell.getAttribute('data-subject') || '';
    if (!filter) {
      cell.classList.remove('subject-highlighted', 'subject-dimmed');
    } else if (isSameSubject(cardSubject, filter)) {
      cell.classList.add('subject-highlighted');
      cell.classList.remove('subject-dimmed');
    } else {
      cell.classList.add('subject-dimmed');
      cell.classList.remove('subject-highlighted');
    }
  });

  // Vista Giornaliera: sempre pulita, nessuna classe di attenuazione (il filtro si applica solo alla vista settimanale)
  const dailyCards = document.querySelectorAll('.daily-timeline-grid .lesson-card');
  dailyCards.forEach(card => {
    card.classList.remove('subject-highlighted', 'subject-dimmed');
  });
}

/**
 * Gestione scorrimento pagina per nascondere l'header e mostrare lo switcher flottante compatto
 */
function initHeaderScrollCollapse() {
  let lastScrollY = 0;
  const threshold = 35;

  const handleScroll = () => {
    const currentScrollY = window.scrollY || document.documentElement.scrollTop || 0;
    const isMobile = window.innerWidth <= 650;

    if (!isMobile) {
      if (elements.appHeader) elements.appHeader.classList.remove('header-hidden');
      if (elements.floatingViewSwitch) elements.floatingViewSwitch.classList.add('hidden');
      return;
    }

    if (currentScrollY > threshold && currentScrollY > lastScrollY) {
      // Scorrimento verso il basso: nascondi l'header e mostra lo switcher flottante a destra
      if (elements.appHeader) elements.appHeader.classList.add('header-hidden');
      if (elements.floatingViewSwitch) elements.floatingViewSwitch.classList.remove('hidden');
      toggleSubjectFilterAccordion(false);
    } else if (currentScrollY < lastScrollY || currentScrollY <= 15) {
      // Scorrimento verso l'alto o arrivo in cima: ripristina l'header
      if (elements.appHeader) elements.appHeader.classList.remove('header-hidden');
      if (elements.floatingViewSwitch && currentScrollY <= 15) {
        elements.floatingViewSwitch.classList.add('hidden');
      }
    }

    lastScrollY = Math.max(0, currentScrollY);
  };

  window.addEventListener('scroll', handleScroll, { passive: true });
}

/**
 * Controllo automatico in background di nuovi aggiornamenti orario da timetable.json
 */
let isCheckingUpdate = false;
let lastAutoCheckTime = Date.now();

async function checkForTimetableUpdates(silent = true) {
  if (isCheckingUpdate || isSyncing) return;

  const activeId = getActiveTimetableId() || VOLTA_PRESET_ID;
  const activeItem = getTimetableById(activeId);
  const isPresetActive = activeId === VOLTA_PRESET_ID || activeItem?.type === 'preset';
  if (!isPresetActive) return;

  isCheckingUpdate = true;

  try {
    const res = await fetch(`data/timetable.json?_t=${Date.now()}`, { cache: 'no-store' });
    if (res.ok) {
      const freshData = await res.json();
      if (freshData && Array.isArray(freshData.giorni) && freshData.giorni.length > 0) {
        const sameClass = !state.timetable?.classe || !freshData.classe ||
          state.timetable.classe.trim().toLowerCase() === freshData.classe.trim().toLowerCase();

        if (sameClass && isServerTimetableNewer(freshData, state.timetable)) {
          const freshDecorrenza = freshData.data_decorrenza || '';
          const freshUpdated = freshData.data_aggiornamento || '';
          const contentChanged = !state.timetable ||
            computeTimetableContentSignature(freshData) !== computeTimetableContentSignature(state.timetable);

          console.log(`[AUTO-SYNC] Rilevato nuovo orario (${freshDecorrenza || freshUpdated})! Aggiornamento automatico in corso...`);
          state.timetable = normalizeTimetableMultiHourSlots(freshData);
          localStorage.setItem('cached_timetable', JSON.stringify(state.timetable));
          localStorage.setItem('orario_scuola_last_sync_timestamp', new Date().toISOString());

          if (activeItem) {
            activeItem.data = state.timetable;
            activeItem.lastUpdated = freshDecorrenza || freshUpdated || new Date().toLocaleDateString('it-IT');
            saveOrUpdateTimetable(activeItem, true);
          }

          if ('caches' in window) {
            caches.open('smart-timetable-v64').then(cache => {
              const resp = new Response(JSON.stringify(state.timetable), {
                headers: { 'Content-Type': 'application/json' }
              });
              cache.put('/data/timetable.json', resp).catch(() => {});
            }).catch(() => {});
          }

          render();
          renderSubjectFilterDropdown();
          updateDrawerSyncStatus();

          if (contentChanged) {
            // Feedback visivo immediato elegante (showSyncBanner gestisce la chiusura automatica)
            const subtitleMsg = freshDecorrenza ? `In vigore ${freshDecorrenza}` : 'Versione recente';
            showSyncBanner('success', 'Orario aggiornato automaticamente!', subtitleMsg);
            sendLocalNotification('Orario scolastico aggiornato', `${state.currentClass}: ${subtitleMsg}`, 'orarioscuola-update');
          }
        }
      }
    }
  } catch (err) {
    console.warn('[AUTO-SYNC] Controllo orario:', err.message);
  } finally {
    isCheckingUpdate = false;
  }
}

/**
 * Ciclo di aggiornamento temporale real-time
 */
let tickTimerId = null;

function startLiveTimer() {
  if (!tickTimerId) {
    tick();
    tickTimerId = setInterval(tick, 5000);
  }
}

function stopLiveTimer() {
  if (tickTimerId) {
    clearInterval(tickTimerId);
    tickTimerId = null;
  }
}

// Sospensione intelligente del timer a schermo spento / app in background (risparmio batteria AMOLED)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    startLiveTimer();
    checkForTimetableUpdates(true);
  } else {
    stopLiveTimer();
  }
});

window.addEventListener('focus', () => {
  checkForTimetableUpdates(true);
});

function tick() {
  if (!state.timetable) return;

  const now = getCurrentDate();

  // Controllo scatto di mezzanotte: aggiorna automaticamente la schermata se scatta il nuovo giorno
  const todayStr = now.toDateString();
  if (state.lastCalendarDay && state.lastCalendarDay !== todayStr && !state.simulatedTime) {
    state.lastCalendarDay = todayStr;
    state.selectedDay = getSmartDefaultDay(state.timetable.giorni, now);
    render();
  }

  // Controllo orario automatico periodico in background (ogni 15 min)
  if (Date.now() - lastAutoCheckTime > 15 * 60 * 1000) {
    lastAutoCheckTime = Date.now();
    checkForTimetableUpdates(true);
  }

  // Notifiche locali su cambio ora / ricreazione quando abilitate dall'utente
  if (state.notificationsEnabled && !state.simulatedTime) {
    try {
      const widgetState = computeClientWidgetState(state.timetable, now);
      if (widgetState.status === 'IN_CLASS' || widgetState.status === 'BREAK') {
        const slotKey = `${todayStr}:${widgetState.status}:${widgetState.title}:${widgetState.room}`;
        if (state.lastNotifiedSlotKey !== null && state.lastNotifiedSlotKey !== slotKey) {
          const notifTitle = widgetState.status === 'BREAK' ? widgetState.badge : `${widgetState.title}${widgetState.room ? ' • ' + widgetState.room : ''}`;
          const notifBody = widgetState.subtitle || widgetState.time_left || 'Nuovo blocco orario';
          sendLocalNotification(notifTitle, notifBody, 'orarioscuola-slot');
        }
        state.lastNotifiedSlotKey = slotKey;
      }
    } catch (_) {}
  }

  if (state.currentView === 'daily') {
    updateTimelineCursor(elements.timelineContainer, now);
  } else {
    updateWeeklyLiveCursor(elements.weeklyGridContainer, now);
  }
}

/**
 * Configurazione Event Listeners
 */
function setupEventListeners() {
  // Switch vista Giorno / Settimana
  elements.btnViewDaily.addEventListener('click', () => {
    state.lastScheduleView = 'daily';
    try { localStorage.setItem('orario_preferred_view', 'daily'); } catch (_) {}
    applyView('daily');
    render();
  });

  elements.btnViewWeekly.addEventListener('click', () => {
    state.lastScheduleView = 'weekly';
    try { localStorage.setItem('orario_preferred_view', 'weekly'); } catch (_) {}
    applyView('weekly');
    render();
  });

  // Funzioni unificate navigazione giorno con transizione e feedback
  function goToNextDay(source = 'button') {
    const idx = DAY_ORDER.findIndex(d => areDaysEqual(d, state.selectedDay));
    const safeIdx = idx !== -1 ? idx : 0;
    const nextIdx = (safeIdx + 1) % DAY_ORDER.length;
    state.selectedDay = DAY_ORDER[nextIdx];
    render();
    triggerDayTransitionAnimation('next');
    if (source === 'swipe' && navigator.vibrate) {
      try { navigator.vibrate(12); } catch (_) {}
    }
  }

  function goToPrevDay(source = 'button') {
    const idx = DAY_ORDER.findIndex(d => areDaysEqual(d, state.selectedDay));
    const safeIdx = idx !== -1 ? idx : 0;
    const nextIdx = (safeIdx - 1 + DAY_ORDER.length) % DAY_ORDER.length;
    state.selectedDay = DAY_ORDER[nextIdx];
    render();
    triggerDayTransitionAnimation('prev');
    if (source === 'swipe' && navigator.vibrate) {
      try { navigator.vibrate(12); } catch (_) {}
    }
  }

  function triggerDayTransitionAnimation(direction) {
    const titleEl = elements.dailyDateTitle;
    const listEl = elements.lessonsList;
    const animClass = direction === 'next' ? 'day-anim-next' : 'day-anim-prev';

    [titleEl, listEl].forEach((el) => {
      if (!el) return;
      el.classList.remove('day-anim-next', 'day-anim-prev');
      // Doppio rAF: azzera il forced reflow sincrono e assicura 120 FPS stabili
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          el.classList.add(animClass);
        });
      });
    });
  }

  // Navigazione giorno precedente / successivo via frecce
  elements.btnPrevDay.addEventListener('click', () => goToPrevDay('button'));
  elements.btnNextDay.addEventListener('click', () => goToNextDay('button'));

  // Navigazione chip giorni
  elements.daysNav.addEventListener('click', (e) => {
    const chip = e.target.closest('.day-chip');
    if (!chip) return;
    const targetDay = chip.getAttribute('data-day');
    if (targetDay && !areDaysEqual(targetDay, state.selectedDay)) {
      const curIdx = DAY_ORDER.findIndex(d => areDaysEqual(d, state.selectedDay));
      const targetIdx = DAY_ORDER.findIndex(d => areDaysEqual(d, targetDay));
      state.selectedDay = canonicalizeDayName(targetDay);
      render();
      triggerDayTransitionAnimation(targetIdx > curIdx ? 'next' : 'prev');
    }
  });

  /**
   * Gestione gesture di swipe per il cambio giorno nella vista giornaliera.
   * 
   * Ergonomia ottimizzata per Samsung One UI / Galaxy S24:
   * 1. I primi 20px dei bordi laterali sono riservati al gesto di sistema Android "Indietro".
   * 2. Lo swipe funziona in modo fluido su tutta la superficie (header, chip o timeline)
   *    purché il movimento sia marcatamente orizzontale, evitando conflitti con lo scroll verticale.
   */
  function initDaySwipeNavigation() {
    const viewDaily = elements.viewDaily || document.getElementById('view-daily');
    if (!viewDaily) return;

    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let isSwiping = false;

    const SYSTEM_BACK_MARGIN_PX = 20;

    viewDaily.addEventListener('touchstart', (e) => {
      if (state.currentView !== 'daily' || e.touches.length !== 1) {
        isSwiping = false;
        return;
      }

      if (elements.sidebarDrawer?.classList.contains('open') || 
          elements.modalSettings?.classList.contains('open') ||
          elements.modalWidget?.classList.contains('open')) {
        isSwiping = false;
        return;
      }

      const touch = e.touches[0];
      const screenWidth = window.innerWidth || document.documentElement.clientWidth;

      // Se il tocco è sui bordi estremi, non interferire con la gesture nativa di sistema
      if (touch.clientX < SYSTEM_BACK_MARGIN_PX || touch.clientX > (screenWidth - SYSTEM_BACK_MARGIN_PX)) {
        isSwiping = false;
        return;
      }

      startX = touch.clientX;
      startY = touch.clientY;
      startTime = performance.now();
      isSwiping = true;
    }, { passive: true });

    viewDaily.addEventListener('touchmove', (e) => {
      if (!isSwiping || e.touches.length !== 1) return;

      const touch = e.touches[0];
      const diffX = touch.clientX - startX;
      const diffY = touch.clientY - startY;

      // Se l'utente sta chiaramente effettuando uno scroll verticale della timeline, disattiva lo swipe
      if (Math.abs(diffY) > 20 && Math.abs(diffY) > Math.abs(diffX) * 0.9) {
        isSwiping = false;
      }
    }, { passive: true });

    viewDaily.addEventListener('touchend', (e) => {
      if (!isSwiping) return;
      isSwiping = false;

      const touch = e.changedTouches ? e.changedTouches[0] : null;
      if (!touch) return;

      const diffX = touch.clientX - startX;
      const diffY = touch.clientY - startY;
      const elapsed = performance.now() - startTime;

      if (elapsed > 600) return;

      const minDistance = 45;
      const isHorizontal = Math.abs(diffX) > Math.abs(diffY) * 1.35;

      if (isHorizontal && Math.abs(diffX) >= minDistance) {
        if (diffX < 0) {
          goToNextDay('swipe');
        } else {
          goToPrevDay('swipe');
        }
      }
    }, { passive: true });

    viewDaily.addEventListener('touchcancel', () => {
      isSwiping = false;
    }, { passive: true });
  }

  // Inizializza swipe gesture intelligente per cambio giorno
  initDaySwipeNavigation();

  // Drawer Apertura e Chiusura
  elements.btnOpenDrawer.addEventListener('click', () => toggleDrawer(true));
  elements.btnCloseDrawer.addEventListener('click', () => toggleDrawer(false));
  elements.drawerOverlay.addEventListener('click', () => toggleDrawer(false));

  // Voci Drawer
  elements.navItemSchedule.addEventListener('click', () => {
    toggleDrawer(false);
    returnToScheduleView();
  });
  elements.navItemChangeClass.addEventListener('click', () => {
    toggleDrawer(false);
    openChangeScheduleView('image');
  });
  if (elements.navItemOriginalSchedule) {
    elements.navItemOriginalSchedule.addEventListener('click', () => {
      toggleDrawer(false);
      openOriginalScheduleView();
    });
  }

  // Selettore Orario / Elenco a Capsula in drawer-top
  if (elements.classSelect) {
    elements.classSelect.addEventListener('change', async (e) => {
      const selectedVal = e.target.value;
      if (selectedVal === '__new__') {
        toggleDrawer(false);
        openChangeScheduleView('image');
        elements.classSelect.value = getActiveTimetableId();
        return;
      }

      if (selectedVal && selectedVal !== getActiveTimetableId()) {
        toggleDrawer(false);
        await loadTimetableById(selectedVal);
      }
    });
  }

  // Tasto Torna all'orario dalla schermata Cambia Orario
  if (elements.btnBackToSchedule) {
    elements.btnBackToSchedule.addEventListener('click', () => {
      returnToScheduleView();
    });
  }

  // Tasto Torna all'orario dalla schermata Orario Originale
  if (elements.btnBackFromOriginal) {
    elements.btnBackFromOriginal.addEventListener('click', () => {
      returnToScheduleView();
    });
  }

  // Pulsante Ricarica Iframe Orario Originale
  if (elements.btnReloadOriginalIframe && elements.iframeOriginalSchedule) {
    elements.btnReloadOriginalIframe.addEventListener('click', () => {
      const targetClass = state.currentClass || (state.timetable && state.timetable.classe) || '4 BINF';
      elements.iframeOriginalSchedule.src = `/orario-originale/?classe=${encodeURIComponent(targetClass)}&_t=${Date.now()}`;
    });
  }

  // Switch modalità Cambia Orario (4 Bottoni)
  if (elements.changeModePills) {
    elements.changeModePills.forEach(pill => {
      pill.addEventListener('click', () => {
        const tab = pill.getAttribute('data-tab');
        setChangeScheduleTab(tab);
      });
    });
  }



  // Ricerca testuale classi Volta
  if (elements.inputSearchVoltaClasses) {
    elements.inputSearchVoltaClasses.addEventListener('input', (e) => {
      state.voltaSearchQuery = e.target.value;
      if (elements.btnClearVoltaSearch) {
        elements.btnClearVoltaSearch.classList.toggle('hidden', !state.voltaSearchQuery);
      }
      renderVoltaClassesGrid();
    });
  }

  if (elements.btnClearVoltaSearch) {
    elements.btnClearVoltaSearch.addEventListener('click', () => {
      state.voltaSearchQuery = '';
      if (elements.inputSearchVoltaClasses) elements.inputSearchVoltaClasses.value = '';
      elements.btnClearVoltaSearch.classList.add('hidden');
      renderVoltaClassesGrid();
    });
  }

  // Filtri per anno classi Volta
  if (elements.catalogYearFilters) {
    elements.catalogYearFilters.forEach(btn => {
      btn.addEventListener('click', () => {
        elements.catalogYearFilters.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.voltaFilterYear = btn.getAttribute('data-year') || 'all';
        renderVoltaClassesGrid();
      });
    });
  }

  // Funzione unificata di estrazione Gemini per PDF, Immagini e URL
  async function performExtraction({ imageBase64, mimeType, imageUrl, targetClass, type, sourceUrl }) {
    try {
      if (elements.extractionLoading) elements.extractionLoading.classList.remove('hidden');
      if (elements.extractionError) elements.extractionError.classList.add('hidden');

      const bodyPayload = {
        targetClass: targetClass || 'Mio Orario'
      };
      if (imageBase64) {
        bodyPayload.imageBase64 = imageBase64;
        bodyPayload.mimeType = mimeType || 'image/png';
      }
      if (imageUrl) {
        bodyPayload.imageUrl = imageUrl;
      }

      const res = await fetch('/api/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload)
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || json.details || 'Estrazione fallita');
      }

      const extracted = json.timetable;
      const customItem = {
        id: (type || 'custom') + '_' + Date.now(),
        name: extracted.classe || targetClass || 'Mio Orario',
        school: extracted.istituto || (type === 'custom_pdf' ? 'Orario PDF' : 'Orario Personale'),
        type: type || 'custom_upload',
        isFavorite: true,
        sourceUrl: sourceUrl || null,
        lastUpdated: extracted.data_aggiornamento || new Date().toLocaleDateString('it-IT'),
        data: extracted
      };

      saveOrUpdateTimetable(customItem, true);
      closeTimetableModal();
      await loadTimetableById(customItem.id);
    } catch (err) {
      console.error('[EXTRACTION ERROR]', err);
      if (elements.extractionError) {
        elements.extractionError.classList.remove('hidden');
        if (elements.extractionErrorMsg) {
          elements.extractionErrorMsg.textContent = 'Errore estrazione: ' + err.message;
        }
      }
    } finally {
      if (elements.extractionLoading) elements.extractionLoading.classList.add('hidden');
    }
  }

  // Tab 2: Carica da PDF con Scansione e Selezione Classi
  let selectedPdfBase64 = null;
  let discoveredPdfClasses = [];
  let selectedPdfClassesSet = new Set();
  let pdfSchoolName = '';

  function renderDiscoveredPdfClasses(filterQuery = '') {
    if (!elements.pdfClassesGrid) return;
    elements.pdfClassesGrid.innerHTML = '';

    const query = filterQuery.toLowerCase().trim();
    const filtered = discoveredPdfClasses.filter(c => !query || c.toLowerCase().includes(query));

    if (elements.pdfClassesCount) {
      elements.pdfClassesCount.textContent = `${discoveredPdfClasses.length} ${discoveredPdfClasses.length === 1 ? 'classe' : 'classi'}`;
    }

    if (filtered.length === 0) {
      const emptyNotice = document.createElement('div');
      emptyNotice.style.cssText = 'color: var(--text-dim); font-size: 0.8rem; padding: 14px; grid-column: 1 / -1; text-align: center;';
      emptyNotice.textContent = query ? 'Nessuna classe corrispondente alla ricerca' : 'Nessuna classe rilevata nel documento';
      elements.pdfClassesGrid.appendChild(emptyNotice);
      updatePdfExtractButtonState();
      return;
    }

    filtered.forEach(className => {
      const chip = document.createElement('div');
      const isSelected = selectedPdfClassesSet.has(className);
      chip.className = `pdf-class-chip ${isSelected ? 'selected' : ''}`;
      
      const nameSpan = document.createElement('span');
      nameSpan.className = 'pdf-class-name';
      nameSpan.textContent = className;

      const checkSpan = document.createElement('span');
      checkSpan.className = 'pdf-class-check';
      checkSpan.textContent = isSelected ? '✓' : '';

      chip.appendChild(nameSpan);
      chip.appendChild(checkSpan);

      chip.addEventListener('click', () => {
        if (selectedPdfClassesSet.has(className)) {
          selectedPdfClassesSet.delete(className);
        } else {
          selectedPdfClassesSet.add(className);
        }
        renderDiscoveredPdfClasses(elements.inputFilterPdfClasses ? elements.inputFilterPdfClasses.value : '');
      });

      elements.pdfClassesGrid.appendChild(chip);
    });

    updatePdfExtractButtonState();
  }

  function updatePdfExtractButtonState() {
    if (!elements.btnExtractSelectedPdfClasses) return;
    const count = selectedPdfClassesSet.size;
    elements.btnExtractSelectedPdfClasses.disabled = count === 0;
    if (count === 0) {
      elements.btnExtractSelectedPdfClasses.innerHTML = '<span>Seleziona almeno una classe</span>';
    } else if (count === 1) {
      const singleClass = Array.from(selectedPdfClassesSet)[0];
      elements.btnExtractSelectedPdfClasses.innerHTML = `<span>Estrai Orario per <strong>${escapeHtml(singleClass)}</strong></span>`;
    } else {
      elements.btnExtractSelectedPdfClasses.innerHTML = `<span>Estrai Orario per <strong>${count} Classi Selezionate</strong></span>`;
    }
  }

  if (elements.inputTimetablePdf) {
    elements.inputTimetablePdf.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;

      if (elements.pdfDropzoneText) {
        elements.pdfDropzoneText.textContent = `PDF selezionato: ${file.name} (${(file.size / 1024).toFixed(0)} KB)`;
      }
      if (elements.btnScanPdfClasses) {
        elements.btnScanPdfClasses.disabled = false;
        elements.btnScanPdfClasses.classList.remove('hidden');
      }

      // Reset eventuale scansione precedente su cambio file
      discoveredPdfClasses = [];
      selectedPdfClassesSet.clear();
      if (elements.pdfClassesDiscoveryContainer) {
        elements.pdfClassesDiscoveryContainer.classList.add('hidden');
      }

      const reader = new FileReader();
      reader.onload = () => {
        selectedPdfBase64 = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  if (elements.pdfDropzone) {
    ['dragenter', 'dragover'].forEach(eventName => {
      elements.pdfDropzone.addEventListener(eventName, (e) => {
        e.preventDefault();
        elements.pdfDropzone.classList.add('dragover');
      });
    });
    ['dragleave', 'drop'].forEach(eventName => {
      elements.pdfDropzone.addEventListener(eventName, (e) => {
        e.preventDefault();
        elements.pdfDropzone.classList.remove('dragover');
      });
    });
    elements.pdfDropzone.addEventListener('drop', (e) => {
      const file = e.dataTransfer.files[0];
      if (file && elements.inputTimetablePdf) {
        elements.inputTimetablePdf.files = e.dataTransfer.files;
        elements.inputTimetablePdf.dispatchEvent(new Event('change'));
      }
    });
  }

  // Scansione e Rilevamento Classi nel PDF tramite Gemini
  if (elements.btnScanPdfClasses) {
    elements.btnScanPdfClasses.addEventListener('click', async () => {
      if (!selectedPdfBase64) {
        alert('Seleziona prima un documento PDF.');
        return;
      }

      try {
        if (elements.extractionLoading) {
          elements.extractionLoading.classList.remove('hidden');
          const title = elements.extractionLoading.querySelector('.loading-title');
          const sub = elements.extractionLoading.querySelector('.loading-sub');
          if (title) title.textContent = 'Scansione PDF in corso...';
          if (sub) sub.textContent = 'Gemini sta rilevando tutte le classi presenti nel documento';
        }

        const res = await fetch('/api/extract', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: selectedPdfBase64,
            mimeType: 'application/pdf',
            mode: 'list_classes'
          })
        });

        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json.error || json.details || 'Impossibile rilevare le classi dal PDF');
        }

        discoveredPdfClasses = Array.isArray(json.classes) ? json.classes : [];
        pdfSchoolName = json.school || 'Istituto Scolastico';
        selectedPdfClassesSet.clear();

        if (discoveredPdfClasses.length === 0) {
          alert('Nessuna classe rilevata automaticamente. Inserire una classe generica.');
          discoveredPdfClasses = ['Classe'];
        }

        // Seleziona la prima classe per agevolare l'utente
        selectedPdfClassesSet.add(discoveredPdfClasses[0]);

        if (elements.pdfClassesDiscoveryContainer) {
          elements.pdfClassesDiscoveryContainer.classList.remove('hidden');
        }

        renderDiscoveredPdfClasses();

        // Scroll morbido verso la sezione delle classi trovate
        if (elements.pdfClassesDiscoveryContainer) {
          elements.pdfClassesDiscoveryContainer.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }

      } catch (err) {
        console.error('[PDF DISCOVERY ERROR]', err);
        alert('Errore durante la scansione delle classi: ' + err.message);
      } finally {
        if (elements.extractionLoading) elements.extractionLoading.classList.add('hidden');
      }
    });
  }

  // Filtro ricerca classi
  if (elements.inputFilterPdfClasses) {
    elements.inputFilterPdfClasses.addEventListener('input', (e) => {
      renderDiscoveredPdfClasses(e.target.value);
    });
  }

  // Seleziona tutte le classi
  if (elements.btnSelectAllPdfClasses) {
    elements.btnSelectAllPdfClasses.addEventListener('click', () => {
      discoveredPdfClasses.forEach(c => selectedPdfClassesSet.add(c));
      renderDiscoveredPdfClasses(elements.inputFilterPdfClasses ? elements.inputFilterPdfClasses.value : '');
    });
  }

  // Deseleziona tutte le classi
  if (elements.btnDeselectAllPdfClasses) {
    elements.btnDeselectAllPdfClasses.addEventListener('click', () => {
      selectedPdfClassesSet.clear();
      renderDiscoveredPdfClasses(elements.inputFilterPdfClasses ? elements.inputFilterPdfClasses.value : '');
    });
  }

  // Estrazione mirata per ciascuna classe selezionata
  if (elements.btnExtractSelectedPdfClasses) {
    elements.btnExtractSelectedPdfClasses.addEventListener('click', async () => {
      const selectedClasses = Array.from(selectedPdfClassesSet);
      if (selectedClasses.length === 0) {
        alert('Seleziona almeno una classe da estrarre.');
        return;
      }

      if (!selectedPdfBase64) {
        alert('Documento PDF non disponibile. Ricarica il file.');
        return;
      }

      elements.btnExtractSelectedPdfClasses.disabled = true;
      if (elements.pdfBatchProgressBox) {
        elements.pdfBatchProgressBox.classList.remove('hidden');
      }

      let lastImportedId = null;
      const total = selectedClasses.length;

      try {
        for (let i = 0; i < total; i++) {
          const targetClass = selectedClasses[i];
          const progressPercent = Math.round(((i) / total) * 100);

          if (elements.pdfBatchProgressBar) {
            elements.pdfBatchProgressBar.style.width = `${progressPercent}%`;
          }
          if (elements.pdfBatchProgressText) {
            elements.pdfBatchProgressText.textContent = `Estrazione classe ${i + 1} di ${total}: ${targetClass}...`;
          }

          const res = await fetch('/api/extract', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              imageBase64: selectedPdfBase64,
              mimeType: 'application/pdf',
              targetClass: targetClass
            })
          });

          const json = await res.json();
          if (!res.ok || !json.success) {
            console.warn(`[BATCH EXTRACT WARN] Estrazione fallita per ${targetClass}:`, json.error);
            continue;
          }

          const extracted = json.timetable;
          const customItem = {
            id: 'pdf_' + targetClass.replace(/[^a-zA-Z0-9]/g, '_').toLowerCase() + '_' + Date.now(),
            name: extracted.classe || targetClass,
            school: extracted.istituto || pdfSchoolName || 'Orario PDF',
            type: 'custom_pdf',
            isFavorite: false,
            sourceUrl: null,
            lastUpdated: extracted.data_aggiornamento || new Date().toLocaleDateString('it-IT'),
            data: extracted
          };

          saveOrUpdateTimetable(customItem, true);
          lastImportedId = customItem.id;
        }

        if (elements.pdfBatchProgressBar) {
          elements.pdfBatchProgressBar.style.width = '100%';
        }
        if (elements.pdfBatchProgressText) {
          elements.pdfBatchProgressText.textContent = `Completato! ${total} ${total === 1 ? 'classe importata' : 'classi importate'}.`;
        }

        renderSavedTimetablesList();

        if (lastImportedId) {
          closeTimetableModal();
          await loadTimetableById(lastImportedId);
        } else {
          alert('Impossibile estrarre gli orari delle classi selezionate.');
        }

      } catch (err) {
        console.error('[BATCH EXTRACT ERROR]', err);
        alert('Errore durante l\'estrazione: ' + err.message);
      } finally {
        elements.btnExtractSelectedPdfClasses.disabled = false;
        if (elements.pdfBatchProgressBox) {
          setTimeout(() => {
            elements.pdfBatchProgressBox.classList.add('hidden');
          }, 2000);
        }
      }
    });
  }

  // Tab 3: Carica da Immagine
  let selectedImgBase64 = null;
  let selectedImgMime = 'image/png';
  if (elements.inputTimetableImage) {
    elements.inputTimetableImage.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;

      if (elements.imageDropzoneText) {
        elements.imageDropzoneText.textContent = `Immagine selezionata: ${file.name} (${(file.size / 1024).toFixed(0)} KB)`;
      }
      if (elements.btnExtractFromImage) {
        elements.btnExtractFromImage.disabled = false;
      }

      selectedImgMime = file.type || 'image/png';
      const reader = new FileReader();
      reader.onload = () => {
        selectedImgBase64 = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  if (elements.imageDropzone) {
    ['dragenter', 'dragover'].forEach(eventName => {
      elements.imageDropzone.addEventListener(eventName, (e) => {
        e.preventDefault();
        elements.imageDropzone.classList.add('dragover');
      });
    });
    ['dragleave', 'drop'].forEach(eventName => {
      elements.imageDropzone.addEventListener(eventName, (e) => {
        e.preventDefault();
        elements.imageDropzone.classList.remove('dragover');
      });
    });
    elements.imageDropzone.addEventListener('drop', (e) => {
      const file = e.dataTransfer.files[0];
      if (file && elements.inputTimetableImage) {
        elements.inputTimetableImage.files = e.dataTransfer.files;
        elements.inputTimetableImage.dispatchEvent(new Event('change'));
      }
    });
  }

  if (elements.btnExtractFromImage) {
    elements.btnExtractFromImage.addEventListener('click', async () => {
      if (!selectedImgBase64) {
        alert('Seleziona prima una foto o screenshot.');
        return;
      }
      const className = elements.inputImageClassname?.value.trim() || 'Orario Immagine';
      await performExtraction({
        imageBase64: selectedImgBase64,
        mimeType: selectedImgMime,
        targetClass: className,
        type: 'custom_image'
      });
    });
  }

  // Tab 4: Carica da URL
  if (elements.btnExtractFromUrl) {
    elements.btnExtractFromUrl.addEventListener('click', async () => {
      const url = elements.inputTimetableUrl?.value.trim();
      const className = elements.inputUrlClassname?.value.trim() || 'Orario URL';

      if (!url) {
        alert('Inserisci l\'URL dell\'immagine o del PDF dell\'orario');
        return;
      }

      await performExtraction({
        imageUrl: url,
        targetClass: className,
        type: 'custom_url',
        sourceUrl: url
      });
    });
  }

  // Apertura Modale Tutorial Widget dal Drawer
  if (elements.navItemWidget) {
    elements.navItemWidget.addEventListener('click', () => {
      toggleDrawer(false);
      openWidgetTutorialModal();
    });
  }

  // Chiusura Modale Tutorial Widget
  if (elements.btnCloseModalWidget) {
    elements.btnCloseModalWidget.addEventListener('click', () => {
      closeWidgetTutorialModal();
    });
  }

  if (elements.modalWidget) {
    elements.modalWidget.addEventListener('click', (e) => {
      if (e.target === elements.modalWidget) {
        closeWidgetTutorialModal();
      }
    });
  }

  // Modale Impostazioni & Simulatore dal Drawer
  if (elements.navItemSettings) {
    elements.navItemSettings.addEventListener('click', () => {
      toggleDrawer(false);
      if (elements.modalSettings) elements.modalSettings.classList.add('open');
    });
  }

  if (elements.btnCloseModalSettings) {
    elements.btnCloseModalSettings.addEventListener('click', () => {
      if (elements.modalSettings) elements.modalSettings.classList.remove('open');
    });
  }

  if (elements.modalSettings) {
    elements.modalSettings.addEventListener('click', (e) => {
      if (e.target === elements.modalSettings) {
        elements.modalSettings.classList.remove('open');
      }
    });
  }

  // Chiusura modali con tasto ESC
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeWidgetTutorialModal();
      if (elements.modalSettings) elements.modalSettings.classList.remove('open');
    }
  });

  // Switch Piattaforma: Android vs iOS Apple
  if (elements.platformTabButtons) {
    elements.platformTabButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const platform = btn.getAttribute('data-platform');
        switchWidgetPlatform(platform);
      });
    });
  }

  // Navigazione Wizard Stepper con Click diretto
  if (elements.stepperAndroid) {
    elements.stepperAndroid.querySelectorAll('.step-indicator').forEach((btn) => {
      btn.addEventListener('click', () => {
        const step = parseInt(btn.getAttribute('data-step'), 10);
        if (!isNaN(step)) setTutorialStep(step);
      });
    });
  }

  if (elements.stepperIos) {
    elements.stepperIos.querySelectorAll('.step-indicator').forEach((btn) => {
      btn.addEventListener('click', () => {
        const step = parseInt(btn.getAttribute('data-step'), 10);
        if (!isNaN(step)) setTutorialStep(step);
      });
    });
  }

  // Navigazione Wizard Tutorial Widget (Prev / Next)
  if (elements.btnTutorialPrev) {
    elements.btnTutorialPrev.addEventListener('click', () => {
      if (currentTutorialStep > 0) setTutorialStep(currentTutorialStep - 1);
    });
  }

  if (elements.btnTutorialNext) {
    elements.btnTutorialNext.addEventListener('click', () => {
      const total = TUTORIAL_PLATFORMS[currentWidgetPlatform].totalSteps;
      if (currentTutorialStep < total - 1) {
        setTutorialStep(currentTutorialStep + 1);
      } else {
        closeWidgetTutorialModal();
      }
    });
  }

  // Copia Formula Completa KWGT (Android)
  if (elements.btnCopyFormulaFull && elements.widgetFormulaFull) {
    elements.btnCopyFormulaFull.addEventListener('click', () => {
      const formulaText = elements.widgetFormulaFull.textContent;
      navigator.clipboard.writeText(formulaText).then(() => {
        elements.btnCopyFormulaFull.textContent = 'Copiato!';
        setTimeout(() => {
          elements.btnCopyFormulaFull.textContent = 'Copia Formula';
        }, 2000);
      });
    });
  }

  // Copia Preset Scalo Aereo KWGT (Android)
  if (elements.btnCopyFormulaFlight && elements.widgetFormulaFlight) {
    elements.btnCopyFormulaFlight.addEventListener('click', () => {
      const formulaText = elements.widgetFormulaFlight.textContent;
      navigator.clipboard.writeText(formulaText).then(() => {
        elements.btnCopyFormulaFlight.textContent = 'Copiato!';
        setTimeout(() => {
          elements.btnCopyFormulaFlight.textContent = 'Copia Preset Volo';
        }, 2000);
      });
    });
  }

  // Copia Formule Singole KWGT (Android)
  elements.btnMiniCopies.forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-target');
      const targetEl = document.getElementById(targetId);
      if (targetEl) {
        navigator.clipboard.writeText(targetEl.textContent).then(() => {
          const orig = btn.textContent;
          btn.textContent = 'Copiato!';
          setTimeout(() => {
            btn.textContent = orig;
          }, 1800);
        });
      }
    });
  });

  // Copia Script Completo Scriptable (iOS Apple)
  if (elements.btnCopyScriptableCode) {
    elements.btnCopyScriptableCode.addEventListener('click', () => {
      const scriptCode = generateScriptableCode(window.location.origin);
      navigator.clipboard.writeText(scriptCode).then(() => {
        const orig = elements.btnCopyScriptableCode.textContent;
        elements.btnCopyScriptableCode.textContent = 'Copiato negli Appunti! ✓';
        setTimeout(() => {
          elements.btnCopyScriptableCode.textContent = orig;
        }, 2200);
      }).catch(err => {
        console.error('Clipboard copy error:', err);
      });
    });
  }

  // Pulsante Sincronizza nel Footer del Drawer
  if (elements.btnSyncNow) {
    elements.btnSyncNow.addEventListener('click', () => {
      toggleDrawer(false);
      triggerSync();
    });
  }

  // Voce "Sincronizza orario" nel Menu del Drawer
  if (elements.navItemSync) {
    elements.navItemSync.addEventListener('click', () => {
      toggleDrawer(false);
      triggerSync();
    });
  }

  // Voce "Notifiche" nel Menu del Drawer
  if (elements.navItemNotifications) {
    elements.navItemNotifications.addEventListener('click', () => {
      handleToggleNotifications();
    });
  }

  // Copia link Widget JSON
  if (elements.btnCopyWidgetUrl && elements.widgetUrlDisplay) {
    elements.btnCopyWidgetUrl.addEventListener('click', () => {
      const textToCopy = elements.widgetUrlDisplay.textContent;
      navigator.clipboard.writeText(textToCopy).then(() => {
        elements.btnCopyWidgetUrl.textContent = 'Copiato!';
        setTimeout(() => {
          elements.btnCopyWidgetUrl.textContent = 'Copia Link';
        }, 2000);
      });
    });
  }

  // Pulsanti Simulatore Orario
  elements.simButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      elements.simButtons.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');

      const simTime = btn.getAttribute('data-sim-time');
      const simDay = btn.getAttribute('data-sim-day');

      if (simTime === 'real') {
        state.simulatedTime = null;
        const now = new Date();
        state.lastCalendarDay = now.toDateString();
        state.selectedDay = getSmartDefaultDay(state.timetable.giorni, now);
      } else {
        const [h, m] = simTime.split(':').map(Number);
        const d = new Date();
        d.setHours(h, m, 0, 0);

        const canonicalSimDay = canonicalizeDayName(simDay);
        const targetDay = getDayOfWeekIndex(canonicalSimDay);
        if (canonicalSimDay && targetDay >= 0) {
          state.selectedDay = canonicalSimDay;
          const currentDay = d.getDay();
          const dayDiff = targetDay - currentDay;
          d.setDate(d.getDate() + dayDiff);
        }
        state.simulatedTime = d;
      }

      elements.modalSettings.classList.remove('open');
      render();
      if (state.currentView === 'daily') {
        autoScrollToActiveLesson(elements.timelineContainer);
      }
    });
  });

  // Switcher Flottante a Destra durante lo Scroll (Giorno vs Settimana)
  if (elements.btnFloatDaily) {
    elements.btnFloatDaily.addEventListener('click', () => {
      state.lastScheduleView = 'daily';
      try { localStorage.setItem('orario_preferred_view', 'daily'); } catch (_) {}
      applyView('daily');
      render();
    });
  }

  if (elements.btnFloatWeekly) {
    elements.btnFloatWeekly.addEventListener('click', () => {
      state.lastScheduleView = 'weekly';
      try { localStorage.setItem('orario_preferred_view', 'weekly'); } catch (_) {}
      applyView('weekly');
      render();
    });
  }

  // Filtro Materia nel Drawer Laterale (solo menu ad hamburger)
  if (elements.navItemFilterSubject) {
    elements.navItemFilterSubject.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleSubjectFilterAccordion();
    });
  }

  if (elements.btnClearSubjectFilter) {
    elements.btnClearSubjectFilter.addEventListener('click', (e) => {
      e.stopPropagation();
      selectSubjectFilter(null);
      toggleSubjectFilterAccordion(false);
      toggleDrawer(false);
    });
  }

  if (elements.btnDismissActiveFilter) {
    elements.btnDismissActiveFilter.addEventListener('click', (e) => {
      e.stopPropagation();
      selectSubjectFilter(null);
    });
  }

  // Inizializza auto-collapse dell'header al scroll su mobile
  initHeaderScrollCollapse();
}


/**
 * Gestione Notifiche Locali (cambio ora & aggiornamenti orario Spaggiari)
 */
function updateNotificationsTag() {
  const notifUnsupported = typeof window === 'undefined' || !('Notification' in window);
  let label = 'Disattive';
  let active = false;

  if (!notifUnsupported) {
    if (Notification.permission === 'denied') {
      label = 'Bloccate';
    } else if (state.notificationsEnabled && Notification.permission === 'granted') {
      label = 'Attive';
      active = true;
    }
  } else if (state.notificationsEnabled) {
    state.notificationsEnabled = false;
    try { localStorage.setItem('orario_notifications_enabled', '0'); } catch (_) {}
  }

  if (elements.drawerNotificationsTag) {
    elements.drawerNotificationsTag.textContent = label;
  }
  if (elements.navItemNotifications) {
    elements.navItemNotifications.setAttribute('aria-pressed', active ? 'true' : 'false');
    if (label === 'Bloccate') {
      elements.navItemNotifications.setAttribute('aria-description', 'Permesso notifiche bloccato dal browser');
    } else {
      elements.navItemNotifications.removeAttribute('aria-description');
    }
  }
}

async function sendLocalNotification(title, body, tag = 'orarioscuola-event') {
  if (!state.notificationsEnabled || !('Notification' in window) || Notification.permission !== 'granted') {
    return;
  }
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          icon: 'icons/icon.svg',
          badge: 'icons/icon.svg',
          tag
        });
        return;
      }
    }
    new Notification(title, { body, icon: 'icons/icon.svg', tag });
  } catch (err) {
    console.warn('[NOTIFICATIONS] Invio notifica non riuscito:', err?.message || err);
  }
}

async function handleToggleNotifications() {
  if (state.notificationsEnabled && 'Notification' in window && Notification.permission === 'granted') {
    state.notificationsEnabled = false;
    state.lastNotifiedSlotKey = null;
    try { localStorage.setItem('orario_notifications_enabled', '0'); } catch (_) {}
    updateNotificationsTag();
    toggleDrawer(false);
    showSyncBanner('success', 'Notifiche disattivate', 'Puoi riattivarle in qualsiasi momento dal menu');
    return;
  }

  if (!('Notification' in window)) {
    state.notificationsEnabled = false;
    updateNotificationsTag();
    toggleDrawer(false);
    showSyncBanner('error', 'Notifiche non supportate', 'Aggiungi la PWA alla schermata Home per abilitarle');
    return;
  }

  if (Notification.permission === 'denied') {
    state.notificationsEnabled = false;
    try { localStorage.setItem('orario_notifications_enabled', '0'); } catch (_) {}
    updateNotificationsTag();
    toggleDrawer(false);
    showSyncBanner('error', 'Permesso notifiche negato', 'Abilita le notifiche dalle impostazioni del browser');
    return;
  }

  try {
    let permission = Notification.permission;
    if (permission === 'default') {
      permission = await Notification.requestPermission();
    }
    if (permission === 'granted') {
      state.notificationsEnabled = true;
      try { localStorage.setItem('orario_notifications_enabled', '1'); } catch (_) {}
      updateNotificationsTag();
      toggleDrawer(false);
      showSyncBanner('success', 'Notifiche attivate!', 'Avvisi per cambio ora e aggiornamenti orario');
      await sendLocalNotification('Notifiche OrarioScuola attive', 'Riceverai avvisi per nuovi orari e cambio ora.', 'orarioscuola-welcome');
    } else {
      state.notificationsEnabled = false;
      try { localStorage.setItem('orario_notifications_enabled', '0'); } catch (_) {}
      updateNotificationsTag();
      toggleDrawer(false);
      showSyncBanner('error', 'Permesso non concesso', 'Concedi l\'accesso alle notifiche per attivarle');
    }
  } catch (err) {
    console.warn('[NOTIFICATIONS] Errore richiesta permesso:', err);
    toggleDrawer(false);
    showSyncBanner('error', 'Errore notifiche', err?.message || 'Impossibile attivare le notifiche');
  }
}

/**
 * Formatta la data e l'ora della sincronizzazione in stile italiano chiaro
 */
function formatItalianSyncDate(dateInput) {
  if (!dateInput) return null;
  const d = typeof dateInput === 'string' || typeof dateInput === 'number' ? new Date(dateInput) : dateInput;
  if (isNaN(d.getTime())) return null;

  const now = new Date();
  const isToday = d.getDate() === now.getDate() &&
                  d.getMonth() === now.getMonth() &&
                  d.getFullYear() === now.getFullYear();

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday = d.getDate() === yesterday.getDate() &&
                      d.getMonth() === yesterday.getMonth() &&
                      d.getFullYear() === yesterday.getFullYear();

  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const timeStr = `${hours}:${minutes}`;

  if (isToday) {
    return `Oggi alle ${timeStr}`;
  }
  if (isYesterday) {
    return `Ieri alle ${timeStr}`;
  }

  const months = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];
  return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}, ${timeStr}`;
}

/**
 * Aggiorna il testo e la data nel footer in basso del menu (drawer)
 */
function updateDrawerSyncStatus() {
  if (!elements.drawerStatusText || !elements.drawerStatusDate) return;

  const storedTimestamp = localStorage.getItem('orario_scuola_last_sync_timestamp');
  if (storedTimestamp) {
    const formatted = formatItalianSyncDate(storedTimestamp);
    if (formatted) {
      elements.drawerStatusText.textContent = 'SINCRONIZZAZIONE AVVENUTA';
      elements.drawerStatusDate.textContent = `- ${formatted}`;
      return;
    }
  }

  if (state.timetable) {
    const status = (state.timetable.stato_orario || 'ORARIO AGGIORNATO').toUpperCase();
    elements.drawerStatusText.textContent = status;
    elements.drawerStatusDate.textContent = `- ${state.timetable.data_aggiornamento || new Date().toLocaleDateString('it-IT')}`.toUpperCase();
  }
}

/**
 * Assicura che l'overlay e la card del banner siano sempre presenti nel DOM
 */
function ensureSyncBannerInDom() {
  let overlay = document.getElementById('sync-banner-overlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'sync-banner-overlay';
    overlay.className = 'sync-banner-overlay hidden';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-live', 'polite');
    overlay.innerHTML = `
      <div id="sync-banner" class="sync-banner is-loading">
        <div class="sync-banner-icon-container" id="sync-banner-icon-box">
          <svg class="sync-spinner-icon" id="sync-banner-spinner" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
            <circle class="sync-spinner-track" cx="12" cy="12" r="9" stroke-opacity="0.25"></circle>
            <path class="sync-spinner-head" d="M12 3a9 9 0 0 1 9 9" stroke-linecap="round"></path>
          </svg>
          <svg class="sync-success-icon" id="sync-banner-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="20 6 9 17 4 12"></polyline>
          </svg>
          <svg class="sync-error-icon" id="sync-banner-error" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="10"></circle>
            <line x1="12" y1="8" x2="12" y2="12"></line>
            <line x1="12" y1="16" x2="12.01" y2="16"></line>
          </svg>
        </div>
        <div class="sync-banner-text">
          <div class="sync-banner-title" id="sync-banner-title">Sincronizzazione in corso...</div>
          <div class="sync-banner-subtitle" id="sync-banner-subtitle">Verifica orario scolastico</div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
  } else if (overlay.parentElement !== document.body) {
    document.body.appendChild(overlay);
  }

  elements.syncBannerOverlay = overlay;
  elements.syncBanner = overlay.querySelector('#sync-banner');
  elements.syncBannerTitle = overlay.querySelector('#sync-banner-title');
  elements.syncBannerSubtitle = overlay.querySelector('#sync-banner-subtitle');
  return overlay;
}

/**
 * Gestione Banner / Pop-up animato di Sincronizzazione con Backdrop Sfumato
 */
let syncBannerTimeout = null;

function showSyncBanner(status, customTitle, customSubtitle) {
  ensureSyncBannerInDom();
  if (!elements.syncBannerOverlay || !elements.syncBanner) return;

  if (syncBannerTimeout) {
    clearTimeout(syncBannerTimeout);
    syncBannerTimeout = null;
  }

  // Mostra l'overlay sfumato e attiva l'animazione di ingresso
  elements.syncBannerOverlay.classList.remove('hidden', 'anim-exit');
  elements.syncBannerOverlay.classList.add('anim-enter');

  // Resetta gli stati precedenti
  elements.syncBanner.classList.remove('is-loading', 'is-success', 'is-error');

  if (status === 'loading') {
    elements.syncBanner.classList.add('is-loading');
    if (elements.syncBannerTitle) {
      elements.syncBannerTitle.textContent = customTitle || 'Sincronizzazione in corso...';
    }
    if (elements.syncBannerSubtitle) {
      elements.syncBannerSubtitle.textContent = customSubtitle || 'Verifica e aggiornamento orario...';
    }
  } else if (status === 'success') {
    elements.syncBanner.classList.add('is-success');
    if (elements.syncBannerTitle) {
      elements.syncBannerTitle.textContent = customTitle || 'Sincronizzazione completata!';
    }
    if (elements.syncBannerSubtitle) {
      elements.syncBannerSubtitle.textContent = customSubtitle || 'Orario aggiornato con successo';
    }

    syncBannerTimeout = setTimeout(() => {
      dismissSyncBanner();
    }, 2400);
  } else if (status === 'error') {
    elements.syncBanner.classList.add('is-error');
    if (elements.syncBannerTitle) {
      elements.syncBannerTitle.textContent = customTitle || 'Sincronizzazione non riuscita';
    }
    if (elements.syncBannerSubtitle) {
      elements.syncBannerSubtitle.textContent = customSubtitle || 'Impossibile contattare il server';
    }

    syncBannerTimeout = setTimeout(() => {
      dismissSyncBanner();
    }, 3200);
  }
}

function dismissSyncBanner() {
  if (!elements.syncBannerOverlay || elements.syncBannerOverlay.classList.contains('hidden')) return;
  elements.syncBannerOverlay.classList.remove('anim-enter');
  elements.syncBannerOverlay.classList.add('anim-exit');
  setTimeout(() => {
    elements.syncBannerOverlay.classList.add('hidden');
    elements.syncBannerOverlay.classList.remove('anim-exit');
    elements.syncBanner?.classList.remove('is-loading', 'is-success', 'is-error');
  }, 240);
}

/**
 * Trigger operazione di sincronizzazione orario con animazione e aggiornamento data
 */
let isSyncing = false;

async function triggerSync() {
  if (isSyncing) return;
  isSyncing = true;

  if (elements.btnSyncNow) {
    elements.btnSyncNow.classList.add('spinning');
  }
  if (elements.syncBtnLabel) {
    elements.syncBtnLabel.textContent = 'SINCRONIZZAZIONE...';
  }

  const currentClassName = state.currentClass || (state.timetable && state.timetable.classe) || 'la tua classe';
  showSyncBanner('loading', 'Sincronizzazione in corso...', `Verifica orario per ${currentClassName}...`);

  // Assicura una rotella fluida di almeno 650ms per un feedback visivo naturale
  const minSpinTimer = new Promise(resolve => setTimeout(resolve, 650));

  let success = false;
  let apiExplicitError = false;
  let successMessage = '';
  let errorMsg = 'Impossibile aggiornare l\'orario';

  const activeId = getActiveTimetableId() || VOLTA_PRESET_ID;
  const activeItem = getTimetableById(activeId);
  const isPresetActive = activeId === VOLTA_PRESET_ID || activeItem?.type === 'preset';
  const requestedClass = state.currentClass || (state.timetable && state.timetable.classe) || '4 BINF';

  try {
    // 1. Chiamata API serverless di sync diretta su Spaggiari live
    try {
      const response = await fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          class_name: requestedClass,
          mode: 'single',
          force: false
        })
      });

      const data = await response.json().catch(() => null);
      if (response.ok && data && data.status !== 'error') {
        const hasValidTimetable = data.timetable && Array.isArray(data.timetable.giorni) && data.timetable.giorni.length > 0;
        const returnedSameClass = !data.timetable?.classe ||
          data.timetable.classe.trim().toLowerCase() === requestedClass.trim().toLowerCase();

        if (hasValidTimetable && returnedSameClass) {
          const shouldApply = Boolean(data.updated) || !state.timetable || isServerTimetableNewer(data.timetable, state.timetable);
          if (shouldApply) {
            state.timetable = normalizeTimetableMultiHourSlots(data.timetable);
            localStorage.setItem('cached_timetable', JSON.stringify(state.timetable));

            let item = activeItem;
            if (!item) {
              item = {
                id: activeId,
                name: requestedClass,
                school: 'Istituto Tecnico A. Volta',
                type: isPresetActive ? 'preset' : 'volta_class',
                isFavorite: isPresetActive,
                data: state.timetable
              };
            } else {
              item.data = state.timetable;
              item.lastUpdated = state.timetable.data_decorrenza || state.timetable.data_aggiornamento || new Date().toLocaleDateString('it-IT');
            }
            saveOrUpdateTimetable(item, true);

            // Aggiorna anche Cache Storage PWA solo per il preset ufficiale
            if (isPresetActive && 'caches' in window) {
              caches.open('smart-timetable-v64').then(cache => {
                const resp = new Response(JSON.stringify(state.timetable), {
                  headers: { 'Content-Type': 'application/json' }
                });
                cache.put('/data/timetable.json', resp).catch(() => {});
              }).catch(() => {});
            }

            render();
            renderSubjectFilterDropdown();
          }

          success = true;
          successMessage = data.message || (data.updated ? 'Nuovo orario scaricato ed estratto da Spaggiari!' : 'Orario già all\'ultima versione pubblicata da Spaggiari');
        } else if (!data.updated && state.timetable) {
          success = true;
          successMessage = data.message || 'Orario già aggiornato all\'ultima versione pubblicata da Spaggiari';
        }
      } else {
        apiExplicitError = true;
        errorMsg = data?.message || `Errore server (${response.status})`;
      }
    } catch (apiErr) {
      console.warn('[SYNC] API /api/sync non raggiungibile, provo fallback:', apiErr.message);
    }

    // 2. Fetch diretto anti-cache su data/timetable.json come fallback solo per il preset 4 BINF
    if (!success && isPresetActive) {
      try {
        const directResp = await fetch(`data/timetable.json?_t=${Date.now()}`, { cache: 'no-store' });
        if (directResp.ok) {
          const freshData = await directResp.json();
          if (freshData && freshData.giorni && freshData.giorni.length > 0) {
            if (!state.timetable || isServerTimetableNewer(freshData, state.timetable)) {
              state.timetable = normalizeTimetableMultiHourSlots(freshData);
              localStorage.setItem('cached_timetable', JSON.stringify(state.timetable));

              let item = activeItem;
              if (!item) {
                item = {
                  id: activeId,
                  name: requestedClass,
                  school: 'Istituto Tecnico A. Volta',
                  type: 'preset',
                  isFavorite: true,
                  data: state.timetable
                };
              } else {
                item.data = state.timetable;
                item.lastUpdated = freshData.data_decorrenza || freshData.data_aggiornamento || new Date().toLocaleDateString('it-IT');
              }
              saveOrUpdateTimetable(item, true);

              if ('caches' in window) {
                caches.open('smart-timetable-v64').then(cache => {
                  const resp = new Response(JSON.stringify(state.timetable), {
                    headers: { 'Content-Type': 'application/json' }
                  });
                  cache.put('/data/timetable.json', resp).catch(() => {});
                }).catch(() => {});
              }

              render();
              renderSubjectFilterDropdown();
              success = true;
              successMessage = 'Orario sincronizzato dal server!';
            } else if (!apiExplicitError) {
              // Solo se /api/sync non ha restituito un errore esplicito consideriamo valido il dato locale
              success = true;
              successMessage = 'Orario locale già all\'ultima versione pubblicata!';
            }
          }
        }
      } catch (directErr) {
        console.warn('[SYNC] Fallback timetable.json non riuscito:', directErr.message);
      }
    }

    // Aggiorna il Service Worker in background per invalidare vecchie cache
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistration().then(reg => {
        if (reg) reg.update().catch(() => {});
      }).catch(() => {});
    }
  } catch (err) {
    console.log('[SYNC] Errore di sincronizzazione:', err.message);
    success = false;
    errorMsg = err.message || 'Errore di connessione';
  }

  await minSpinTimer;

  const now = new Date();
  if (success) {
    localStorage.setItem('orario_scuola_last_sync_timestamp', now.toISOString());
    const formattedDate = formatItalianSyncDate(now);

    updateDrawerSyncStatus();
    showSyncBanner('success', 'Sincronizzazione completata!', successMessage || `Aggiornato: ${formattedDate}`);

    if (elements.syncBtnLabel) {
      elements.syncBtnLabel.textContent = 'AGGIORNATO! ✓';
    }
  } else {
    showSyncBanner('error', 'Sincronizzazione non riuscita', errorMsg);
    if (elements.syncBtnLabel) {
      elements.syncBtnLabel.textContent = 'ERRORE';
    }
  }

  setTimeout(() => {
    if (elements.syncBtnLabel) {
      elements.syncBtnLabel.textContent = 'SINCRONIZZA ORARIO';
    }
    if (elements.btnSyncNow) {
      elements.btnSyncNow.classList.remove('spinning');
    }
    isSyncing = false;
  }, 2200);
}

function toggleDrawer(open) {
  if (open) {
    updateDrawerSyncStatus();
    elements.sidebarDrawer.classList.add('open');
    elements.drawerOverlay.classList.add('open');
    elements.sidebarDrawer.setAttribute('aria-hidden', 'false');
  } else {
    if (document.activeElement && elements.sidebarDrawer.contains(document.activeElement)) {
      document.activeElement.blur();
    }
    toggleSubjectFilterAccordion(false);
    elements.sidebarDrawer.classList.remove('open');
    elements.drawerOverlay.classList.remove('open');
    elements.sidebarDrawer.setAttribute('aria-hidden', 'true');
  }
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    init().catch(err => console.error('[INIT FATAL]', err));
  });
} else {
  init().catch(err => console.error('[INIT FATAL]', err));
}
