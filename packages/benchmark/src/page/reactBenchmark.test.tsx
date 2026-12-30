// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { DiscreteMetric, markPageReady, reactBenchmark } from './index';

afterEach(() => {
  delete window.benchmarkPage;
  vi.useRealTimers();
});

// A paused case still needs to record a metric for the runner to accept the sample.
const mounts = new DiscreteMetric('mounts');

it.each([
  { name: 'default mount', withInteraction: false, options: undefined, order: ['frame', 'mount'] },
  {
    name: 'recorded mount with interaction',
    withInteraction: true,
    options: { reactRecordingPaused: false },
    order: ['frame', 'mount', 'interaction'],
  },
  {
    name: 'paused with interaction',
    withInteraction: true,
    options: { reactRecordingPaused: true },
    order: ['mount', 'interaction', 'frame'],
  },
  {
    name: 'paused without interaction',
    withInteraction: false,
    options: { reactRecordingPaused: true },
    order: ['mount', 'frame'],
  },
])(
  'waits for the next frame only when recording the mount ($name)',
  async ({ name, withInteraction, options, order }) => {
    // Let the setup timer fire before the next animation frame, even on a busy machine.
    vi.useFakeTimers({ toFake: ['setTimeout', 'requestAnimationFrame'] });
    const events: string[] = [];
    function render() {
      events.push('mount');
      mounts.record(1);
      return <div />;
    }
    function interact() {
      events.push('interaction');
    }
    reactBenchmark(name, render, withInteraction ? interact : undefined, options);
    markPageReady();

    requestAnimationFrame(() => events.push('frame'));
    const sample = window.benchmarkPage!.sample(name);
    await vi.runAllTimersAsync();
    const metrics = await sample;

    expect(events).toEqual(order);
    expect(metrics['render:count']).toBe(options?.reactRecordingPaused ? undefined : 1);
  },
);
