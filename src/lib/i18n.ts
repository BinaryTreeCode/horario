/**
 * i18n mínimo del planificador — español (por defecto) + inglés.
 *
 * Diseño: catálogo plano de claves → texto, función `t(clave)` reactiva (Svelte
 * store: cambiar el idioma re-renderiza sin recargar). El idioma elegido se
 * persiste en la tabla settings de IndexedDB (viaja en el sync como el resto
 * de ajustes) y si no hay preferencia guardada se usa el del navegador.
 *
 * Convenciones:
 *  - Claves en inglés-máquina dot.case por módulo: 'header.newActivity', 'week.title'…
 *  - {placeholders} interpolados: t('week.hoursToday', { h: '13.5' }).
 *  - Falta de clave → devuelve la clave misma (fail-visible en dev, nunca crash).
 *  - Los nombres de días SIEMPRE salen del catálogo (es/en distintos).
 */

import { writable, derived, get } from 'svelte/store';
import { db, now } from './db';
import { onDataChanged } from './dataBus';

export type Idioma = 'es' | 'en';

type Catalogo = Record<string, string>;

const es: Catalogo = {
  // ── Header / shell ──
  'app.name': 'Nature Planner',
  'app.loading': 'Cargando…',
  'app.loadingSettings': 'Cargando ajustes…',
  'header.week': 'Semana',
  'header.day': 'Día',
  'header.adjustUp': 'Ajustar Arriba',
  'header.adjustUpTitle': 'Ajusta todas las actividades para cubrir el espacio superior sobrante',
  'header.adjustDown': 'Ajustar Abajo',
  'header.adjustDownTitle': 'Empuja todas las actividades hacia el final del día, preservando los huecos entre ellas',
  'header.newActivity': 'Nueva Actividad',
  'header.settings': 'Abrir ajustes',
  'header.undo': 'Deshacer',
  'header.undoWith': 'Deshacer: {label}',
  'header.redo': 'Rehacer',
  'header.redoWith': 'Rehacer: {label}',
  'header.privacy': 'Modo privacidad',
  'header.viewWeek': 'Ver semana',
  'header.viewDay': 'Ver día',

  // ── Sincronización ──
  // El estado de la nube vive en el badge del header y en el banner de error.
  // Estaban en español literal dentro de Dashboard.svelte: con la app en
  // inglés el usuario leía "Sincronizado con la nube".
  'sync.synced': 'Sincronizado con la nube',
  'sync.syncing': 'Sincronizando…',
  'sync.offline': 'Sin conexión — se sincronizará al volver',
  'sync.error': 'Error de sincronización',
  'sync.local': 'Solo local — sin respaldo en la nube',
  'sync.lastAt': 'Última sincronización: {time}',
  'sync.pending': '{n} cambio pendiente de subir',
  'sync.pendingMany': '{n} cambios pendientes de subir',
  'sync.bannerError': 'No se pudo sincronizar con la nube.',
  'sync.bannerOffline': 'Sin conexión: los cambios se guardan localmente.',
  'sync.retry': 'Reintentar',
  'sync.retrying': 'Reintentando…',
  'sync.truncado': 'El servidor descartó {n} cambios al subir (supera el límite por envío). Se reintentarán.',
  'sync.ignorados': 'El servidor no pudo validar {n} cambios al subir: siguen pendientes en este dispositivo.',

  // ── Días ──
  'day.0': 'Lunes',
  'day.1': 'Martes',
  'day.2': 'Miércoles',
  'day.3': 'Jueves',
  'day.4': 'Viernes',
  'day.5': 'Sábado',
  'day.6': 'Domingo',

  // ── Vista Semana ──
  'week.scrollHint': 'Deslizá para ver los días →',
  'week.viewDay': 'Ver {day} en vista de día',
  'week.tempBadge': 'Tiene edición temporal activa en la vista diaria',
  'week.today': 'Hoy',
  'week.hoursToday': 'Horas Hoy',
  'week.hoursWeek': 'Horas Semana',
  'week.hoursTodayAria': 'Distribución de horas de hoy por categoría: {total} planificadas hoy',
  'week.hoursWeekAria': 'Distribución de horas de la semana por categoría: {total} planificadas esta semana',
  'donut.ofDay': 'planificadas hoy',
  'donut.ofWeek': 'planificadas esta semana',
  'donut.free': 'Libre',

  // ── Vista Día ──
  'dayView.title': 'Horario del día',
  // Fallo de red al bajar el chunk de la vista Día (el reporte: "entro y no
  // me carga"). Aviso + botón: nunca un esqueleto girando sin salida.
  'day.loadError': 'No se pudo cargar la vista del día. Revisá la conexión o intentá de nuevo.',
  'day.retry': 'Reintentar',
  'dayView.empty': 'Día libre — tocá cualquier hueco del horario para crear una actividad',

  // ── Vista Semana ──
  'weekView.empty': 'Semana libre — tocá «{btn}» para empezar a planear',
  'dayView.dragHint': 'Arrastrar o tocar para editar',
  'dayView.dragHintGotIt': 'Entendido',
  'dayView.tiraAcciones': 'Acciones del día',
  'dayView.edit': 'Editar {name}',
  'dayView.viewImage': 'Ver imagen de {name}',
  'dayView.keyboardHint': 'Flechas arriba/abajo para mover, Enter para editar',
  'dayView.tempMode': 'Solo este día',
  'dayView.templateMode': 'Plantilla semanal',
  'dayView.tempBanner': '⚡ Cambios temporales activos',
  'dayView.restore': 'Restaurar',
  'dayView.applyWeek': 'Aplicar a semana',
  'dayView.moveIn': 'Mover en {day}',
  'dayView.insertHere': 'Insertar aquí',
  'dayView.limitedBy': 'Limitado por {what}',
  'dayView.prevDay': 'Ir al día anterior: {day}',
  'dayView.nextDay': 'Ir al día siguiente: {day}',
  'dayView.summaryActs': '{n} actividades',
  'dayView.summaryPlanned': 'planificadas',
  'dayView.summaryFree': '{h} sin planificar',
  'dayView.quickDays': 'Días de la semana',

  // ── Menú contextual ──
  'menu.createHere': 'Crear actividad a las {time}',
  'menu.duplicate': 'Duplicar (Independiente)',
  'menu.viewImage': 'Ver imagen',
  'menu.delete': 'Eliminar',

  // ── Modales / confirmaciones ──
  'confirm.deleteTitle': 'Eliminar actividad',
  'confirm.deleteWeekMsg': 'La actividad se eliminará de toda la semana (y de las ediciones temporales). Podés deshacerlo con el botón Deshacer de arriba.',
  'confirm.deleteDayMsg': '¿Eliminar esta actividad del día? Podés deshacerlo con el botón Deshacer de arriba.',
  'confirm.deleteBtn': 'Eliminar',
  'confirm.cancel': 'Cancelar',
  'confirm.defaultTitle': '¿Confirmar?',
  'confirm.defaultOk': 'Confirmar',
  'confirm.defaultCancel': 'Cancelar',
  'confirm.restoreTemplateTitle': 'Restaurar plantilla',
  'confirm.restoreTemplateMsg': '¿Restaurar la plantilla por defecto para este día? Se perderán los cambios temporales.',
  'confirm.applyTemplateTitle': 'Aplicar como plantilla semanal',
  'confirm.applyTemplateMsg': '¿Aplicar estos cambios temporales como la plantilla semanal permanente? Reemplazará las actividades de este día en toda la semana.',
  'confirm.applyBtn': 'Aplicar',
  'confirm.close': 'Cerrar aviso',

  // ── Toasts ──
  'toast.saved': 'Actividad guardada ✓',
  'modal.stretched': 'Estirar',
  'modal.grewTo': '{name} ahora termina {fin}',
  'modal.grewPushed': '{name} ahora termina {fin} · se movieron: {movidos}',
  'modal.grewCapped': '{name} creció hasta donde había lugar: {fin}',
  'toast.created': 'Actividad creada ✓',
  'toast.deleted': 'Actividad eliminada',
  'toast.deletedNamed': 'Eliminada: {name}',
  'toast.duplicated': '{name} → {time}',
  'toast.dayExtended': 'Ahora también el {dia}',
  'toast.daysExtended': 'Ahora también: {dias}',
  'hres.elimina': 'Borrar de todos sus días',
  'toast.dayRemoved': 'Ya no está el {dia}',
  'toast.daysRemoved': 'Ya no están: {dias}',
  'toast.noGap': 'No hay hueco libre para duplicar',
  'toast.choca': '⛔ Ya existe "{name}" de {rango} el {dia}',
  'toast.templateRestored': 'Plantilla restaurada',
  'toast.appliedWeek': 'Aplicado a la plantilla semanal',
  'toast.couldNotMove': 'No se pudo mover',
  'toast.noFit': '⛔ No cabe: el empuje desbordaría el día',
  'toast.wiped': 'Todos los datos fueron borrados',
  'toast.undone': 'Deshecho: {label}',
  'toast.couldNotDelete': 'No se pudo eliminar',
  'toast.quotaPaused': '⚠️ Respaldo automático pausado: localStorage lleno. Tus datos siguen intactos en la base principal. Usa "Exportar respaldo" (Ajustes) o inicia sesión para respaldar en la nube.',

  // ── Ajustes ──
  'settings.title': 'Configuración',
  'settings.account': 'Cuenta y respaldo en la nube',
  'settings.checkingSession': 'Comprobando sesión…',
  'settings.synced': 'Sincronizado con la nube',
  'settings.syncing': 'Sincronizando…',
  'settings.syncError': 'Error de sincronización',
  'settings.offline': 'Sin conexión — cambios guardados localmente',
  // Con sesión cookie el estado "local" ya no significa "sin nube": significa
  // que el motor aún no ha hablado con el servidor (arranque) o que la subida
  // quedó en pausa tras importar. Decir "sin respaldo en la nube" ahí era una
  // contradicción: el panel decía nube ausente y sincronizado a la vez.
  'settings.cloudConnecting': 'Conectando con la nube…',
  'settings.cloudPausedShort': 'Subida en pausa (tras importar)',
  // La diferencia archivo/nube, que era la pregunta del usuario: el archivo es
  // una foto que tú descargas (no se actualiza, no sincroniza); la nube es la
  // copia viva que se mantiene sola al día en cada dispositivo.
  'settings.cloudVsFile': 'La nube mantiene tu horario al día en todos tus dispositivos, sola. El archivo es una foto: la descargas tú cuando quieres y no se actualiza.',
  'settings.syncNow': 'Sincronizar ahora',
  'settings.logout': 'Cerrar sesión',
  'settings.loginPrompt': 'Crea una cuenta o inicia sesión para respaldar tus datos y sincronizarlos entre dispositivos. Todo sigue funcionando offline.',
  'settings.login': 'Iniciar sesión',
  'settings.register': 'Crear cuenta',
  'settings.nameOptional': 'Nombre (opcional)',
  'settings.email': 'Email',
  'settings.password': 'Contraseña (mín. 8 caracteres)',
  'settings.enter': 'Entrar',
  'settings.createAccount': 'Crear cuenta',
  'settings.language': 'Idioma / Language',
  'settings.languageHint': 'Se aplica al instante y queda guardado en este dispositivo.',
  'settings.theme': 'Tema',
  'settings.themeHint': 'Se aplica al instante. "Sistema" sigue al tema del celular o la computadora.',
  'settings.themeClaro': 'Claro',
  'settings.themeOscuro': 'Oscuro',
  'settings.themeSistema': 'Sistema',
  'settings.hoursRange': 'Límites del Horario (Rango diario)',
  'settings.backup': 'Copia en archivo',
  'settings.exportMode': 'Formato del respaldo',
  'settings.exportBinario': 'Binario .npz (recomendado): el más liviano, imágenes recompresidas dentro del archivo',
  'settings.exportFull': 'Completo: JSON legible con todos los campos, ideal para revisar o editar a mano',
  'settings.exportJson': 'Exportar respaldo',
  'settings.estimating': 'Calculando tamaño…',
  'settings.estimateSize': 'Tamaño estimado: {size}',
  'settings.estimateImages': '{n} imagen(es) recompresada(s) dentro del archivo',
  'settings.importJson': 'Restaurar desde archivo',
  'sidebar.menuDatos': 'Datos y nube',
  // ── Nube: acciones manuales (el automático es invisible y no sirve para
  // "¿ya llegó lo del otro?"). "Subir" es un push completo, "bajar" un merge. ──
  'cloud.title': 'Copia en la nube',
  'cloud.subir': 'Subir a la nube',
  'cloud.subirTitle': 'Manda TODO este dispositivo a la nube ahora',
  'cloud.bajar': 'Bajar de la nube',
  'cloud.bajarTitle': 'Trae aquí lo que cambió en la nube (no borra lo tuyo)',
  'cloud.subiendo': 'Subiendo…',
  'cloud.bajando': 'Bajando…',
  'cloud.subido': 'Subido ✓ · {n} registro(s) enviados',
  'cloud.subidoNada': 'La nube ya tenía todo lo de este dispositivo',
  'cloud.bajado': 'Bajado ✓ · {n} registro(s) nuevos',
  'cloud.bajadoNada': 'Ya tenías todo lo que hay en la nube',
  'cloud.sinSesion': 'Inicia sesión para usar la nube',
  'cloud.sinSesionTitle': 'Sin cuenta no hay nube: abre Ajustes para entrar o crear una',
  'cloud.pendientes': '{n} cambio(s) sin subir',
  'cloud.error': 'No se pudo sincronizar: {msg}',
  'cloud.bajarOpcionesTitle': '¿Cómo deseas bajar los datos de la nube?',
  'cloud.bajarOpcionesMsg': 'Tienes {n} actividad(es) en este dispositivo que no están en la nube (donde hay {total}).\n\n• Reemplazar local: deja tu horario exactamente como está en la nube (quita lo local sin borrar nada de la nube).\n• Combinar ambos: une tus actividades locales con las de la nube.',
  'cloud.reemplazarBtn': 'Reemplazar local',
  'cloud.combinarBtn': 'Combinar ambos',
  'cloud.reemplazado': 'Horario reemplazado con la nube ✓ · {n} actividades',
  'settings.cleanDuplicates': 'Limpiar duplicados',
  'settings.cleanDuplicatesDesc': 'Detecta actividades repetidas o solapadas en los mismos días (conserva la que tiene foto o más detalle).',
  'settings.cleanDuplicatesNone': 'No se encontraron actividades duplicadas en este dispositivo.',
  'settings.cleanDuplicatesConfirmTitle': '¿Eliminar {n} actividades duplicadas?',
  'settings.cleanDuplicatesConfirmMsg': 'Se eliminarán {n} actividades repetidas u obsoletas de este dispositivo y de la nube:\n\n{list}\n\nSe conservarán las versiones con foto o más completas.',
  'settings.cleanDuplicatesDone': 'Limpieza completada ✓ · {n} actividades duplicadas eliminadas',
  'settings.file': 'Archivo: {name}',
  'settings.wipeAll': 'Borrar todo',
  'settings.wipeAllLabel': 'Borrar todos los datos: actividades, categorías y ediciones temporales',
  'settings.backupInfo': 'Exporta actividades, categorías, ediciones temporales e imágenes para respaldarlas o moverlas a otro navegador. Al importar se te pedirá confirmación y verás un resumen antes de reemplazar tus datos.',
  'settings.dataTitle': 'Tus datos, en claro',
  'settings.saveAll': 'Guardar Todo',
  'settings.cancel': 'Cancelar',
  'settings.logoutShort': 'Salir',
  'settings.startsAt': 'Empieza a las:',
  'settings.endsAt': 'Termina a las:',
  'settings.to': 'a las',
  'settings.daySummary': 'Tu día tiene {hours} horas de planificación.',
  'settings.categories': 'Categorías',
  'settings.addCategory': 'Añadir nueva categoría',
  'settings.paletteSuggestion': 'Paleta sugerida',
  'settings.useColor': 'Usar el color {color}',
  'settings.colorOf': 'Color de {name}',
  'settings.categoryName': 'Nombre de la categoría',
  'settings.categoryFallback': 'Categoría',
  'settings.hexCode': 'Código Hexadecimal',
  'settings.removeCategory': 'Quitar la categoría {name}',
  'settings.reorderCategory': 'Reordenar categoría {name}',
  'settings.newCategory': 'Nueva Categoría',
  'settings.colorMixer': 'Mezclador de color',
  'settings.harmonicPalettes': 'Paletas armónicas',
  'settings.openColorMixer': 'Abrir mezclador de color y paletas armónicas',
  'settings.mixerIndividual': 'Mezclador individual',
  'settings.harmonizeAll': 'Armonizar todas',
  'settings.harmonizeTitle': 'Armonizar categorías',
  'settings.harmonizeDesc': 'Aplica una paleta armónica y equilibrada a todas las categorías del horario.',
  'settings.categoryToEdit': 'Categoría a mezclar',
  'settings.naturePalettes': 'Paletas de la naturaleza',
  'settings.chromaticHarmonies': 'Armonías cromáticas',
  'settings.baseColor': 'Color base',
  'settings.pivotColor': 'Color pivote',
  'settings.hue': 'Matiz',
  'settings.saturation': 'Saturación',
  'settings.lightness': 'Luminosidad',
  'settings.harmonyAnaloga': 'Análoga',
  'settings.harmonyMonocromatica': 'Monocromática',
  'settings.harmonyTriada': 'Tríada',
  'settings.harmonyComplementaria': 'Complementaria',
  'settings.harmonyDividida': 'Dividida',
  'settings.harmonyTetradica': 'Tetrádica',
  'settings.harmonyEquidistante': 'Equidistante',
  'settings.applyPaletteAll': 'Aplicar paleta a todas',
  'settings.applyColorCat': 'Aplicar a {name}',
  'settings.palettePreview': 'Vista previa de categorías',
  'settings.current': 'Actual',
  'settings.proposed': 'Armónico',
  'settings.paletteForest': 'Bosque Profundo',
  'settings.paletteForestDesc': 'Pino, musgo, corteza y salvia viva',
  'settings.paletteOcean': 'Océano & Niebla',
  'settings.paletteOceanDesc': 'Abisal, aguamarina, pizarra y cielo',
  'settings.paletteSunset': 'Atardecer Cálido',
  'settings.paletteSunsetDesc': 'Terracota, ámbar, lavanda y miel',
  'settings.paletteFloral': 'Flora Silvestre',
  'settings.paletteFloralDesc': 'Brezo, lila, menta y pétalo',
  'settings.paletteNordic': 'Mineral Nórdico',
  'settings.paletteNordicDesc': 'Grafito, glaciar, liquen y bronce',
  'settings.paletteEarth': 'Tierra Viva',
  'settings.paletteEarthDesc': 'Arcilla roja, ocre, siena y duna',
  'settings.paletteAppliedAll': 'Paleta armónica aplicada a todas las categorías',
  'settings.paletteAppliedOne': 'Color actualizado para {name}',
  'settings.saved': 'Ajustes guardados ✓',
  'settings.saveError': 'Error al guardar: {msg}',
  'settings.removedCats': 'Categorías eliminadas: {names}. Sus actividades ahora pertenecen a "Rutina".',
  'settings.catsReset': 'Categorías restablecidas — pulsa Guardar Todo para aplicar',
  'settings.resetCatsTitle': 'Restablecer categorías',
  'settings.resetCatsMsg': '¿Restablecer todas las categorías a las originales? Los cambios no se aplican hasta que pulses Guardar Todo.',
  'settings.resetBtn': 'Restablecer',
  'settings.importTitle': '¿Importar este respaldo?',
  'settings.importMsg': 'REEMPLAZARÁ TODOS tus datos actuales por el contenido del archivo:\n\n{summary}{warnings}\n\nEsta acción no se puede deshacer.',
  'settings.importWarnings': '\n\n⚠️ Advertencias:\n• {list}',
  'settings.importBtn': 'Importar respaldo',
  'settings.moreWarnings': '… y {count} advertencias más',
  'settings.importedNoSync': 'Datos importados ✓ — NO se subieron a la nube (subida pausada; reanúdala abajo si lo deseas)',
  'settings.importNoSyncNote': 'La importación NO se subirá a la nube: tu respaldo en la nube queda intacto. Podrás subir estos datos después desde aquí.',
  'settings.pushPausedTitle': 'Subida a la nube pausada tras importar',
  'settings.pushPausedMsg': 'Los datos importados solo viven en este dispositivo. La nube conserva tu respaldo anterior.',
  'settings.pushResumeBtn': 'Subir estos datos a la nube',
  'settings.pushResumed': 'Subida reanudada — datos enviados a la nube ✓',
  'settings.pushResumeError': 'No se pudo completar la subida — reintenta desde el banner de sincronización.',
  'settings.importError': 'Error al importar: {msg}',
  'settings.fileTooBig': 'El archivo es demasiado grande ({size} MB). El límite es {max} MB.',
  'settings.fileReadError': 'No se pudo leer el archivo. Verifica que exista y que tengas permisos sobre él.',
  'settings.importFailed': 'No se pudo importar:\n{error}',
  'settings.summaryActs': 'Actividades: {n}',
  'settings.summaryCats': 'Categorías: {n}',
  'settings.summarySettings': 'Ajustes: {n}',
  'settings.summaryOverrides': 'Ediciones temporales por día: {n}',
  'settings.exportError': 'Error al exportar: {msg}',
  'settings.wipeTitle': '¿Borrar TODOS los datos?',
  'settings.wipeMsg': 'Se eliminarán TODAS las actividades, categorías y ediciones temporales de este dispositivo (el horario vuelve a 7:00–23:00).\n\nSi tienes sesión iniciada, el borrado también se sincronizará con la nube.\n\nEsta acción no se puede deshacer — exporta un respaldo antes si lo necesitas.',
  'settings.wipeError': 'No se pudo borrar: {msg}',
  'settings.authError': 'Error de autenticación',
  'settings.networkError': 'Error de red',
  'settings.syncingMsg': 'Sincronizando…',
  'settings.authMaybeCreated': 'Si el correo es nuevo, tu cuenta quedó creada. Si ya tenías una con ese correo, tu contraseña anterior sigue funcionando: inicia sesión con ella.',
  'settings.syncedE2E': '✅ Sincronizado con la nube (cifrado E2E)',
  'settings.syncedMsg': '✅ Sincronizado',
  'settings.syncFail': '⚠️ {msg}',
  'settings.syncFailGeneric': 'Error de sync',
  'settings.closeSettings': 'Cerrar ajustes',

  // ── Transparencia de datos ──
  'privacy.noAccount': '<strong>Sin cuenta:</strong> todo vive <strong>solo en este navegador</strong> (IndexedDB). Nunca sale de tu dispositivo — funciona igual con o sin internet.',
  'privacy.withAccount': '<strong>Con cuenta:</strong> tu horario se respalda en la nube para sincronizar dispositivos, cifrado de extremo a extremo. <strong>No se comparte con terceros, no hay analítica ni rastreadores</strong>.',
  'privacy.whatWeStore': '<strong>Lo que se guarda:</strong> actividades, horarios, pasos, categorías, ediciones temporales y las imágenes que tú subas. <strong>Nada más.</strong>',
  'privacy.youControl': '<strong>Tú tienes el control:</strong> exporta todo cuando quieras (respaldo), y "Borrar todo" elimina local + nube de verdad.',
  'privacy.noFinePrint': '<strong>Sin letra chica:</strong> no vendemos datos, no hay publicidad, no hay perfiles de usuario.',

  // ── ActivityModal (lo esencial) ──
  'modal.newTitle': 'Nueva Actividad',
  'modal.editTitle': 'Editar Actividad',
  'modal.namePlaceholder': 'Ej. Rutina Matutina',
  'modal.stepPlaceholder': 'Escribe un paso y presiona Enter',
  'modal.addStep': 'Agregar paso',
  'modal.save': 'Guardar',
  'modal.duplicate': 'Duplicar',
  'modal.nameRequired': 'Por favor selecciona una categoría y escribe un nombre',
  'modal.closeNoSave': 'Cerrar sin guardar',
  'modal.saveIn': 'Guardar en:',
  'modal.scopeDay': 'Solo este día (Temporal)',
  'modal.category': 'Categoría',
  'modal.whatToDo': '¿Qué vas a hacer?',
  'modal.routineImage': 'Imagen de la rutina',
  'lightbox.close': 'Cerrar imagen',
  'lightbox.closeHint': 'Cerrar (Esc)',
  'lightbox.stepsCount': '{n} pasos',
  'lightbox.hideSteps': 'Ocultar pasos',
  'lightbox.showSteps': 'Mostrar pasos',
  'lightbox.viewFull': 'Ver imagen ampliada',
  'modal.view': 'Ver',
  'modal.viewImageTitle': 'Ver imagen ampliada',
  'modal.removeImage': 'Quitar imagen',
  'modal.remove': 'Quitar',
  'modal.uploadFile': 'Subir archivo',
  'modal.subiendoImagen': 'Procesando imagen…',
  'modal.imageUrl': 'URL de la imagen',
  'modal.useUrl': 'Usar URL',
  'modal.stepsCount': 'Pasos / Subtareas ({n})',
  'modal.suggestRoutine': 'Sugerir rutina',
  'modal.suggestRoutineAria': 'Sugerir pasos de rutina según la categoría',
  'modal.newStep': 'Nuevo paso',
  'modal.add': 'Añadir',
  'modal.completeStep': 'Completar paso',
  'modal.deleteStep': 'Eliminar paso',
  'modal.from': 'Desde',
  'modal.to': 'Hasta',
  'modal.toSep': 'a',
  'modal.quickAdjust': 'Ajuste rápido:',
  'modal.totalDuration': 'Duración total:',
  'modal.daysOfWeek': 'Días de la semana',
  'modal.weekdays': 'Lunes a Viernes',
  'modal.allWeek': 'Toda la semana',
  'modal.deleteTitle': 'Eliminar actividad',
  'modal.deleteMsg': '¿Eliminar esta actividad? Podés deshacerlo con el botón Deshacer de arriba.',
  'modal.duplicateTitle': 'Duplicar actividad',
  'modal.duplicateMsg': 'Se creará "{name} (copia)" en el primer hueco libre de sus días ({days} día/s).',
  'modal.createdCopy': 'Creada "{name}" en el primer hueco libre ✓',
  'modal.duplicateError': 'Error al duplicar: {msg}',
  'modal.notImage': 'El archivo seleccionado no es una imagen.',
  'modal.imageTooBig': 'Ese archivo es demasiado grande (máximo 25 MB). Elegí una imagen, no un video.',
  'modal.stepsAdded': '{n} pasos sugeridos agregados',
  'modal.preset.0': 'Beber vaso con agua y estirar',
  'modal.preset.1': 'Aseo personal / Ducha',
  'modal.preset.2': 'Desayuno nutritivo',
  'modal.preset.3': 'Revisar objetivos del día',
  'modal.dayLetter.0': 'L',
  'modal.dayLetter.1': 'M',
  'modal.dayLetter.2': 'M',
  'modal.dayLetter.3': 'J',
  'modal.dayLetter.4': 'V',
  'modal.dayLetter.5': 'S',
  'modal.dayLetter.6': 'D',
  'modal.saveError': 'Error al guardar: {msg}',
};

const catalogos: Partial<Record<Idioma, Catalogo>> = { es };
const catalogoVersion = writable(0);
let cargandoEn: Promise<void> | null = null;

/** Carga diferida del catálogo inglés (code-splitting: no va en el chunk inicial). */
async function asegurarCatalogo(lang: Idioma): Promise<void> {
  if (lang !== 'en' || catalogos.en) return;
  if (!cargandoEn) {
    cargandoEn = import('./i18n-en')
      .then((mod) => {
        catalogos.en = mod.en;
        catalogoVersion.update((v) => v + 1);
      })
      .catch((err) => {
        cargandoEn = null;
        throw err;
      });
  }
  await cargandoEn;
}

// ── Store del idioma activo ─────────────────────────────────────────────────

/** Idioma por defecto: el del navegador si empieza con 'en', si no español. */
function idiomaInicial(): Idioma {
  if (typeof navigator === 'undefined') return 'es';
  return navigator.language?.toLowerCase().startsWith('en') ? 'en' : 'es';
}

export const idioma = writable<Idioma>('es');

// <html lang> en espejo del idioma activo: los guiones automáticos de CSS
// (hyphens: auto) solo cortan con las reglas del idioma correcto si el lang
// del documento lo declara, y los lectores de pantalla pronuncian mejor.
if (typeof document !== 'undefined') {
  idioma.subscribe((lang) => {
    document.documentElement.lang = lang;
  });
}

let escuchandoCambios = false;
let escribiendoIdioma = false;
let versionLocal = 0;

async function leerIdiomaDesdeBD(): Promise<Idioma> {
  try {
    const guardado = await db.settings.get('language');
    const valor = guardado?.value as Idioma | undefined;
    return valor === 'en' || valor === 'es' ? valor : idiomaInicial();
  } catch {
    return idiomaInicial();
  }
}

async function recargarIdiomaDesdeBD(): Promise<void> {
  const v = versionLocal;
  const siguiente = await leerIdiomaDesdeBD();
  if (v !== versionLocal || escribiendoIdioma) return;
  await asegurarCatalogo(siguiente);
  if (v !== versionLocal || escribiendoIdioma) return;
  if (get(idioma) !== siguiente) idioma.set(siguiente);
}

/** Carga la preferencia guardada (settings de IndexedDB) y arranca el i18n. */
export async function iniciarIdioma(): Promise<void> {
  const lang = await leerIdiomaDesdeBD();
  await asegurarCatalogo(lang);
  idioma.set(lang);
  if (!escuchandoCambios) {
    escuchandoCambios = true;
    onDataChanged((tablas) => {
      if (tablas.has('settings') && !escribiendoIdioma) {
        void recargarIdiomaDesdeBD();
      }
    });
  }
}

/** Cambia el idioma y persiste la preferencia (viaja con el sync como ajuste). */
export async function cambiarIdioma(nuevo: Idioma): Promise<void> {
  versionLocal++;
  await asegurarCatalogo(nuevo);
  idioma.set(nuevo);
  escribiendoIdioma = true;
  try {
    await db.settings.put({ id: 'language', key: 'language', value: nuevo, updatedAt: now() });
  } catch {
    /* sin BD (SSR/primer arranque): el idioma queda solo en memoria */
  } finally {
    escribiendoIdioma = false;
  }
}

/** Interpolación: t('week.hoursToday') o t('toast.duplicated', { name, time }). */
function interpolar(plantilla: string, vars?: Record<string, string | number>): string {
  if (!vars) return plantilla;
  return plantilla.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? `{${k}}`));
}

/** t() reactivo: los componentes que lo usan se re-renderizan al cambiar idioma. */
export const t = derived([idioma, catalogoVersion], ([lang]) => {
  if (lang === 'en' && !catalogos.en) void asegurarCatalogo('en');
  const cat = catalogos[lang] ?? es;
  return (clave: string, vars?: Record<string, string | number>): string => {
    const plantilla = cat[clave] ?? es[clave] ?? clave;
    return interpolar(plantilla, vars);
  };
});

/** t() no reactivo para contextos fuera de componentes (módulos, toasts desde lib). */
export function tNow(clave: string, vars?: Record<string, string | number>): string {
  const lang = get(idioma);
  const cat = catalogos[lang] ?? es;
  return interpolar(cat[clave] ?? es[clave] ?? clave, vars);
}

/** Lista de idiomas disponibles para el selector de Ajustes (nombre nativo). */
export const IDIOMAS_DISPONIBLES: { codigo: Idioma; nombre: string }[] = [
  { codigo: 'es', nombre: 'Español' },
  { codigo: 'en', nombre: 'English' },
];
