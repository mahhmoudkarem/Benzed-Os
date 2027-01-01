import { describe, expect, it } from 'vitest';
import { lastReportableDate } from './report-scheduler.service';

describe('lastReportableDate', () => {
  it('before the configured hour the finished day is not reportable yet', () => {
    // الساعة 6 الصبح، دلوقتي 2 الفجر → آخر يوم جاهز هو اللي قبله
    expect(lastReportableDate('2027-01-01', 6, 2)).toBe('2026-12-30');
  });

  it('at or after the configured hour yesterday becomes reportable', () => {
    expect(lastReportableDate('2027-01-01', 6, 6)).toBe('2026-12-31');
    expect(lastReportableDate('2027-01-01', 6, 23)).toBe('2026-12-31');
  });

  it('works across month and year boundaries', () => {
    expect(lastReportableDate('2027-03-01', 6, 9)).toBe('2027-02-28');
    expect(lastReportableDate('2027-01-01', 6, 0)).toBe('2026-12-30');
  });
});
