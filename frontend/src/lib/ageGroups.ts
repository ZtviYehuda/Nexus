export const AGE_MIN = 18;
export const AGE_MAX = 67;

/** The age groups of the whole system. The dashboard API returns the same labels (AGE_GROUPS in workforce/routes.py). */
export const AGE_GROUPS = [
  { label: "18-25", min: AGE_MIN, max: 25 },
  { label: "26-35", min: 26, max: 35 },
  { label: "36-45", min: 36, max: 45 },
  { label: "46-67", min: 46, max: AGE_MAX },
];

export interface AgeRange {
  min?: number;
  max?: number;
}

/** Labels of the groups that make up the range exactly; empty when it cuts through a group or is not set. */
export const groupsInRange = ({ min, max }: AgeRange): string[] => {
  if (min === undefined && max === undefined) return [];
  const first = AGE_GROUPS.findIndex((group) => group.min === (min ?? AGE_MIN));
  const last = AGE_GROUPS.findIndex((group) => group.max === (max ?? AGE_MAX));
  return first < 0 || last < 0 ? [] : AGE_GROUPS.slice(first, last + 1).map((group) => group.label);
};

/** Adds or removes a group. The filter is one continuous range, so a group that would leave a gap replaces the selection. */
export const toggleAgeGroup = (range: AgeRange, label: string): AgeRange => {
  const clicked = AGE_GROUPS.find((group) => group.label === label);
  if (!clicked) return range;
  const selected = groupsInRange(range);
  const next = AGE_GROUPS.filter((group) => selected.includes(group.label) !== (group.label === label));
  if (next.length === 0) return {};
  const [first, last] = [next[0], next[next.length - 1]];
  const hasGap = AGE_GROUPS.indexOf(last) - AGE_GROUPS.indexOf(first) !== next.length - 1;
  return hasGap ? { min: clicked.min, max: clicked.max } : { min: first.min, max: last.max };
};
