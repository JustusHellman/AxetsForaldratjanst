import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateFamilyTargets, generateShiftsFromTemplate, optimizeSchedule } from '../src/scheduler';
import { findScheduleWarnings } from '../src/scheduleWarnings';
import type { Family, ShiftType } from '../src/types';
import { rng } from './helpers';

const fam = (n: number, extra: Partial<Family>[] = []): Family[] =>
  Array.from({ length: n }, (_, i) => ({ id: `f${i}`, name: `Familj ${i}`, pointsMultiplier: 1, ...(extra[i] || {}) }));

test('deductions: others share the deducted hours (172 h, 8 families, -8 and -4)', () => {
  const families = fam(8, [{ hoursDeduction: 8 }, { hoursDeduction: 4 }]);
  const { targets, normal } = calculateFamilyTargets(families, 172);
  assert.equal(normal, 23);
  assert.equal(targets.f0, 15);
  assert.equal(targets.f1, 19);
  assert.equal(targets.f2, 23);
  const sum = Object.values(targets).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 172) < 1e-9);
});

test('deductions: no deductions = equal split; deduction bigger than share gives 0', () => {
  assert.equal(calculateFamilyTargets(fam(4), 100).normal, 25);
  const { targets, normal } = calculateFamilyTargets(fam(4, [{ hoursDeduction: 60 }]), 100);
  assert.equal(targets.f0, 0);
  assert.ok(Math.abs(normal - 100 / 3) < 1e-9);
  const sum = Object.values(targets).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 100) < 1e-9);
  const w = findScheduleWarnings(
    generateShiftsFromTemplate('2027-01-11', '2027-02-05', [{ id: 'a', dayOfWeek: 2, shiftTypeId: 's', startTime: '17:00', endTime: '19:00', slots: 1 }], [
      { id: 's', name: 'Städ', color: 'emerald', weight: 2, defaultStartTime: '17:00', defaultEndTime: '19:00' },
    ]),
    fam(4, [{ hoursDeduction: 60 }]),
    [{ id: 's', name: 'Städ', color: 'emerald', weight: 2, defaultStartTime: '17:00', defaultEndTime: '19:00' }],
    {}
  );
  assert.ok(w.some(x => x.kind === 'deductionCoversShare'));
});

test('deductions: the scheduler hits each family target (VT2027-like term)', () => {
  const types: ShiftType[] = [
    { id: 'fs', name: 'Föräldratjänst+städ', color: 'amber', weight: 4, defaultStartTime: '13:00', defaultEndTime: '17:00' },
    { id: 's', name: 'Städ', color: 'emerald', weight: 2, defaultStartTime: '17:00', defaultEndTime: '19:00' },
  ];
  const shifts = generateShiftsFromTemplate('2027-01-11', '2027-06-11', [
    { id: 'tue', dayOfWeek: 2, shiftTypeId: 's', startTime: '17:00', endTime: '19:00', slots: 1 },
    { id: 'wed', dayOfWeek: 3, shiftTypeId: 's', startTime: '17:00', endTime: '19:00', slots: 1 },
    { id: 'thu', dayOfWeek: 4, shiftTypeId: 'fs', startTime: '13:00', endTime: '17:00', slots: 1 },
  ], types);
  const families = fam(8, [{ hoursDeduction: 8, deductionLabel: 'Ekonomiansvarig' }, { hoursDeduction: 4 }]);
  const total = shifts.reduce((a, s) => a + (s.shiftTypeId === 'fs' ? 4 : 2), 0);
  const { targets } = calculateFamilyTargets(families, total);
  const res = optimizeSchedule(shifts, families, types, {}, '2027-01-11', '2027-06-11', { random: rng(3), timeBudgetMs: 400, minRestarts: 4 });
  for (const f of families) {
    const got = res.metrics.familyEvaluations[f.id].totalPoints;
    // Shifts are worth 2 or 4 h, so each family lands within 2 h of its target
    assert.ok(Math.abs(got - targets[f.id]) <= 2 + 1e-9, `${f.name}: got ${got}, target ${targets[f.id]}`);
  }
  assert.ok(res.metrics.familyEvaluations.f0.totalPoints < res.metrics.familyEvaluations.f2.totalPoints);
});

test('deductions: a family whose deduction covers its share gets no shifts', () => {
  const types: ShiftType[] = [{ id: 's', name: 'Städ', color: 'emerald', weight: 2, defaultStartTime: '17:00', defaultEndTime: '19:00' }];
  const shifts = generateShiftsFromTemplate('2027-01-11', '2027-03-05', [{ id: 'a', dayOfWeek: 2, shiftTypeId: 's', startTime: '17:00', endTime: '19:00', slots: 1 }], types);
  const families = fam(3, [{ hoursDeduction: 100 }]);
  const res = optimizeSchedule(shifts, families, types, {}, '2027-01-11', '2027-03-05', { random: rng(1), timeBudgetMs: 200 });
  assert.equal(res.assignments.filter(a => a.familyId === 'f0').length, 0);
  assert.equal(res.assignments.length, shifts.length);
  assert.equal(res.metrics.familyEvaluations.f0.totalShifts, 0);
});
