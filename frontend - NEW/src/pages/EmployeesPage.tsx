import { useEffect, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { useEmployees } from "@/hooks/useEmployees";
import { EmployeeTable } from "@/components/employees/EmployeeTable";
import { pageStyles } from "@/components/layout/PageLayout";

export default function EmployeesPage() {
  const { employees, loading, fetchEmployees } = useEmployees();
  const [searchParams] = useSearchParams();

  useEffect(() => {
    fetchEmployees();
  }, [fetchEmployees]);

  const initialFilters = useMemo(() => {
    const filters: any = {};
    const dept = searchParams.get("dept");
    const section = searchParams.get("section");
    const team = searchParams.get("team");

    if (dept) filters.departments = [dept];
    if (section) filters.sections = [section];
    if (team) filters.teams = [team];

    return Object.keys(filters).length > 0 ? filters : undefined;
  }, [searchParams]);

  return (
    <div className={pageStyles.root}>
      <div className="space-y-4">
        <EmployeeTable
          employees={employees}
          loading={loading}
          fetchEmployees={fetchEmployees}
          initialFilters={initialFilters}
        />
      </div>
    </div>
  );
}
