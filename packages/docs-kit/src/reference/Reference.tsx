import type * as React from 'react';
import type { ReferencePart } from './types.js';

export interface ReferenceProps {
  data: ReferencePart;
  hideDescription?: boolean;
  showAdditionalTypes?: string[];
}

interface ReferenceSlotProps extends Omit<ReferenceProps, 'data'> {
  data: ReferencePart | null;
  render: React.ComponentType<ReferenceProps>;
}

export function Reference({ render: Render, data, ...props }: ReferenceSlotProps) {
  if (data === null) {
    return <span>Loading API reference…</span>;
  }

  return <Render {...props} data={data} />;
}
