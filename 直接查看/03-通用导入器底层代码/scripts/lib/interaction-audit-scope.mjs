import path from 'node:path';

export function resolveInteractionAuditScope(args = []) {
  const controlsOnly = args.includes('--controls-only');
  return {
    mode: controlsOnly ? 'controls-only' : 'full',
    inventoryAnchors: true,
    validateAnchorTargets: !controlsOnly,
    validateInternalTargets: !controlsOnly,
    requireInteractiveRuntime: !controlsOnly,
  };
}

export function resolveInteractionAuditDistRoot(root, configured = 'dist') {
  return path.resolve(root, configured);
}
