<script lang="ts">
  import { db, descargarRespaldo, exportarRespaldoBinario, estimarRespaldo, exportData, importValidatedData, type StatsRespaldo, type ValidationResult } from '../lib/db';
  import { leerRespaldo } from '../lib/backupFile';
  import { isLoggedIn, syncNow, initialSyncAfterLogin, resetSyncAfterLogout, onSyncChange, isPushPaused, resumePushAndSync, subirAhora, bajarAhora, inspeccionarBajada, aplicarSnapshotCombinando, aplicarSnapshotReemplazando, detectarDuplicadosActividades, limpiarDuplicadosNube, SIN_SESION } from '../lib/sync';
  import { establecerClave, olvidarClave } from '../lib/crypto';
  import type { SyncStatus } from '../lib/types';
  import { Cloud, CloudUpload, CloudDownload, LogIn, LogOut, RefreshCw, UserPlus, TriangleAlert } from '@lucide/svelte';
  import type { Category } from '../lib/types';
  import { X, Save, Plus, Trash2, Download, Upload, GripVertical, Layers, Palette } from '@lucide/svelte';
  import SettingsPreferencesSection from './settings/SettingsPreferencesSection.svelte';
  import SettingsHoursRangeSection from './settings/SettingsHoursRangeSection.svelte';
  import SettingsTransparencySection from './settings/SettingsTransparencySection.svelte';
  import { t } from '../lib/i18n';
  import { dragHandleZone, dragHandle } from 'svelte-dnd-action';
  import { flip } from 'svelte/animate';
  import ConfirmDialog from './ConfirmDialog.svelte';
  import { toastOk, toastErr } from '../lib/toast';
  import { tNow } from '../lib/i18n';
  import { fueConsumido } from '../lib/dialogStack';
  import { atraparTab } from '../lib/focus';
  import { clearUndo } from '../lib/undo';
  import { notifyDataChange } from '../lib/dataBus';
  import { paletaSugerida, colorSugerido } from '../lib/paletaCategorias';

  interface Props {
    settings: { startHour: number; endHour: number };
    categories: Category[];
    onClose: () => void;
  }

  let { settings, categories, onClose }: Props = $props();

  let startHour = $state(0);
  let endHour = $state(0);
  let localCategories = $state<Category[]>([]);
  /** Categoría recién creada: la única que ve la franja de paleta
   *  (sugerencia al crear; al elegir o editar el color se retira). */
  let catNuevaId: string | null = $state(null);
  let initialized = $state(false);
  let panelEl: HTMLElement | undefined = $state();

  // ── Cuenta y sincronización ──
  let loggedIn = $state(false);
  let authLoading = $state(true);
  let syncStatus = $state<SyncStatus>('local');
  let authEmail = $state('');
  let authPassword = $state('');
  let authName = $state('');
  let authMode = $state<'login' | 'register'>('login');
  let authError = $state('');
  let authBusy = $state(false);
  let syncMessage = $state('');

  // Confirmaciones (diálogo propio) y datos del import pendiente
  let confirmRestoreCats = $state(false);
  let confirmImport = $state(false);
  let pendingImport = $state<{ validation: ValidationResult; summary: string; warnings: string[] } | null>(null);

  // Botón real para el file input oculto (táctil: el label-que-envuelve era frágil)
  let fileInput: HTMLInputElement | null = $state(null);
  let importFileName = $state<string | null>(null);

  let pushPausado = $state(false);
  // Cambios que el servidor descartó en el último push (ver sync.ts):
  // el cursor no avanzó por encima y el aviso sigue hasta que suban.
  let truncadoNube = $state(0);

  $effect(() => {
    isLoggedIn().then(v => { loggedIn = v; authLoading = false; });
    pushPausado = isPushPaused();
    const off = onSyncChange((s, d) => {
      syncStatus = s;
      truncadoNube = d.truncado;
    });
    return off;
  });

  /** Reactiva el push tras un import y sube todo a la nube. */
  async function reanudarPush() {
    pushPausado = false;
    try {
      await resumePushAndSync();
      toastOk(tNow('settings.pushResumed'));
    } catch {
      toastErr(tNow('settings.pushResumeError'));
    }
  }

  async function handleAuth() {
    authError = '';
    authBusy = true;
    try {
      const op = authMode;
      const body: Record<string, string> = { email: authEmail, password: authPassword };
      if (authName) body.name = authName;
      const res = await fetch(`/api/auth?op=${op}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        authError = data?.error ?? tNow('settings.authError');
        return;
      }
      // El registro responde 200 tanto si creó la cuenta como si el correo ya
      // existía (para no filtrar qué correos están registrados). La verdad la
      // sabe el cliente por su propia cookie: si no hay sesión, la cuenta ya
      // existía y su contraseña sigue siendo la anterior.
      const conSesion = await isLoggedIn();
      if (!conSesion) {
        syncMessage = tNow('settings.authMaybeCreated');
        authEmail = '';
        authPassword = '';
        return;
      }
      loggedIn = true;
      // E2E: derivar la clave del password ANTES de limpiar el formulario —
      // vive solo en memoria; la nube recibe blobs que no puede leer.
      await establecerClave(authEmail, authPassword);
      authPassword = '';
      syncMessage = tNow('settings.syncingMsg');
      await initialSyncAfterLogin();
      await refrescarDesdeBD();
      syncMessage = tNow('settings.syncedE2E');
    } catch (err: any) {
      authError = err?.message ?? tNow('settings.networkError');
    } finally {
      authBusy = false;
    }
  }

  async function handleLogout() {
    await fetch('/api/auth?op=logout', { method: 'POST', credentials: 'same-origin' });
    loggedIn = false;
    authEmail = '';
    olvidarClave(); // la clave E2E muere con la sesión
    resetSyncAfterLogout();
    syncMessage = '';
  }

  async function refrescarDesdeBD() {
    const [sh, eh, cats] = await Promise.all([
      db.settings.get('startHour'),
      db.settings.get('endHour'),
      db.categories.toArray(),
    ]);
    if (typeof sh?.value === 'number') startHour = sh.value;
    if (typeof eh?.value === 'number') endHour = eh.value;
    const vivas = cats.filter(c => !c.deletedAt).sort((a, b) => a.order - b.order);
    if (vivas.length > 0) localCategories = vivas;
  }

  async function handleManualSync() {
    syncMessage = tNow('settings.syncingMsg');
    try {
      await syncNow(true);
      await refrescarDesdeBD();
      syncMessage = tNow('settings.syncedMsg');
    } catch (err: any) {
      syncMessage = tNow('settings.syncFail', { msg: err?.message ?? tNow('settings.syncFailGeneric') });
    }
  }

  /** Subir / bajar a mano desde Ajustes. Mismo camino que el menú del header:
   *  la orden es del usuario y el resultado se dice con un número. */
  let nubeOcupada = $state<'subir' | 'bajar' | null>(null);

  async function handleSubir() {
    if (nubeOcupada) return;
    nubeOcupada = 'subir';
    try {
      const { enviados } = await subirAhora();
      await refrescarDesdeBD();
      syncMessage = enviados > 0 ? tNow('cloud.subido', { n: enviados }) : tNow('cloud.subidoNada');
    } catch (err: any) {
      syncMessage = tNow('cloud.error', { msg: msgDe(err) });
    } finally {
      nubeOcupada = null;
    }
  }

  let confirmBajar = $state(false);
  let pendingSnapshot: any = null;
  let divergenciaBajar = $state<any>(null);

  let confirmLimpiarDuplicados = $state(false);
  let duplicadosDetectados = $state<string[]>([]);
  let listaDuplicadosResumen = $state('');

  async function handleBajar() {
    if (nubeOcupada) return;
    nubeOcupada = 'bajar';
    try {
      const { snapshot, divergencia } = await inspeccionarBajada();
      if (divergencia.soloLocalesActs === 0) {
        const { aplicados } = await aplicarSnapshotCombinando(snapshot);
        await refrescarDesdeBD();
        syncMessage = aplicados > 0 ? tNow('cloud.bajado', { n: aplicados }) : tNow('cloud.bajadoNada');
      } else {
        pendingSnapshot = snapshot;
        divergenciaBajar = divergencia;
        confirmBajar = true;
      }
    } catch (err: any) {
      syncMessage = tNow('cloud.error', { msg: msgDe(err) });
    } finally {
      nubeOcupada = null;
    }
  }

  async function ejecutarBajarConfirmado(modo: 'reemplazar' | 'combinar') {
    confirmBajar = false;
    nubeOcupada = 'bajar';
    try {
      if (modo === 'reemplazar' && pendingSnapshot) {
        const { aplicados } = await aplicarSnapshotReemplazando(pendingSnapshot);
        await refrescarDesdeBD();
        syncMessage = tNow('cloud.reemplazado', { n: aplicados });
      } else {
        const { aplicados } = pendingSnapshot
          ? await aplicarSnapshotCombinando(pendingSnapshot)
          : await bajarAhora('combinar');
        await refrescarDesdeBD();
        syncMessage = aplicados > 0 ? tNow('cloud.bajado', { n: aplicados }) : tNow('cloud.bajadoNada');
      }
    } catch (err: any) {
      syncMessage = tNow('cloud.error', { msg: msgDe(err) });
    } finally {
      nubeOcupada = null;
      pendingSnapshot = null;
      divergenciaBajar = null;
    }
  }

  async function handleRevisarDuplicados() {
    const acts = await db.activities.toArray();
    const { grupos, idsABorrar } = detectarDuplicadosActividades(acts);
    if (idsABorrar.length === 0) {
      toastOk(tNow('settings.cleanDuplicatesNone'));
      return;
    }
    duplicadosDetectados = idsABorrar;
    listaDuplicadosResumen = grupos
      .map(g => `• ${g.conservar.name} (${g.conservar.startTime}–${g.conservar.endTime}) [conservada] ↔ ${g.borrar.map(b => b.name).join(', ')} [a eliminar]`)
      .slice(0, 5)
      .join('\n');
    confirmLimpiarDuplicados = true;
  }

  async function ejecutarLimpiarDuplicados() {
    confirmLimpiarDuplicados = false;
    try {
      const n = await limpiarDuplicadosNube(duplicadosDetectados);
      await refrescarDesdeBD();
      toastOk(tNow('settings.cleanDuplicatesDone', { n }));
    } catch (err: any) {
      toastErr(msgDe(err));
    } finally {
      duplicadosDetectados = [];
      listaDuplicadosResumen = '';
    }
  }

  /** Sin sesión, el error técnico no le dice nada al usuario: se traduce. */
  function msgDe(err: any): string {
    return err?.message === SIN_SESION ? tNow('cloud.sinSesion') : (err?.message ?? tNow('settings.networkError'));
  }

  // Cerrar con Esc y atrapar el foco dentro del panel
  $effect(() => {
    const handleKey = (e: KeyboardEvent) => {
      // Si hay un diálogo encima (un ConfirmDialog), el Esc es suyo: ya
      // marcou el evento en fase de captura.
      if (e.key === 'Escape' && !fueConsumido(e)) onClose();
    };
    window.addEventListener('keydown', handleKey);
    panelEl?.focus({ preventScroll: true });
    return () => window.removeEventListener('keydown', handleKey);
  });


  // Drag and drop for categories
  const flipDurationMs = 300;
  function handleDndConsider(e: any) {
    localCategories = e.detail.items;
  }
  function handleDndFinalize(e: any) {
    // A3: el reordenado es una mutación local — updatedAt es lo que hace
    // que el push incremental (y el LWW del servidor) lo incluya.
    localCategories = e.detail.items.map((item: any, index: number) => ({ ...item, order: index, updatedAt: Date.now() }));
  }


  const endOptions = $derived(
    Array.from({ length: 49 }, (_, i) => {
      const v = i * 0.5;
      const h = Math.floor(v), m = v % 1 ? '30' : '00';
      return { value: v, label: `${h % 12 || 12}:${m} ${h < 12 ? 'AM' : 'PM'}${h === 12 ? ' (Mediodía)' : h === 24 ? ' (Medianoche)' : ''}` };
    }).filter(opt => opt.value > startHour)
  );

  // Sync with props once they are available
  $effect(() => {
    if (!initialized && settings && settings.startHour !== undefined) {
      startHour = settings.startHour;
      endHour = settings.endHour;
      initialized = true;
    }
  });

  $effect(() => {
    if (localCategories.length === 0 && categories && categories.length > 0) {
      localCategories = [...categories].sort((a, b) => a.order - b.order);
    }
  });

  async function saveSettings() {
    try {
      const { pushUndo, cloneAct } = await import('../lib/undo');
      const stampSet = Date.now();
      // Snapshots antes/después para el undo de ajustes y categorías
      const setBefore: Record<string, any> = {};
      for (const k of ['startHour', 'endHour']) {
        setBefore[k] = (await db.settings.get(k)) ?? null;
      }
      const catsBefore = await db.categories.toArray();
      const catsBeforeMap = new Map(catsBefore.map(c => [c.id, c]));

      await db.settings.put({ id: 'startHour', key: 'startHour', value: startHour, updatedAt: stampSet });
      await db.settings.put({ id: 'endHour', key: 'endHour', value: endHour, updatedAt: stampSet });

      const snapshot: Category[] = $state.snapshot(localCategories).map((c, i) => ({ ...c, order: i }));

      // Borrado real: eliminar de la BD las categorías que ya no están en la lista
      const keptIds = new Set(snapshot.map(c => c.id));
      const existing = await db.categories.toArray();
      const removed = existing.filter(c => !keptIds.has(c.id));
      const orphans: any[] = [];
      const dirtyOverrides: any[] = [];

      // Reasignar actividades (y overrides) que usaban categorías eliminadas
      if (removed.length > 0) {
        const removedIds = new Set(removed.map(c => c.id));
        await db.transaction('rw', db.activities, db.categories, db.dayOverrides, async () => {
          const acts = await db.activities.toArray();
          const orphs = acts.filter(a => removedIds.has(a.categoryId));
          if (orphs.length > 0) {
            const stamp = Date.now();
            orphans.push(...orphs);
            await db.activities.bulkPut(orphs.map(a => ({ ...a, categoryId: 'rutina', updatedAt: stamp })));
          }
          const overrides = await db.dayOverrides.toArray();
          const dirty = overrides.filter(o => o.activities?.some(a => removedIds.has(a.categoryId)));
          if (dirty.length > 0) {
            const stampOv = Date.now();
            dirtyOverrides.push(...dirty);
            await db.dayOverrides.bulkPut(dirty.map(o => ({
              ...o,
              activities: o.activities.map(a => removedIds.has(a.categoryId) ? { ...a, categoryId: 'rutina' } : a),
              updatedAt: stampOv
            })));
          }
          const stampCat = Date.now();
          await db.categories.bulkPut(removed.map(c => ({ ...c, deletedAt: stampCat, updatedAt: stampCat })));
        });
        const names = removed.map(c => `"${c.label}"`).join(', ');
        toastOk(tNow('settings.removedCats', { names }));
      }

      if (snapshot.length > 0) {
        await db.categories.bulkPut(snapshot);
      }

      // ── Undo de la operación completa de Ajustes ──
      // Ajustes: antes/después de cada clave tocada.
      const settingsChanges = (['startHour', 'endHour'] as const)
        .map(k => ({
          key: k,
          before: setBefore[k],
          after: { id: k, key: k, value: k === 'startHour' ? startHour : endHour, updatedAt: stampSet }
        }))
        .filter(ch => ch.before?.value !== ch.after.value);
      // Categorías: creadas/modificadas (label/color/orden) y eliminadas.
      const catChanges = [];
      for (const c of snapshot) {
        const b = catsBeforeMap.get(c.id);
        if (!b || b.label !== c.label || b.color !== c.color || b.order !== c.order) {
          catChanges.push({ before: b ?? null, after: c });
        }
      }
      for (const r of removed) {
        // El "after" real es el tombstone ya escrito (con su updatedAt del
        // guard): releer para que el guard del undo lo acepte.
        const tombstone = await db.categories.get(r.id);
        catChanges.push({ before: r, after: tombstone ?? { ...r, deletedAt: r.deletedAt } });
      }
      // Huérfanas reasignadas a 'rutina': el undo las devuelve a su categoría.
      // El "after" se releer de BD (el bulkPut le puso updatedAt nuevo — el
      // guard del undo compara contra eso).
      const orphanChanges = [];
      for (const o of orphans) {
        // o fue capturado ANTES del bulkPut: conserva la categoría ORIGINAL
        // (ejercicio) — es exactamente el "before" que el undo debe restaurar.
        const after = await db.activities.get(o.id!);
        orphanChanges.push({
          before: o,
          after: after ?? { ...o, categoryId: 'rutina' }
        });
      }
      if (settingsChanges.length > 0 || catChanges.length > 0 || orphanChanges.length > 0) {
        pushUndo({
          label: tNow('settings.saved'),
          settings: settingsChanges,
          cats: catChanges,
          rows: orphanChanges,
          overrides: []
        });
      }

      toastOk(tNow('settings.saved'));
      onClose();
    } catch (err: any) {
      console.error('Error saving settings:', err);
      toastErr(tNow('settings.saveError', { msg: err.message || tNow('settings.networkError') }));
    }
  }

  function addCategory() {
    const id = `cat-${Date.now()}`;
    // Paleta automática: la categoría nace con el primer color
    // libre de la paleta (no el gris de siempre) y la franja de
    // sugerencias se le ofrece hasta que elija una.
    localCategories = [
      ...localCategories,
      { id, label: tNow('settings.newCategory'), color: colorSugerido(localCategories.map(c => c.color)), order: localCategories.length, updatedAt: Date.now() }
    ];
    catNuevaId = id;
  }

  /** Un toque en la franja: aplica el color y retira la sugerencia. */
  function elegirColorPaleta(id: string, color: string) {
    updateCategory(id, 'color', color);
    catNuevaId = null;
  }

  function removeCategory(id: string) {
    localCategories = localCategories.filter(c => c.id !== id);
    if (catNuevaId === id) catNuevaId = null;
  }

  function updateCategory(id: string, field: string, value: any) {
    localCategories = localCategories.map(c => 
      c.id === id ? { ...c, [field]: value, updatedAt: Date.now() } : c
    );
  }

  // ── Mezclador de colores y paletas armónicas (carga lazy) ──
  let ColorMixerModalComp = $state<typeof import('./ColorMixerModal.svelte').default | null>(null);
  let colorMixerPromise: Promise<void> | null = null;
  function loadColorMixer(): Promise<void> {
    if (ColorMixerModalComp) return Promise.resolve();
    if (!colorMixerPromise) {
      colorMixerPromise = import('./ColorMixerModal.svelte')
        .then(m => { ColorMixerModalComp = m.default; })
        .catch(err => {
          colorMixerPromise = null;
          throw err;
        });
    }
    return colorMixerPromise;
  }

  let colorMixerOpen = $state(false);
  let colorMixerTargetCatId = $state<string | null>(null);
  let colorMixerInitialTab = $state<'armonizar' | 'individual'>('armonizar');

  function abrirMixerGlobal() {
    colorMixerTargetCatId = null;
    colorMixerInitialTab = 'armonizar';
    colorMixerOpen = true;
    void loadColorMixer();
  }

  function abrirMixerIndividual(catId: string) {
    colorMixerTargetCatId = catId;
    colorMixerInitialTab = 'individual';
    colorMixerOpen = true;
    void loadColorMixer();
  }

  function handleApplyAllHarmonies(nuevasCats: Category[]) {
    localCategories = nuevasCats;
    toastOk(tNow('settings.paletteAppliedAll'));
  }

  function handleApplySingleColor(catId: string, newColor: string) {
    const cat = localCategories.find(c => c.id === catId);
    updateCategory(catId, 'color', newColor);
    if (catNuevaId === catId) catNuevaId = null;
    toastOk(tNow('settings.paletteAppliedOne', { name: cat?.label ?? '' }));
  }

  async function restoreDefaultsConfirm() {
    const { INITIAL_CATEGORIES } = await import('../lib/db');
    localCategories = [...INITIAL_CATEGORIES];
    catNuevaId = null;
    toastOk(tNow('settings.catsReset'));
  }

  // ── Borrar todo (zona de peligro) ──
  let confirmWipeAll = $state(false);
  let wipingAll = $state(false);

  /**
   * Borra TODOS los datos locales: actividades, categorías, ajustes
   * (vuelve a 7–23) y ediciones temporales. Sync-safe: en vez de clear()
   * marca TODOS los registros con deletedAt (tombstones) — un clear()
   * local sería deshecho por el siguiente pull, que restauraría la nube
   * completa; con tombstones el push propaga los borrados a la nube.
   * Deshacer NO cubre esto (clearUndo): es la salida de emergencia.
   */
  async function wipeAll() {
    if (wipingAll) return;
    wipingAll = true;
    try {
      const stamp = Date.now();
      await db.transaction('rw', db.activities, db.categories, db.settings, db.dayOverrides, db.syncState, async () => {
        // Reemplazo total: los registros vivos pasan a tombstone (y los que
        // ya eran tombstone se refrescan) — la tabla queda efectivamente vacía.
        const wipe = (rows: any[]) =>
          rows.map(r => ({ ...r, deletedAt: stamp, updatedAt: stamp }));
        const acts = await db.activities.toArray();
        if (acts.length) await db.activities.bulkPut(wipe(acts));
        const cats = await db.categories.toArray();
        if (cats.length) await db.categories.bulkPut(wipe(cats));
        const sets = await db.settings.toArray();
        if (sets.length) await db.settings.bulkPut(wipe(sets));
        const ovs = await db.dayOverrides.toArray();
        if (ovs.length) await db.dayOverrides.bulkPut(wipe(ovs));
        // Ajustes de horario inmediatos (el panel muestra 7-23 al reabrir).
        await db.settings.bulkPut([
          { id: 'startHour', key: 'startHour', value: 7, updatedAt: stamp },
          { id: 'endHour', key: 'endHour', value: 23, updatedAt: stamp }
        ]);
      });
      clearUndo(); // sin historial: nada que deshacer tras el borrado
      notifyDataChange(['activities', 'categories', 'settings', 'dayOverrides']);
      toastOk(tNow('toast.wiped'));
      onClose();
    } catch (err: any) {
      console.error('Error al borrar todo:', err);
      toastErr(tNow('settings.wipeError', { msg: err?.message || err }));
    } finally {
      wipingAll = false;
    }
  }

  // Formato del respaldo: binario .npz (por defecto) o JSON completo
  let exportMode = $state<'binario' | 'full'>('binario');

  // Estimación del tamaño del respaldo (exacta: es el archivo que se
  // descargaría). Se calcula al abrir el panel y al cambiar de formato.
  let estimacion = $state<StatsRespaldo | null>(null);
  let estimando = $state(false);
  let estimacionModo: 'binario' | 'full' | null = null; // evita estimar dos veces el mismo modo

  $effect(() => {
    const modo = exportMode;
    if (estimacionModo === modo || estimando) return;
    estimacionModo = modo;
    estimando = true;
    (modo === 'binario'
      ? estimarRespaldo('compact')
      : exportData('full').then(texto => ({
          bytes: texto.length,
          imagenesBinarias: 0,
          imagenesIntactas: 0,
          bytesSinTratar: texto.length
        }))
    )
      .then(e => { estimacion = e; })
      .catch(() => { estimacion = null; }) // nunca bloquea el export
      .finally(() => { estimando = false; });
  });

  const fmtTam = (b: number) =>
    b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;

  async function handleExport() {
    try {
      if (exportMode === 'binario') await exportarRespaldoBinario();
      else await descargarRespaldo('full');
    } catch (err: any) {
      toastErr(tNow('settings.exportError', { msg: err.message }));
    }
  }

  // Límite de tamaño razonable para un archivo de respaldo (~10 MB; las imágenes viven en la nube)
  const MAX_IMPORT_SIZE = 10 * 1024 * 1024;

  async function handleImport(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ''; // reset DESPUÉS de capturar el file (asignar value='' limpia input.files)
    if (!file) {
      importFileName = null;
      return;
    }
    importFileName = file.name;
    if (file.size > MAX_IMPORT_SIZE) {
      toastErr(tNow('settings.fileTooBig', { size: (file.size / 1024 / 1024).toFixed(1), max: MAX_IMPORT_SIZE / 1024 / 1024 }));
      return;
    }

    try {
      // .npz (ZIP con imágenes binarias) → data-URLs reconstruidas;
      // .json → el mismo texto. Un solo pipeline después.
      const text = await leerRespaldo(file);

      // 1) Validar ANTES de tocar la base de datos
      const { validateImport } = await import('../lib/importValidation');
      const validation = validateImport(text);
      if (!validation.valid) {
        toastErr(tNow('settings.importFailed', { error: validation.error }));
        return;
      }

      // 2) Confirmar con resumen + advertencias antes de reemplazar TODO
      const { summary, warnings } = validation;
      const s = summary;
      pendingImport = {
        validation,
        summary: [
          tNow('settings.summaryActs', { n: s.activities }),
          tNow('settings.summaryCats', { n: s.categories }),
          tNow('settings.summarySettings', { n: s.settings }),
          tNow('settings.summaryOverrides', { n: s.dayOverrides })
        ].join('\n'),
        warnings:
          warnings.length > 6
            ? [...warnings.slice(0, 6), tNow('settings.moreWarnings', { count: warnings.length - 6 })]
            : warnings
      };
      confirmImport = true;
    } catch (err: any) {
      toastErr(err?.message ? tNow('settings.importError', { msg: err.message }) : tNow('settings.fileReadError'));
    }
  }

  async function doImport() {
    if (!pendingImport) return;
    try {
      // $state envuelve pendingImport en Proxies profundos; IndexedDB usa
      // structured clone y DataCloneError con Proxies. snapshot() clona a
      // objetos planos antes de tocar Dexie.
      const validation = $state.snapshot(pendingImport.validation);
      await importValidatedData(validation);
      pushPausado = true;
      await refrescarDesdeBD();
      confirmImport = false;
      clearUndo(); // los snapshots de undo referencian filas que el import reemplazó

      // Petición explícita: importar NO sincroniza con la nube. El push queda
      // pausado; el usuario decide subir los datos desde el botón de Ajustes.
      // El pull automático sigue: leer la nube no pisa lo importado (LWW gana
      // lo local con updatedAt fresco).
      toastOk(tNow('settings.importedNoSync'));
    } catch (err: any) {
      toastErr(tNow('settings.importError', { msg: err?.message || tNow('settings.networkError') }));
    }
  }

</script>

<div class="modal-overlay" onclick={onClose}>
  <div
    class="modal-content glass-panel"
    role="dialog"
    aria-modal="true"
    aria-labelledby="settings-panel-title"
    tabindex="-1"
    bind:this={panelEl}
    onkeydown={e => atraparTab(panelEl, e)}
    onclick={e => e.stopPropagation()}
  >
    <!-- div, no header: evita un segundo landmark banner (axe) -->
    <div class="modal-header">
      <h2 id="settings-panel-title">{$t('settings.title')}</h2>
      <button class="close-btn" onclick={onClose} aria-label={$t('settings.closeSettings')}><X size={20} /></button>
    </div>

    <div class="settings-sections">
      <!-- ── Cuenta y respaldo en la nube ── -->
      <section class="settings-section">
        <h3><Cloud size={16} /> {$t('settings.account')}</h3>
        {#if authLoading}
          <p class="sync-hint">{$t('settings.checkingSession')}</p>
        {:else if loggedIn}
          <div class="sync-status-row">
            <span class="sync-dot sync-{syncStatus}" aria-hidden="true"></span>
            <span class="sync-status-text">
              {#if syncStatus === 'synced'}{$t('settings.synced')}{:else if syncStatus === 'syncing'}{$t('settings.syncing')}{:else if syncStatus === 'error'}{$t('settings.syncError')}{:else if syncStatus === 'offline'}{$t('settings.offline')}{:else if pushPausado}{$t('settings.cloudPausedShort')}{:else}{$t('settings.cloudConnecting')}{/if}
            </span>
            {#if truncadoNube > 0}
              <!-- El servidor descartó filas del push: el cursor no avanzó y
                   lo descartado se reintentará. Aviso persistente mientras
                   la situación siga (el toast efímero se puede perder). -->
              <p class="sync-truncado" role="status">
                <TriangleAlert size={13} aria-hidden="true" />
                {$t('sync.truncado', { n: truncadoNube })}
              </p>
            {/if}
            <button class="btn-sync-refresh" onclick={handleManualSync} title={$t('settings.syncNow')} aria-label={$t('settings.syncNow')} disabled={syncStatus === 'syncing'}>
              <RefreshCw size={14} />
            </button>
            <button class="btn-sync-logout" onclick={handleLogout} title={$t('settings.logout')} aria-label={$t('settings.logout')}>
              <LogOut size={14} /> {$t('settings.logoutShort')}
            </button>
          </div>
          <!-- Subir y bajar por separado: el refresco de arriba hace las dos
               cosas de golpe, pero quien "¿ya llegó lo del otro?" o "no
               quiero esperar" necesita la orden aislada y ver el número. -->
          <div class="sync-acciones">
            <button
              class="btn btn-secondary sync-accion"
              onclick={handleSubir}
              title={$t('cloud.subirTitle')}
              disabled={nubeOcupada !== null}
            >
              <CloudUpload size={16} />
              <span>{nubeOcupada === 'subir' ? $t('cloud.subiendo') : $t('cloud.subir')}</span>
            </button>
            <button
              class="btn btn-secondary sync-accion"
              onclick={handleBajar}
              title={$t('cloud.bajarTitle')}
              disabled={nubeOcupada !== null}
            >
              <CloudDownload size={16} />
              <span>{nubeOcupada === 'bajar' ? $t('cloud.bajando') : $t('cloud.bajar')}</span>
            </button>
          </div>
          {#if syncMessage}<p class="sync-hint">{syncMessage}</p>{/if}
          <p class="sync-hint sync-hint-nube">{$t('settings.cloudVsFile')}</p>
        {:else}
          <p class="sync-hint">{$t('settings.loginPrompt')}</p>
          {#if syncMessage}<p class="sync-hint sync-hint-auth">{syncMessage}</p>{/if}
          <div class="auth-tabs">
            <button class:active={authMode === 'login'} onclick={() => authMode = 'login'}>{$t('settings.login')}</button>
            <button class:active={authMode === 'register'} onclick={() => authMode = 'register'}>{$t('settings.register')}</button>
          </div>
          <div class="auth-form">
            {#if authMode === 'register'}
              <input type="text" placeholder={$t('settings.nameOptional')} aria-label={$t('settings.nameOptional')} bind:value={authName} autocomplete="name" />
            {/if}
            <input type="email" placeholder={$t('settings.email')} aria-label={$t('settings.email')} bind:value={authEmail} autocomplete="email" />
            <input type="password" placeholder={$t('settings.password')} aria-label={$t('settings.password')} bind:value={authPassword} autocomplete={authMode === 'login' ? 'current-password' : 'new-password'} />
            {#if authError}<p class="auth-error">{authError}</p>{/if}
            <button class="btn btn-primary auth-submit" onclick={handleAuth} disabled={authBusy || !authEmail || !authPassword}>
              {#if authMode === 'login'}<LogIn size={15} /> {$t('settings.enter')}{:else}<UserPlus size={15} /> {$t('settings.createAccount')}{/if}
            </button>
          </div>
        {/if}
      </section>

      <SettingsPreferencesSection />

      <SettingsHoursRangeSection bind:startHour bind:endHour />

      <section class="settings-section">
        <header class="section-header categories-header">
          <h3>{$t('settings.categories')}</h3>
          <button
            type="button"
            class="btn-mixer-header"
            onclick={abrirMixerGlobal}
            onpointerenter={() => void loadColorMixer()}
            onfocus={() => void loadColorMixer()}
            aria-label={$t('settings.openColorMixer')}
          >
            <Palette size={16} />
            <span>{$t('settings.harmonicPalettes')}</span>
          </button>
        </header>
        <div 
          class="categories-list" 
          use:dragHandleZone={{items: localCategories, flipDurationMs, type: 'categories', delayTouchStart: 200}}
          onconsider={handleDndConsider} 
          onfinalize={handleDndFinalize}
        >
          {#each localCategories as cat (cat.id)}
            <div class="category-edit-item" animate:flip={{duration: flipDurationMs}}>
              <div class="grip-handle" use:dragHandle aria-label={$t('settings.reorderCategory', { name: cat.label })}>
                <GripVertical size={16} aria-hidden="true" />
              </div>
              <input type="color" value={cat.color} aria-label={$t('settings.colorOf', { name: cat.label })} oninput={e => { updateCategory(cat.id, 'color', e.currentTarget.value); if (cat.id === catNuevaId) catNuevaId = null; }} />
              <button
                type="button"
                class="btn-cat-mixer"
                onclick={() => abrirMixerIndividual(cat.id)}
                onpointerenter={() => void loadColorMixer()}
                onfocus={() => void loadColorMixer()}
                aria-label={$t('settings.openColorMixer') + ' — ' + cat.label}
                title={$t('settings.openColorMixer')}
              >
                <Palette size={16} />
              </button>
              <input type="text" value={cat.label} aria-label={$t('settings.categoryName')} oninput={e => updateCategory(cat.id, 'label', e.currentTarget.value)} />
              <button class="remove-cat" onclick={() => removeCategory(cat.id)} aria-label={$t('settings.removeCategory', { name: cat.label })}>
                <Trash2 size={16} />
              </button>
              {#if cat.id === catNuevaId}
                <!-- Franja de sugerencias: solo mientras la categoría
                     es nueva (sugerencia al crear). Un toque elige
                     el base; el input nativo sigue abierto a cualquier
                     otro color. -->
                <div class="palette-sugerencia" role="group" aria-label={$t('settings.paletteSuggestion')}>
                  {#each paletaSugerida(localCategories.filter(c => c.id !== cat.id).map(c => c.color)) as color}
                    <button type="button" class="swatch" class:activo={cat.color === color} style="background: {color}" aria-label={$t('settings.useColor', { color })} aria-pressed={cat.color === color} onclick={() => elegirColorPaleta(cat.id, color)}></button>
                  {/each}
                </div>
              {/if}
            </div>
          {/each}
        </div>
        <div class="categories-footer">
          <button class="btn btn-secondary btn-full" onclick={addCategory}>
            <Plus size={16} /> {$t('settings.addCategory')}
          </button>
        </div>
      </section>

      <section class="settings-section">
        <header class="section-header">
          <h3>{$t('settings.backup')}</h3>
        </header>
        <div class="backup-container">
          <!-- Formato del respaldo: compacto posicional o JSON completo -->
          <fieldset class="export-mode">
            <legend>{$t('settings.exportMode')}</legend>
            <label class="export-option">
              <input type="radio" name="exportMode" value="binario" bind:group={exportMode} />
              <span>{$t('settings.exportBinario')}</span>
            </label>
            <label class="export-option">
              <input type="radio" name="exportMode" value="full" bind:group={exportMode} />
              <span>{$t('settings.exportFull')}</span>
            </label>
          </fieldset>
          <div class="backup-actions">
            <button class="btn btn-secondary btn-backup" onclick={handleExport}>
              <Download size={18} /> {$t('settings.exportJson')}
            </button>
            {#if estimando || (estimacion && estimacionModo !== exportMode)}
              <span class="export-estimacion" aria-live="polite">{$t('settings.estimating')}</span>
            {:else if estimacion}
              <span class="export-estimacion" aria-live="polite">
                {$t('settings.estimateSize', { size: fmtTam(estimacion.bytes) })}{#if exportMode === 'binario' && estimacion.imagenesBinarias > 0}
                  · {$t('settings.estimateImages', { n: estimacion.imagenesBinarias })}
                {/if}
              </span>
            {/if}
            
            <button
              class="btn btn-secondary btn-backup import-btn"
              onclick={() => fileInput?.click()}
              aria-label={$t('settings.importJson')}
            >
              <Upload size={18} /> {$t('settings.importJson')}
            </button>
            {#if importFileName}
              <span class="import-filename" role="status">{$t('settings.file', { name: importFileName })}</span>
            {/if}
            <input
              bind:this={fileInput}
              type="file"
              accept=".npz,.json,.txt,application/json,text/plain,application/zip"
              onchange={handleImport}
              class="sr-only"
              tabindex="-1"
              aria-hidden="true"
            />
          </div>
          {#if pushPausado}
            <!-- Push pausado tras import: el usuario decide si subir estos datos -->
            <div class="push-paused glass-panel" role="alert">
              <CloudUpload size={18} />
              <div class="push-paused-text">
                <strong>{$t('settings.pushPausedTitle')}</strong>
                <p>{$t('settings.pushPausedMsg')}</p>
              </div>
              <button class="btn btn-primary" onclick={reanudarPush} disabled={syncStatus === 'syncing'}>
                {$t('settings.pushResumeBtn')}
              </button>
            </div>
          {/if}
          <div class="dupes-zone">
            <button
              type="button"
              class="btn btn-secondary btn-dupes"
              onclick={handleRevisarDuplicados}
              title={$t('settings.cleanDuplicatesDesc')}
            >
              <Layers size={18} /> {$t('settings.cleanDuplicates')}
            </button>
          </div>
          <div class="danger-zone">
            <button
              class="btn btn-danger btn-backup"
              onclick={() => confirmWipeAll = true}
              disabled={wipingAll}
              aria-label={$t('settings.wipeAllLabel')}
            >
              <Trash2 size={18} /> {$t('settings.wipeAll')}
            </button>
          </div>
          <p class="backup-info">{$t('settings.backupInfo')}</p>
        </div>
      </section>

      <SettingsTransparencySection />
    </div>

    <footer class="modal-footer">
      <button class="btn btn-secondary" onclick={onClose}>{$t('settings.cancel')}</button>
      <button class="btn btn-primary" onclick={saveSettings}>
        <Save size={18} /> {$t('settings.saveAll')}
      </button>
    </footer>
  </div>
</div>

<ConfirmDialog
  bind:open={confirmRestoreCats}
  title={$t('settings.resetCatsTitle')}
  message={$t('settings.resetCatsMsg')}
  confirmText={$t('settings.resetBtn')}
  onconfirm={() => restoreDefaultsConfirm()}
/>

<ConfirmDialog
  bind:open={confirmImport}
  title={$t('settings.importTitle')}
  message={pendingImport
    ? $t('settings.importMsg', {
        summary: pendingImport.summary,
        warnings: pendingImport.warnings.length ? $t('settings.importWarnings', { list: pendingImport.warnings.join('\n• ') }) : ''
      }) + '\n\n☁️ ' + $t('settings.importNoSyncNote')
    : ''}
  confirmText={$t('settings.importBtn')}
  danger
  onconfirm={doImport}
  oncancel={() => pendingImport = null}
/>

<ConfirmDialog
  bind:open={confirmWipeAll}
  title={$t('settings.wipeTitle')}
  message={$t('settings.wipeMsg')}
  confirmText={$t('settings.wipeAll')}
  danger
  onconfirm={wipeAll}
/>

<ConfirmDialog
  bind:open={confirmBajar}
  title={$t('cloud.bajarOpcionesTitle')}
  message={$t('cloud.bajarOpcionesMsg', {
    n: divergenciaBajar?.soloLocalesActs ?? 0,
    total: divergenciaBajar?.remotasActs ?? 0,
  })}
  confirmText={$t('cloud.reemplazarBtn')}
  secondaryText={$t('cloud.combinarBtn')}
  cancelText={$t('settings.cancel')}
  danger={true}
  onconfirm={() => ejecutarBajarConfirmado('reemplazar')}
  onsecondary={() => ejecutarBajarConfirmado('combinar')}
  oncancel={() => { pendingSnapshot = null; divergenciaBajar = null; }}
/>

<ConfirmDialog
  bind:open={confirmLimpiarDuplicados}
  title={$t('settings.cleanDuplicatesConfirmTitle', { n: duplicadosDetectados.length })}
  message={$t('settings.cleanDuplicatesConfirmMsg', {
    n: duplicadosDetectados.length,
    list: listaDuplicadosResumen,
  })}
  confirmText={$t('settings.cleanDuplicates')}
  cancelText={$t('settings.cancel')}
  danger={true}
  onconfirm={ejecutarLimpiarDuplicados}
  oncancel={() => { duplicadosDetectados = []; listaDuplicadosResumen = ''; }}
/>

{#if colorMixerOpen && ColorMixerModalComp}
  <ColorMixerModalComp
    isOpen={colorMixerOpen}
    categories={localCategories}
    targetCategoryId={colorMixerTargetCatId}
    initialTab={colorMixerInitialTab}
    onClose={() => (colorMixerOpen = false)}
    onApplyAll={handleApplyAllHarmonies}
    onApplyCategory={handleApplySingleColor}
  />
{/if}

<style>
  .modal-overlay {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    background: rgb(var(--velo) / 0.4);
    display: flex;
    justify-content: flex-end; /* Aside style */
    z-index: 100;
    backdrop-filter: blur(4px);
    overscroll-behavior: contain;
  }

  .modal-content {
    width: 100%;
    max-width: 400px;
    height: 100%;
    height: 100dvh;
    max-height: 100dvh;
    background: rgb(var(--sup));
    padding: 2rem;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    animation: slideInRight 0.3s ease-out;
  }

  @keyframes slideInRight {
    from { transform: translateX(100%); }
    to { transform: translateX(0); }
  }

  .modal-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 2rem;
  }

  .modal-header h2 {
    margin: 0;
    font-size: 1.5rem;
    color: rgb(var(--verde-texto));
  }

  .close-btn {
    background: transparent;
    border: none;
    color: rgb(var(--texto-2)); /* AA sobre blanco (antes #999) */
    cursor: pointer;
    min-width: 44px;
    min-height: 44px;
    display: grid;
    place-items: center;
    border-radius: 10px;
  }

  .settings-sections {
    flex: 1;
    overflow-y: auto;
    overscroll-behavior: contain;
    display: flex;
    flex-direction: column;
    gap: 2rem;
  }

  .settings-section h3 {
    margin: 0 0 1rem 0;
    font-size: 1rem;
    color: rgb(var(--tinta));
    border-bottom: 1px solid rgb(var(--linea) / 0.05);
    padding-bottom: 0.5rem;
  }

  .form-group {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  label {
    font-size: 0.8rem;
    font-weight: 600;
    color: rgb(var(--texto-2));
  }

  input[type="text"], select {
    padding: 0.6rem;
    min-height: 42px;
    border: 1px solid rgb(var(--linea) / 0.1);
    border-radius: 8px;
    background: rgb(var(--sup));
    font-size: 0.9rem;
    color: rgb(var(--tinta));
  }

  input:focus, select:focus {
    outline: none;
    border-color: rgb(var(--verde-texto));
    box-shadow: 0 0 0 2px rgb(var(--sombra) / 0.1);
  }

  .section-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 1rem;
  }

  .btn-mixer-header {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.35rem 0.75rem;
    border-radius: 8px;
    background: rgb(var(--verde-lavado) / 0.12);
    border: 1px solid rgb(var(--verde-borde) / 0.3);
    color: rgb(var(--verde-texto));
    font-size: 0.82rem;
    font-weight: 600;
    cursor: pointer;
    min-height: 44px;
    transition: all 0.2s;
  }

  .btn-mixer-header:hover {
    background: rgb(var(--verde-lavado) / 0.22);
    border-color: rgb(var(--verde-fuerte));
  }

  .btn-cat-mixer {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    min-width: 44px;
    min-height: 44px;
    border-radius: 6px;
    background: rgb(var(--sup));
    border: 1px solid rgb(var(--linea) / 0.12);
    color: rgb(var(--texto-2));
    cursor: pointer;
    padding: 0;
    transition: all 0.2s;
  }

  .btn-cat-mixer:hover {
    color: rgb(var(--verde-texto));
    border-color: rgb(var(--verde-borde));
    background: rgb(var(--verde-lavado) / 0.08);
  }

  .categories-list {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .category-edit-item {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  input[type="color"] {
    width: 32px;
    height: 32px;
    padding: 0;
    border: none;
    border-radius: 4px;
    cursor: pointer;
  }

  .grip-handle {
    color: rgb(var(--texto-2)); /* AA (antes #999) */
    cursor: grab;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0 0.25rem;
    /* M7: con dragHandle, el grip es la única zona de agarre — área táctil
       de la regla 5 (≥44px) para que el dedo no pelee con el scroll. */
    min-width: 44px;
    min-height: 44px;
    touch-action: none;
  }

  .grip-handle:active {
    cursor: grabbing;
  }

  .remove-cat {
    background: transparent;
    border: none;
    color: rgb(var(--rojo-texto));
    cursor: pointer;
    opacity: 0.6;
    min-width: 40px;
    min-height: 40px;
    display: grid;
    place-items: center;
    border-radius: 8px;
  }

  .remove-cat:hover {
    opacity: 1;
  }

  /* Franja de paleta sugerida: solo para la categoría recién
     creada. Se enrolla a su propia línea dentro de la fila,
     alineada con el input de color (tras el grip de 44px). */
  .palette-sugerencia {
    flex: 1 1 100%;
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    padding-top: 0.35rem;
    padding-left: 3.25rem;
  }
  .swatch {
    width: 44px; /* target táctil ≥44px (regla dura #5) */
    height: 44px;
    padding: 0;
    border-radius: 10px;
    border: 2px solid rgb(var(--linea) / 0.35);
    cursor: pointer;
    transition: transform 0.12s ease;
  }
  .swatch:hover {
    transform: scale(1.07);
  }
  /* La selección se marca con un anillo (no con un tick: el
     color ya dice cuál es). */
  .swatch.activo {
    border-color: rgb(var(--verde-fuerte));
    box-shadow: 0 0 0 2px rgb(var(--sup)), 0 0 0 4px rgb(var(--verde-fuerte));
  }

  .modal-footer {
    display: flex;
    gap: 1rem;
    padding-top: 1.5rem;
    margin-top: 1.5rem;
    border-top: 1px solid rgb(var(--linea) / 0.05);
  }

  .btn-primary {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
  }

  .btn-full {
    width: 100%;
    margin-top: 1rem;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    padding: 0.75rem;
  }

  .categories-footer {
    border-top: 1px dashed rgb(var(--linea) / 0.1);
    margin-top: 1rem;
  }

  .backup-container {
    background: rgb(var(--verde-lavado) / 0.03);
    padding: 1rem;
    border-radius: 12px;
    border: 1px solid rgb(var(--linea) / 0.05);
  }

  .backup-actions {
    display: flex;
    gap: 0.75rem;
    margin-bottom: 1rem;
  }

  /* Selector de formato del respaldo (compacto / completo) */
  .export-mode {
    border: 1px dashed rgb(var(--linea) / 0.12);
    border-radius: 10px;
    padding: 0.5rem 0.75rem 0.6rem;
    margin: 0 0 0.9rem;
  }
  .export-mode legend {
    font-size: 0.78rem;
    font-weight: 600;
    color: rgb(var(--verde-texto));
    padding: 0 0.35rem;
  }
  .export-option {
    display: flex;
    align-items: flex-start;
    gap: 0.5rem;
    font-size: 0.75rem;
    line-height: 1.35;
    color: rgb(var(--texto-2));
    padding: 0.45rem 0; /* radio 16px + padding ≥ 44px de touch target */
    cursor: pointer;
  }
  .export-option input {
    accent-color: rgb(var(--verde-texto));
    margin-top: 0.1rem;
    flex-shrink: 0;
  }

  .btn-backup {
    flex: 1;
    font-size: 0.85rem;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    padding: 0.6rem;
    cursor: pointer;
  }

  .import-btn {
    margin: 0;
  }

  .import-filename {
    font-size: 0.75rem;
    color: rgb(var(--tinta));
    text-align: center;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    width: 100%;
  }

  /* Estimación del tamaño del respaldo, junto al botón de exportar */
  .export-estimacion {
    font-size: 0.75rem;
    color: rgb(var(--tinta));
    text-align: center;
    width: 100%;
    font-variant-numeric: tabular-nums;
  }

  /* Zona de peligro: Borrar todo, separada del resto de acciones */
  .push-paused {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.75rem 0.9rem;
    margin: 0.6rem 0;
    border: 1px solid rgb(var(--verde-borde) / 0.25);
    border-radius: 10px;
    background: rgb(var(--verde-lavado) / 0.06);
    color: rgb(var(--tinta));
  }
  .push-paused-text {
    flex: 1;
    min-width: 0;
  }
  .push-paused-text strong {
    display: block;
    font-size: 0.85rem;
    color: rgb(var(--verde-texto));
  }
  .push-paused-text p {
    margin: 0.15rem 0 0;
    font-size: 0.78rem;
    color: rgb(var(--texto-2)); /* AA sobre panel claro */
  }
  .push-paused .btn {
    flex-shrink: 0;
    min-height: 44px;
    font-size: 0.8rem;
  }

  .danger-zone {
    border-top: 1px dashed rgb(var(--rojo-borde) / 0.35);
    padding-top: 0.85rem;
    margin-top: 0.25rem;
  }

  .danger-zone .btn-danger {
    width: 100%;
    background: rgb(var(--rojo-lavado) / 0.08);
    color: rgb(var(--rojo-texto));
    border: 1px solid rgb(var(--rojo-borde) / 0.35);
  }

  .danger-zone .btn-danger:hover:not(:disabled) {
    background: rgb(var(--rojo-solido) / 0.16);
  }

  .danger-zone .btn-danger:disabled {
    opacity: 0.6;
    cursor: wait;
  }

  .backup-info {
    font-size: 0.75rem;
    color: rgb(var(--texto-2));
    margin: 0;
    line-height: 1.4;
    text-align: center;
  }

  /* ── Cuenta y sincronización ── */
  .settings-section h3 {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }

  .sync-hint {
    font-size: 0.78rem;
    color: rgb(var(--texto-2));
    margin: 0;
    line-height: 1.45;
  }

  /* Descarte del servidor en el push (sync truncado): ocupa todo el ancho
     de la fila de estado. Solo lectura: sin mínimo de 44px. */
  .sync-truncado {
    display: flex;
    align-items: flex-start;
    gap: 0.4rem;
    width: 100%;
    margin: 0.45rem 0 0;
    padding: 0.5rem 0.65rem;
    border-radius: 8px;
    background: rgb(var(--ambar-solido) / 0.14);
    color: rgb(var(--tinta));
    font-size: 0.78rem;
    font-weight: 600;
    line-height: 1.4;
  }
  .sync-truncado svg {
    flex-shrink: 0;
    margin-top: 0.1rem;
    color: rgb(var(--ambar-solido));
  }

  /* Aviso informativo tras un registro ambiguo (respuesta 200 uniforme). */
  .sync-hint-auth {
    color: rgb(var(--verde-texto));
  }

  /* Subir y bajar: dos botones a media altura del panel (el panel es aside y
     ancho 400px, así que van a lo ancho, no en la fila del estado). */
  .sync-acciones {
    display: flex;
    gap: 0.6rem;
    margin-top: 0.7rem;
  }
  .sync-accion {
    flex: 1;
    min-height: 44px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.45rem;
    font-size: 0.8rem;
    padding: 0.5rem 0.6rem;
  }
  .sync-accion:disabled {
    opacity: 0.6;
    cursor: progress;
  }
  .sync-accion svg {
    flex-shrink: 0;
  }

  /* La línea que separa "nube" de "archivo": no es decorativa, es la que
     evita que el usuario piense que descargar un archivo es respaldarse. */
  .sync-hint-nube {
    background: rgb(var(--verde-lavado) / 0.1);
    border: 1px solid rgb(var(--verde-borde) / 0.28);
    border-radius: 8px;
    padding: 0.5rem 0.65rem;
    margin-top: 0.5rem;
  }

  .sync-status-row {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    flex-wrap: wrap;
  }

  .sync-dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .sync-dot.sync-synced { background: rgb(var(--verde-fuerte)); box-shadow: 0 0 6px rgb(var(--verde-fuerte) / 0.5); }
  .sync-dot.sync-syncing { background: rgb(var(--ambar-solido)); animation: pulse 1.2s infinite; }
  .sync-dot.sync-error { background: rgb(var(--rojo-solido)); }
  .sync-dot.sync-offline { background: rgb(var(--gris-medio)); }
  .sync-dot.sync-local { background: rgb(var(--gris-medio)); }

  @keyframes pulse {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.4; }
  }

  .sync-status-text {
    flex: 1;
    font-size: 0.82rem;
    font-weight: 600;
    color: rgb(var(--texto));
    min-width: 0;
  }

  .btn-sync-refresh,
  .btn-sync-logout {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    background: rgb(var(--sup));
    border: 1px solid rgb(var(--linea) / 0.1);
    border-radius: 8px;
    padding: 0.35rem 0.6rem;
    font-size: 0.75rem;
    font-weight: 600;
    color: rgb(var(--tinta));
    cursor: pointer;
    transition: all 0.2s;
    flex-shrink: 0;
  }

  .btn-sync-refresh:hover:not(:disabled) {
    background: rgb(var(--verde-lavado) / 0.08);
    color: rgb(var(--verde-texto));
  }

  .btn-sync-refresh:disabled {
    opacity: 0.5;
    cursor: wait;
  }

  .btn-sync-logout:hover {
    background: rgb(var(--rojo-lavado));
    color: rgb(var(--rojo-texto));
  }

  .auth-tabs {
    display: flex;
    background: rgb(var(--lavado) / 0.04);
    border-radius: 10px;
    padding: 3px;
    gap: 2px;
  }

  .auth-tabs button {
    flex: 1;
    border: none;
    background: transparent;
    padding: 0.6rem 0.5rem;
    min-height: 44px;
    border-radius: 8px;
    font-size: 0.8rem;
    font-weight: 600;
    color: rgb(var(--texto-2)); /* AA (antes #888 = 3.5:1) */
    cursor: pointer;
    transition: all 0.2s;
  }

  .auth-tabs button.active {
    background: rgb(var(--sup));
    color: rgb(var(--verde-texto));
    box-shadow: 0 1px 4px rgb(var(--sombra) / 0.08);
  }

  .auth-form {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .auth-form input {
    padding: 0.55rem 0.75rem;
    border: 1px solid rgb(var(--linea) / 0.12);
    border-radius: 8px;
    font-size: 0.85rem;
    min-width: 0;
  }

  .auth-form input:focus {
    outline: none;
    border-color: rgb(var(--verde-borde) / 0.5);
  }

  .auth-error {
    margin: 0;
    font-size: 0.78rem;
    color: rgb(var(--rojo-texto));
    font-weight: 600;
  }

  .auth-submit {
    justify-content: center;
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    width: 100%;
  }

  .auth-submit:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .category-edit-item input[type="text"] {
    flex: 1;
    min-width: 0;
  }

  /* Regla dura #5 (AGENTS.md): todo target táctil ≥ 44px. Medido a 360px:
     inputs 35px, selects 42px, color wells 32×32, remove-cat 40×40, auth inputs 35px.
     Agrupado por intención: texto/selección (44px + 16px anti-zoom iOS), color, acción. */
  @media (max-width: 768px) {
    /* Texto y selección: el 16px evita el auto-zoom de iOS (<16px al enfocar) */
    input[type="text"],
    input[type="email"],
    input[type="password"],
    select,

    .auth-form input,
    .category-edit-item input[type="text"] {
      min-height: 44px;
      font-size: 16px;
    }
    input[type="color"] {
      width: 44px;
      height: 44px;
    }
    .btn-cat-mixer {
      width: 44px;
      height: 44px;
    }
    .remove-cat {
      min-width: 44px;
      min-height: 44px;
    }
    .btn-sync-refresh,
    .btn-sync-logout {
      min-height: 44px;
      min-width: 44px;
    }
    .btn-backup,
    .import-btn {
      min-height: 44px;
    }
  }

  @media (max-width: 640px) {
    .modal-content {
      max-width: 100%;
      padding: 1.25rem;
      padding-left: max(1.25rem, env(safe-area-inset-left, 0px));
      padding-right: max(1.25rem, env(safe-area-inset-right, 0px));
    }
    .modal-header {
      margin-bottom: 1.25rem;
      padding-top: max(1rem, env(safe-area-inset-top, 0px));
    }
    .settings-sections {
      gap: 1.25rem;
    }
    .backup-actions {
      flex-direction: column;
    }
    .import-filename {
      max-width: 100%;
    }
    .modal-footer {
      padding-bottom: max(1rem, calc(0.75rem + env(safe-area-inset-bottom, 0px)));
      gap: 0.75rem;
    }
    .modal-footer .btn {
      min-height: 44px;
      flex: 1;
      justify-content: center;
    }
  }

  /* Ventanas BAJAS (móvil horizontal 844x390): el panel es una barra lateral a
     pantalla completa y con 2rem de padding + 2rem de gap entre secciones el
     área útil quedaba en ~155px. La media de ancho (640px) no entraba acá. */
  @media (max-height: 520px) {
    .modal-content {
      padding: 0.9rem 1.25rem;
      padding-left: max(1.25rem, env(safe-area-inset-left, 0px));
      padding-right: max(1.25rem, env(safe-area-inset-right, 0px));
    }
    .modal-header {
      margin-bottom: 0.65rem;
    }
    .settings-sections {
      gap: 1rem;
    }
    .modal-footer {
      margin-top: 0.65rem;
      padding-top: 0.65rem;
    }
  }
</style>
