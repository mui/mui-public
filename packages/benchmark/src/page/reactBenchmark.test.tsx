// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { markPageReady, reactBenchmark } from './index';

afterEach(() => {
  delete window.benchmarkPage;
  vi.useRealTimers();
});

it.each([
  { name: 'render only', withInteraction: false, order: ['frame', 'mount'] },
  { name: 'with interaction', withInteraction: true, order: ['mount', 'interaction', 'frame'] },
])(
  'schedules the mount relative to the next frame ($name)',
  async ({ name, withInteraction, order }) => {
    // Let the setup timer fire before the next animation frame, even on a busy machine.
    vi.useFakeTimers({ toFake: ['setTimeout', 'requestAnimationFrame'] });
    const events: string[] = [];
    function render() {
      events.push('mount');
      return <div />;
    }
    function interact() {
      events.push('interaction');
    }
    reactBenchmark(name, render, withInteraction ? interact : undefined);
    markPageReady();

    requestAnimationFrame(() => events.push('frame'));
    const sample = window.benchmarkPage!.sample(name);
    await vi.runAllTimersAsync();
    await sample;

    expect(events).toEqual(order);
  },
);
