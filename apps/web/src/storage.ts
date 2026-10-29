/**
 * One JSON value in localStorage. Storage can be missing or throw (private
 * mode, blocked site data, full quota): reads give null and writes are
 * dropped, and the game runs on without them.
 */
export function localJson<T>(key: string): { load(): T | null; save(value: T | null): void } {
  return {
    load: () => {
      try {
        const raw = localStorage.getItem(key);
        return raw ? (JSON.parse(raw) as T) : null;
      } catch {
        return null;
      }
    },
    save: (value) => {
      try {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, JSON.stringify(value));
      } catch {
        // Not saved; nothing else to do.
      }
    },
  };
}
