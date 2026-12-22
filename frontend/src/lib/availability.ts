/**
 * Which statuses each user counts as "זמינות מבצעית" (operational availability) on the dashboard.
 * The choice is saved in the user's preferences on the server, so it follows them to every device.
 * Until they choose, the statuses marked as presence in the status settings are used.
 */
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import apiClient from "@/config/api.client";
import { EMPLOYEES_PREFERENCES_ENDPOINT } from "@/config/employees.endpoints";
import { ATTENDANCE_STATUS_TYPES_ENDPOINT } from "@/config/attendance.endpoints";

export interface AvailabilityStatusType {
  id: string;
  name: string;
  color?: string;
  is_presence?: boolean;
  sub_statuses?: { id: string; name: string; is_presence?: boolean }[];
}

/** Used only if the status settings cannot be loaded */
const FALLBACK_AVAILABLE = ["משרד", "תגבור", "קורס", "יום יחידה"];
/** Group of employees with no report for the day, never counted as available */
export const UNREPORTED_STATUS = "לא דווח";

interface State {
  statusTypes: AvailabilityStatusType[];
  /** The user's saved choice, or null when they have not chosen */
  saved: string[] | null;
  loaded: boolean;
}

let state: State = { statusTypes: [], saved: null, loaded: false };
let loadedForToken: string | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

const setState = (next: Partial<State>) => {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const load = () => {
  const token = localStorage.getItem("token");
  if (loadedForToken === token && (state.loaded || loading)) return loading ?? Promise.resolve();
  loadedForToken = token;
  loading = Promise.allSettled([
    apiClient.get(ATTENDANCE_STATUS_TYPES_ENDPOINT),
    apiClient.get(EMPLOYEES_PREFERENCES_ENDPOINT),
  ]).then(([typesRes, prefsRes]) => {
    const typesData = typesRes.status === "fulfilled" ? typesRes.value.data : [];
    const statusTypes: AvailabilityStatusType[] = Array.isArray(typesData)
      ? typesData
      : Array.isArray(typesData?.status_types)
      ? typesData.status_types
      : [];
    const prefs = prefsRes.status === "fulfilled" ? prefsRes.value.data?.preferences : null;
    const saved = Array.isArray(prefs?.availability_statuses) ? prefs.availability_statuses : null;
    setState({ statusTypes, saved, loaded: true });
    loading = null;
  });
  return loading;
};

/** Status names counted as available when the user has not chosen: the presence statuses in the settings. */
const defaultNames = (types: AvailabilityStatusType[]) =>
  types.length > 0 ? types.filter((t) => t.is_presence).map((t) => t.name) : FALLBACK_AVAILABLE;

export function useAvailability() {
  const current = useSyncExternalStore(subscribe, () => state);

  useEffect(() => {
    load();
  }, []);

  const selected = useMemo(
    () => current.saved ?? defaultNames(current.statusTypes),
    [current.saved, current.statusTypes],
  );

  /** Chosen names plus the sub-statuses of chosen statuses ("מהבית" under "משרד") */
  const availableNames = useMemo(() => {
    const names = new Set(selected);
    current.statusTypes.forEach((t) => {
      if (names.has(t.name)) (t.sub_statuses || []).forEach((sub) => names.add(sub.name));
    });
    names.delete(UNREPORTED_STATUS);
    return names;
  }, [selected, current.statusTypes]);

  const isAvailable = useCallback(
    (statusName?: string | null) => !!statusName && availableNames.has(statusName.trim()),
    [availableNames],
  );

  /** Saves the choice for this user. null returns to the default. */
  const save = useCallback(async (names: string[] | null) => {
    try {
      await apiClient.put(EMPLOYEES_PREFERENCES_ENDPOINT, { availability_statuses: names });
      setState({ saved: names });
      return true;
    } catch (err) {
      console.error("Failed to save availability statuses", err);
      return false;
    }
  }, []);

  return {
    statusTypes: current.statusTypes,
    loaded: current.loaded,
    selected,
    isDefault: current.saved === null,
    defaultSelection: defaultNames(current.statusTypes),
    availableNames,
    isAvailable,
    save,
  };
}
