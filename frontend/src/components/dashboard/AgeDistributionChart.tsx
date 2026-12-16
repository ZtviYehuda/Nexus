import { useMemo } from "react";
import { Users } from "lucide-react";
import { BarRow, DashboardCard, DashboardCardHeader, DashboardEmpty, dashboardStyles } from "./DashboardCard";

interface AgeDistributionChartProps {
  data: { range: string; count: number }[];
  averageAge: number;
  totalEmployees: number;
  onRangeSelect?: (range: string) => void;
  selectedRange?: string;
  selectedRanges?: string[];
  filterTags?: string[];
}

const minAge = (range: string) => parseInt(range.match(/\d+/)?.[0] ?? "0", 10);

export const AgeDistributionChart = ({
  data,
  averageAge,
  onRangeSelect,
  selectedRange = "all",
  selectedRanges = [],
  filterTags = [],
}: AgeDistributionChartProps) => {
  const groups = useMemo(() => {
    // The API may answer with a list or with a { range: count } object
    const list: { range: string; count: number }[] = Array.isArray(data)
      ? data
      : data && typeof data === "object"
      ? Object.entries(data).map(([range, count]) => ({ range, count: Number(count) || 0 }))
      : [];
    // Only age groups that actually have employees
    return list.filter((group) => group.count > 0).sort((a, b) => minAge(a.range) - minAge(b.range));
  }, [data]);

  const activeRanges =
    selectedRanges.length > 0 ? selectedRanges : selectedRange && selectedRange !== "all" ? [selectedRange] : [];
  const hasSelection = groups.some((group) => activeRanges.includes(group.range));
  const total = groups.reduce((sum, group) => sum + group.count, 0);
  const largest = Math.max(...groups.map((group) => group.count), 1);

  return (
    <DashboardCard id="age-distribution-card">
      <DashboardCardHeader title="חתך גילאים" subtitle="שוטרים לפי קבוצת גיל" tags={filterTags}>
        {averageAge > 0 && (
          <div className="flex items-baseline gap-1.5">
            <span className="text-xs text-muted-foreground">ממוצע</span>
            <span className={dashboardStyles.figure}>{averageAge}</span>
          </div>
        )}
      </DashboardCardHeader>

      {groups.length === 0 ? (
        <DashboardEmpty icon={Users} title="אין נתוני גיל להצגה" />
      ) : (
        <div className="flex-1 flex flex-col px-2 pt-2.5 pb-2.5 sm:px-3 sm:pt-3.5 sm:pb-4">
            {groups.map(({ range, count }) => {
              const selected = activeRanges.includes(range);
              return (
                <BarRow
                  key={range}
                  label={<bdi dir="ltr">{range.replace("-", "–")}</bdi>}
                  detail={`${Math.round((count / total) * 100)}%`}
                  value={count}
                  percent={(count / largest) * 100}
                  selected={selected}
                  dimmed={hasSelection && !selected}
                  onClick={onRangeSelect ? () => onRangeSelect(range) : undefined}
                />
              );
            })}
        </div>
      )}
    </DashboardCard>
  );
};
