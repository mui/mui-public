import * as React from 'react';
import type { ReferenceProps } from '@mui/internal-docs-kit';

export function Reference({ data }: ReferenceProps) {
  if (data?.kind !== 'function') {
    return null;
  }

  const { parameters, returnValue } = data.signatures[0];
  const args = parameters.map(({ name, type }) => `${name}: ${type}`).join(', ');

  return <code>{`${data.name}(${args}): ${returnValue.type}`}</code>;
}
