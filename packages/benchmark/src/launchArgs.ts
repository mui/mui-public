// Shared by every runner. `--expose-gc` lets the harness force GC between iterations; the
// backgrounding flags stop Chrome throttling the benchmark tab.
export const BENCHMARK_LAUNCH_ARGS = [
  '--js-flags=--expose-gc',
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
];

const JS_FLAGS = '--js-flags=';

/**
 * The launch flags, `base` followed by a caller's `extra`. Chromium keeps only the last
 * `--js-flags`, so a caller's V8 flags would silently drop `--expose-gc`, and with it the forced
 * GC between iterations: every `--js-flags` value is joined into one instead.
 */
export function withLaunchArgs(
  extra: readonly string[],
  base: readonly string[] = BENCHMARK_LAUNCH_ARGS,
): string[] {
  const all = [...base, ...extra];
  const jsFlags = all.filter((arg) => arg.startsWith(JS_FLAGS));
  const rest = all.filter((arg) => !arg.startsWith(JS_FLAGS));
  if (jsFlags.length === 0) {
    return rest;
  }
  return [`${JS_FLAGS}${jsFlags.map((arg) => arg.slice(JS_FLAGS.length)).join(' ')}`, ...rest];
}

/** The viewport every runner measures at. */
export const BENCHMARK_VIEWPORT = { width: 1920, height: 1080 };

const USE_ANGLE = '--use-angle=';

/**
 * A caller's launch flags, with the GPU backend Chromium renders with on `platform` when they name
 * none. Headless Chromium otherwise draws WebGL and rasterizes in software, which measures a
 * different renderer than users have: a 10k-bar WebGL highlight sweep took 5.4s of main-thread
 * time against 77ms on Metal. Metal is the default on macOS, where every machine has it. Other
 * platforms keep software rendering, as CI machines have no GPU to select.
 */
export function withGpuBackend(
  launchArgs: readonly string[],
  platform: NodeJS.Platform,
): readonly string[] {
  if (platform !== 'darwin' || launchArgs.some((arg) => arg.startsWith(USE_ANGLE))) {
    return launchArgs;
  }
  return [`${USE_ANGLE}metal`, ...launchArgs];
}
