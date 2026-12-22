import { describe, it, expect } from 'bun:test';
import type { Activity, Category } from './types';
import { computeCategoryStats, totalHours, formatHours, withFreeTime, capacidadDia, capacidadSemana } from './timeStats';

const cats: Category[] = [
  { id: 'c-rutina', label: 'Rutina', color: '#4a7c2f' },
  { id: 'c-trabajar', label: 'Trabajar', color: '#1a2a4a' }
] as unknown as Category[];

function act(partial: Partial<Activity>): Activity {
  return {
    id: crypto.randomUUID(),
    label: 'X',
    startTime: '08:00',
    endTime: '09:00',
    daysOfWeek: [0, 1, 2, 3, 4],
    categoryId: 'c-rutina',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...partial
  } as Activity;
}

describe('computeCategoryStats', () => {
  it('la semana suma más que un solo día (bug del 15.8h duplicado)', () => {
    const acts = [
      act({ categoryId: 'c-rutina', startTime: '08:00', endTime: '09:00', daysOfWeek: [0, 1, 2, 3, 4] }),
      act({ categoryId: 'c-trabajar', startTime: '09:00', endTime: '17:00', daysOfWeek: [0, 1, 2, 3, 4] })
    ];
    const day = totalHours(computeCategoryStats(acts, cats, [0]));
    const week = totalHours(computeCategoryStats(acts, cats, [0, 1, 2, 3, 4, 5, 6]));
    expect(day).toBe(9);           // 1h rutina + 8h trabajar
    expect(week).toBe(45);         // 5 días × 9h
    expect(week).toBeGreaterThan(day);
  });

  it('un día sin actividades aporta cero (fin de semana libre)', () => {
    const acts = [act({ daysOfWeek: [0] })];
    const week = totalHours(computeCategoryStats(acts, cats, [0, 1, 2, 3, 4, 5, 6]));
    expect(week).toBe(1);
  });

  it('los solapamientos no se cuentan doble: se reparten entre categorías', () => {
    const acts = [
      act({ categoryId: 'c-rutina', startTime: '08:00', endTime: '10:00', daysOfWeek: [0] }),
      act({ categoryId: 'c-trabajar', startTime: '08:00', endTime: '10:00', daysOfWeek: [0] })
    ];
    const stats = computeCategoryStats(acts, cats, [0]);
    expect(totalHours(stats)).toBe(2);
    expect(stats.find(s => s.key === 'c-rutina')!.value).toBe(1);
    expect(stats.find(s => s.key === 'c-trabajar')!.value).toBe(1);
  });

  it('actividades que cruzan medianoche no se colapsan (end <= start se ignora)', () => {
    const acts = [act({ startTime: '23:00', endTime: '01:00', daysOfWeek: [0] })];
    expect(totalHours(computeCategoryStats(acts, cats, [0]))).toBe(0);
  });

  it('categorías sin horas no aparecen en el resultado', () => {
    const acts = [act({ categoryId: 'c-rutina', daysOfWeek: [0] })];
    const stats = computeCategoryStats(acts, cats, [0]);
    expect(stats).toHaveLength(1);
    expect(stats[0].key).toBe('c-rutina');
  });

  it('reparte múltiples solapamientos en varios días con rango de recorte', () => {
    const acts = [
      // Día 0 y 1: recortada 06:00->09:00 a 07:00->09:00 (2h)
      act({ categoryId: 'c-rutina', startTime: '06:00', endTime: '09:00', daysOfWeek: [0, 1] }),
      // Día 0 y 1: 08:00->11:00 (solapa 08:00->09:00 con rutina en ambos días)
      act({ categoryId: 'c-trabajar', startTime: '08:00', endTime: '11:00', daysOfWeek: [0, 1] }),
      // Día 1 y 2: 22:00->23:30 recortada a 22:00->23:00 (1h)
      act({ categoryId: 'c-trabajar', startTime: '22:00', endTime: '23:30', daysOfWeek: [1, 2] }),
      // Completamente fuera del rango
      act({ categoryId: 'c-rutina', startTime: '05:00', endTime: '06:30', daysOfWeek: [0, 1, 2] })
    ];
    const stats = computeCategoryStats(acts, cats, [0, 1, 2], { start: 7, end: 23 });
    // Día 0: 07-08 rutina (1h), 08-09 repartido (0.5h c/u), 09-11 trabajar (2h) => R=1.5, T=2.5
    // Día 1: igual + 22-23 trabajar (1h) => R=1.5, T=3.5
    // Día 2: 22-23 trabajar (1h) => R=0, T=1
    // Total: R=3h, T=7h => 10h
    expect(totalHours(stats)).toBe(10);
    expect(stats.find(s => s.key === 'c-rutina')!.value).toBe(3);
    expect(stats.find(s => s.key === 'c-trabajar')!.value).toBe(7);
  });
});

describe('withFreeTime (libre = huecos DENTRO del rango horario)', () => {
  const RANGO = { start: 7, end: 23 }; // 16h de horario planificado
  const capDia = capacidadDia(RANGO.start, RANGO.end);

  it('la capacidad es el rango horario configurado, no 24h', () => {
    expect(capDia).toBe(16);
    expect(capacidadSemana(7, 23)).toBe(112);
  });

  it('el tiempo FUERA del horario no cuenta ni como uso ni como libre', () => {
    // 23:00→24:00 está fuera del rango 7-23: se recorta a nada.
    const acts = [
      act({ startTime: '08:00', endTime: '10:00', daysOfWeek: [0] }),
      act({ startTime: '23:00', endTime: '23:30', daysOfWeek: [0] })
    ];
    const stats = withFreeTime(computeCategoryStats(acts, cats, [0], RANGO), capDia);
    expect(totalHours(stats)).toBe(16);          // 2h usadas + 14h de huecos
    expect(stats.find(s => s.key === '__free__')!.value).toBe(14); // huecos del rango, NO 22h
  });

  it('actividad parcialmente fuera del rango se recorta (no se descarta)', () => {
    // 6:30→8:00: solo 7:00→8:00 cuenta dentro del rango 7-23.
    const acts = [act({ startTime: '06:30', endTime: '08:00', daysOfWeek: [0] })];
    const stats = computeCategoryStats(acts, cats, [0], RANGO);
    expect(totalHours(stats)).toBe(1);
  });

  it('sin rango (compatibilidad) el día completo es la capacidad', () => {
    const acts = [act({ startTime: '08:00', endTime: '10:00', daysOfWeek: [0] })];
    const stats = withFreeTime(computeCategoryStats(acts, cats, [0]), 24);
    expect(stats.find(s => s.key === '__free__')!.value).toBe(22);
  });

  it('no añade libre si la ocupación cubre todo el rango', () => {
    const acts = [act({ startTime: '07:00', endTime: '23:00', daysOfWeek: [0] })];
    const stats = withFreeTime(computeCategoryStats(acts, cats, [0], RANGO), capDia);
    expect(stats.find(s => s.key === '__free__')).toBeUndefined();
  });

  it('con solapamientos el libre se calcula sobre ocupación real (sin dobles conteos)', () => {
    const acts = [
      act({ categoryId: 'c-rutina', startTime: '08:00', endTime: '10:00', daysOfWeek: [0] }),
      act({ categoryId: 'c-trabajar', startTime: '08:00', endTime: '10:00', daysOfWeek: [0] })
    ];
    const stats = withFreeTime(computeCategoryStats(acts, cats, [0], RANGO), capDia);
    // 2h reales cubiertas (1h + 1h repartidas), no 4h; huecos = 14h
    expect(stats).toHaveLength(3);
    expect(stats[2].key).toBe('__free__');
    expect(stats[2].value).toBe(14);
  });

  it('total con libre = capacidad exacta del rango', () => {
    const acts = [act({ startTime: '09:00', endTime: '09:30', daysOfWeek: [0] })];
    const stats = withFreeTime(computeCategoryStats(acts, cats, [0], RANGO), capDia);
    expect(totalHours(stats)).toBe(16);
  });
});

describe('formatHours', () => {
  it('formatea horas y minutos exactos', () => {
    expect(formatHours(7.5)).toBe('7h 30m');
    expect(formatHours(3)).toBe('3h');
    expect(formatHours(0.5)).toBe('30m');
    expect(formatHours(0)).toBe('0m');
  });

  it('evita residuos de flotantes', () => {
    expect(formatHours(15.799999999)).toBe('15h 48m');
  });
});
