import { createSettleGate } from './createSettleGate';

/**
 * The process-global default settle gate that page-level `CoordinatedLazy` swaps register
 * with when no explicit gate is supplied.
 * The page-wide layout-shift coordination (`layoutShiftGate`) aliases this same instance.
 * A demo's fallback-to-content swap and a code block's highlight swap then both feed one
 * signal that the page's initial swaps have settled, which `useCoordinated()` can await.
 *
 * It's inert until a client hook registers with it.
 * Nothing registers during SSR, so the shared module state can't leak across server
 * requests.
 */
export const pageSettleGate = createSettleGate();
