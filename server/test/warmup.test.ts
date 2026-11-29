import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getShanghaiDateHour,
  parseWarmupHours,
  shouldWarmupUsage,
  type AgyUsageResponse,
} from '../src/warmup.js';

describe('warmup decision logic', () => {
  it('parseWarmupHours uses default 9,14,19 when undefined', () => {
    const hours = parseWarmupHours(undefined);
    assert.deepEqual([...hours].sort((a, b) => a - b), [9, 14, 19]);
  });

  it('parseWarmupHours parses valid hours and ignores invalid entries', () => {
    const hours = parseWarmupHours(' 0, 9, 23, 24, -1, abc, 14 ');
    assert.deepEqual([...hours].sort((a, b) => a - b), [0, 9, 14, 23]);
  });

  it('getShanghaiDateHour returns Asia/Shanghai dateKey and hour', () => {
    // 2026-11-29T01:30:00Z is 2026-11-29 09:30:00 in Asia/Shanghai (UTC+8)
    const { dateKey, hour } = getShanghaiDateHour(new Date('2026-11-29T01:30:00Z'));
    assert.equal(dateKey, '2026-11-29');
    assert.equal(hour, 9);
  });

  it('shouldWarmupUsage returns true when 5h bucket has remaining_fraction === 1 and no reset_time', () => {
    const usage: AgyUsageResponse = {
      command: {
        data: {
          groups: [
            {
              name: 'Gemini',
              buckets: [
                { window: '5h', remaining_fraction: 1, reset_time: null },
                { window: 'weekly', remaining_fraction: 0.5, reset_time: '2026-12-01T00:00:00Z' },
              ],
            },
          ],
        },
      },
    };
    assert.equal(shouldWarmupUsage(usage, Date.parse('2026-11-29T01:00:00Z')), true);
  });

  it('shouldWarmupUsage returns true when 5h bucket has remaining_fraction === 1 and reset_time <= now', () => {
    const nowMs = Date.parse('2026-11-29T01:00:00Z');
    const usage: AgyUsageResponse = {
      command: {
        data: {
          groups: [
            {
              name: 'Gemini',
              buckets: [
                { window: '5h', remaining_fraction: 1, reset_time: '2026-11-29T01:00:00Z' },
              ],
            },
          ],
        },
      },
    };
    assert.equal(shouldWarmupUsage(usage, nowMs), true);
  });

  it('shouldWarmupUsage returns false when 5h bucket reset_time is in the future', () => {
    const nowMs = Date.parse('2026-11-29T01:00:00Z');
    const usage: AgyUsageResponse = {
      command: {
        data: {
          groups: [
            {
              name: 'Gemini',
              buckets: [
                { window: '5h', remaining_fraction: 1, reset_time: '2026-11-29T05:00:00Z' },
              ],
            },
          ],
        },
      },
    };
    assert.equal(shouldWarmupUsage(usage, nowMs), false);
  });

  it('shouldWarmupUsage returns false when 5h bucket remaining_fraction < 1', () => {
    const usage: AgyUsageResponse = {
      command: {
        data: {
          groups: [
            {
              name: 'Gemini',
              buckets: [
                { window: '5h', remaining_fraction: 0.9, reset_time: null },
              ],
            },
          ],
        },
      },
    };
    assert.equal(shouldWarmupUsage(usage, Date.parse('2026-11-29T01:00:00Z')), false);
  });

  it('shouldWarmupUsage ignores weekly buckets even if remaining_fraction === 1', () => {
    const usage: AgyUsageResponse = {
      command: {
        data: {
          groups: [
            {
              name: 'Gemini',
              buckets: [
                { window: 'weekly', remaining_fraction: 1, reset_time: null },
              ],
            },
          ],
        },
      },
    };
    assert.equal(shouldWarmupUsage(usage, Date.parse('2026-11-29T01:00:00Z')), false);
  });
});
