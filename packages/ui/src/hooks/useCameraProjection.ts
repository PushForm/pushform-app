// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright 2026 PushForm contributors
import { useCallback, useSyncExternalStore } from 'react';
import { useApp } from '../AppContext';

export function useCameraProjection() {
  const { viewport } = useApp();
  return useSyncExternalStore(
    useCallback((notify) => viewport.events.on('cameraChanged', notify), [viewport]),
    () => viewport.camera.getState().projection,
  );
}
