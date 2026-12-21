import { useSyncExternalStore } from 'react';

export interface DeviceCapabilities { isTouch: boolean; isIOS: boolean }

const NONE: DeviceCapabilities = { isTouch: false, isIOS: false };
let cached: DeviceCapabilities | null = null;

export function getDeviceCapabilities(): DeviceCapabilities {
  if (typeof window === 'undefined') return NONE;
  if (cached) return cached;
  const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  // iPadOS 13+ reports Macintosh UA — combine maxTouchPoints > 1 with Mac UA check
  const isIOS =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
  cached = { isTouch, isIOS };
  return cached;
}

const subscribe = () => () => {};

/**
 * The device's touch and iOS flags. Pages are pre-rendered at build time
 * (scripts/prerender.mjs), where there is no device: the server snapshot is
 * "neither", and React swaps in the real flags right after hydration.
 */
export function useDeviceCapabilities(): DeviceCapabilities {
  return useSyncExternalStore(subscribe, getDeviceCapabilities, () => NONE);
}
