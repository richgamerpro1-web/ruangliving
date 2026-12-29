import { useEffect, useState } from 'react';

/** State that is still there after the app was closed. */
export function useSaved<T>(key: string, initial: T, isValid: (value: unknown) => boolean) {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) || 'null');
      return isValid(saved) ? (saved as T) : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    localStorage.setItem(key, JSON.stringify(value));
  }, [key, value]);
  return [value, setValue] as const;
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
