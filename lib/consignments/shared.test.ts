import { describe, expect, it } from 'vitest';
import { addDays, daysLeft, dueState, groupActive, parseSerials, type ConsignmentRow } from './shared';

const row = (over: Partial<ConsignmentRow>): ConsignmentRow => ({
  id: '1', customer_id: 'c1', musteri: 'A', sorumlu: null, model: 'A920', serial_no: 'S1',
  consignment_date: '2026-12-01', duration_days: 30, due_date: '2026-12-31', contact_name: null,
  contact_gsm: null, status: 'active', closed_date: null, note: null, created_by_name: null, ...over,
});

describe('consignments shared', () => {
  it('computes due date and days left', () => {
    expect(addDays('2026-12-01', 30)).toBe('2026-12-31');
    expect(daysLeft('2026-12-31', '2026-12-14')).toBe(17);
  });
  it('classifies due state', () => {
    expect(dueState(row({ due_date: '2026-12-10' }), '2026-12-14')).toBe('overdue');
    expect(dueState(row({ due_date: '2026-12-20' }), '2026-12-14')).toBe('soon');
    expect(dueState(row({ due_date: '2027-03-01' }), '2026-12-14')).toBe('ok');
    expect(dueState(row({ status: 'returned', due_date: '2026-12-10' }), '2026-12-14')).toBe('closed');
  });
  it('parses serial lists without blanks or duplicates', () => {
    expect(parseSerials('S1\n s2 ,S1;\n\nS3')).toEqual(['S1', 's2', 'S3']);
    expect(parseSerials('A1 A2\tA3, A4')).toEqual(['A1', 'A2', 'A3', 'A4']);
  });
  it('groups only active devices', () => {
    const rows = [row({ id: '1' }), row({ id: '2', due_date: '2026-12-01' }), row({ id: '3', status: 'sold' }), row({ id: '4', customer_id: 'c2', musteri: 'B', model: 'a920 ' })];
    expect(groupActive(rows, 'customer', '2026-12-14')).toEqual([
      { key: 'c1', label: 'A', active: 2, overdue: 1 },
      { key: 'c2', label: 'B', active: 1, overdue: 0 },
    ]);
    expect(groupActive(rows, 'model', '2026-12-14')[0]).toMatchObject({ key: 'A920', active: 3 });
  });
});
