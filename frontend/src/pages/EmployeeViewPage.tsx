import { pageStyles } from "@/components/layout/PageLayout";
import { useEffect, useState, useMemo } from "react";
import { useParams, useNavigate, useLocation, useBlocker } from "react-router-dom";
import apiClient from "@/config/api.client";
import type { Employee } from "@/types/employee.types";
import { generateUniqueUsername } from "@/utils/usernameGenerator";
import { Loader2, User as UserIcon, Phone, Calendar, BadgeCheck, MapPin, Mail, Cake, ArrowRight, Save, Shield, Settings, Briefcase, Star, Trash2, ShieldCheck, UserX, AlertTriangle, CheckCircle2, RotateCcw, LogIn, MessageCircle, Building2, HeartHandshake, Clock } from "lucide-react";
import { useAuthContext } from "@/context/AuthContext";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Copy, Check } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { isAxiosError } from "axios";
import { cn, cleanUnitName, isValidIsraeliPhone, extractErrorMessage } from "@/lib/utils";
import * as endpoints from "@/config/employees.endpoints";
import { format } from "date-fns";
import { BirthdayGreetingsModal } from "@/components/dashboard/BirthdayGreetingsModal";
import { WhatsAppIcon } from "@/components/common/WhatsAppIcon";
import { motion, AnimatePresence } from "framer-motion";
import { LoadingScreen } from "@/components/layout/LoadingScreen";
import { UnitPicker, Field, EditField, Section, OrgTree, DeactivateConfirmModal, MobileProfileHeader, ActionFooter } from "@/components/employees/profile/EmployeeProfileParts";
import { DeletionRequestDialog, type DeletionRequest } from "@/components/employees/profile/DeletionRequestDialog";

export default function EmployeeViewPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { pathname } = useLocation();

  const { user } = useAuthContext();
  const isSupportAdmin = Boolean(
    user?.is_admin &&
    !user?.is_impersonated &&
    !localStorage.getItem("admin_token") &&
    (
      user?.username === "admin" ||
      user?.email === "admin@matzevet.gov.il" ||
      user?.role_name === "מנהל מערכת ראשי" ||
      (user?.first_name === "צוות" && user?.last_name === "תמיכה") ||
      user?.team_name === "צוות תמיכה" ||
      (!user?.commands_department_id && !user?.commands_section_id)
    )
  );
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [loading, setLoading] = useState(true);
  const [editMode, setEditMode] = useState(false);
  const [activeTab, setActiveTab] = useState("personal"); // personal | pro
  const [showBirthdayModal, setShowBirthdayModal] = useState(false);
  const [showDeactivateModal, setShowDeactivateModal] = useState(false);
  const [deactivatingLoading, setDeactivatingLoading] = useState(false);
  // Commanders ask the support team to delete; the support team deletes directly
  const [deletionRequest, setDeletionRequest] = useState<DeletionRequest | null>(null);
  const [showDeletionDialog, setShowDeletionDialog] = useState(false);
  const [deletionLoading, setDeletionLoading] = useState(false);
  const [deletionDialogKey, setDeletionDialogKey] = useState(0);
  const openDeletionDialog = () => {
    setDeletionDialogKey((k) => k + 1); // a fresh form each time it opens
    setShowDeletionDialog(true);
  };
  const [saving, setSaving] = useState(false);

  // Unsaved changes & Draft state
  const [hasRestoredDraft, setHasRestoredDraft] = useState(false);
  const [showUnsavedModal, setShowUnsavedModal] = useState(false);
  const [pendingNavigationPath, setPendingNavigationPath] = useState<
    string | null
  >(null);

  // Form State
  const [formData, setFormData] = useState<any>({});
  const [structure, setStructure] = useState<any[]>([]);
  const [serviceTypes, setServiceTypes] = useState<any[]>([]);
  const [selectedDeptId, setSelectedDeptId] = useState<string>("");
  const [selectedSectionId, setSelectedSectionId] = useState<string>("");
  const [createdCredentials, setCreatedCredentials] = useState<{
    name: string;
    user: string;
    pass: string;
    phone?: string;
  } | null>(null);
  const [copiedField, setCopiedField] = useState("");

  const fetchData = async () => {
    if (!id || id === "NaN" || id === "undefined" || id === "null") return;
    try {
      const [
        { data: empResponse },
        { data: structData },
        { data: serviceData },
      ] = await Promise.all([
        apiClient.get<any>(endpoints.getEmployeeByIdEndpoint(id as any)),
        apiClient.get("/employees/structure"),
        apiClient.get("/employees/service-types"),
      ]);
      const empRaw = empResponse?.data || empResponse;
      const is_active =
        empRaw?.is_active !== undefined
          ? Boolean(empRaw.is_active)
          : empRaw?.status === "ACTIVE";

      const realStruct =
        (structData as any)?.departments ||
        (structData as any)?.data ||
        structData;
      const structList = Array.isArray(realStruct) ? realStruct : [];

      const realService =
        (serviceData as any)?.service_types ||
        (serviceData as any)?.data ||
        serviceData;

      // Extract & resolve organizational hierarchy
      let resolvedDeptId = empRaw?.department_id ?? null;
      let resolvedDeptName = empRaw?.department_name ?? "";
      let resolvedSecId = empRaw?.section_id ?? null;
      let resolvedSecName = empRaw?.section_name ?? "";
      let resolvedTeamId = empRaw?.team_id ?? null;
      let resolvedTeamName = empRaw?.team_name ?? "";

      // If any ID is missing, resolve using org_unit_id against structList
      if ((!resolvedDeptId || !resolvedSecId) && empRaw?.org_unit_id && structList.length > 0) {
        const rawUnitStr = String(empRaw.org_unit_id).trim();
        let unitInt: number | null = null;
        if (/^\d+$/.test(rawUnitStr)) {
          unitInt = parseInt(rawUnitStr, 10);
        } else if (rawUnitStr.includes("-")) {
          const parts = rawUnitStr.split("-");
          const lastPart = parts[parts.length - 1];
          if (/^[0-9a-fA-F]+$/.test(lastPart)) {
            unitInt = parseInt(lastPart, 16);
          }
        }
        if (unitInt !== null) {
          for (const d of structList) {
            if (Number(d.id) === unitInt) {
              resolvedDeptId = resolvedDeptId ?? d.id;
              resolvedDeptName = resolvedDeptName || d.name;
              break;
            }
            for (const s of d.sections || []) {
              if (Number(s.id) === unitInt) {
                resolvedDeptId = resolvedDeptId ?? d.id;
                resolvedDeptName = resolvedDeptName || d.name;
                resolvedSecId = resolvedSecId ?? s.id;
                resolvedSecName = resolvedSecName || s.name;
                break;
              }
              for (const t of s.teams || []) {
                if (Number(t.id) === unitInt) {
                  resolvedDeptId = resolvedDeptId ?? d.id;
                  resolvedDeptName = resolvedDeptName || d.name;
                  resolvedSecId = resolvedSecId ?? s.id;
                  resolvedSecName = resolvedSecName || s.name;
                  resolvedTeamId = resolvedTeamId ?? t.id;
                  resolvedTeamName = resolvedTeamName || t.name;
                  break;
                }
              }
            }
          }
        }
      }

      // Populate names if we have IDs
      if (structList.length > 0) {
        for (const d of structList) {
          if (resolvedDeptId && String(d.id) === String(resolvedDeptId)) {
            if (!resolvedDeptName) resolvedDeptName = d.name;
          }
          for (const s of d.sections || []) {
            if (resolvedSecId && String(s.id) === String(resolvedSecId)) {
              if (!resolvedDeptId) resolvedDeptId = d.id;
              if (!resolvedDeptName) resolvedDeptName = d.name;
              if (!resolvedSecName) resolvedSecName = s.name;
            }
            for (const t of s.teams || []) {
              if (resolvedTeamId && String(t.id) === String(resolvedTeamId)) {
                if (!resolvedDeptId) resolvedDeptId = d.id;
                if (!resolvedDeptName) resolvedDeptName = d.name;
                if (!resolvedSecId) resolvedSecId = s.id;
                if (!resolvedSecName) resolvedSecName = s.name;
                if (!resolvedTeamName) resolvedTeamName = t.name;
              }
            }
          }
        }
      }

      const empData = {
        ...empRaw,
        department_id: resolvedDeptId,
        department_name: resolvedDeptName,
        section_id: resolvedSecId,
        section_name: resolvedSecName,
        team_id: resolvedTeamId,
        team_name: resolvedTeamName,
        phone_number: empRaw?.phone_number || empRaw?.phone || "",
        phone: empRaw?.phone || empRaw?.phone_number || "",
        email: empRaw?.email || empRaw?.personal_email || "",
        personal_email: empRaw?.personal_email || empRaw?.email || "",
        birth_date: empRaw?.birth_date || empRaw?.birthdate || "",
        birthdate: empRaw?.birthdate || empRaw?.birth_date || "",
        service_type: empRaw?.service_type || empRaw?.service_type_name || "",
        service_type_name: empRaw?.service_type_name || empRaw?.service_type || "",
        city: empRaw?.city || "",
        emergency_contact: empRaw?.emergency_contact || "",
        is_active,
        status: is_active ? "ACTIVE" : "INACTIVE",
      };

      setEmployee(empData);
      setStructure(structList);
      setServiceTypes(Array.isArray(realService) ? realService : []);

      // Check and restore draft from localStorage if available
      let initialForm = empData;
      try {
        const draftKey = `employee_edit_draft_${id}`;
        const savedDraftStr = localStorage.getItem(draftKey);
        if (savedDraftStr) {
          const parsed = JSON.parse(savedDraftStr);
          if (parsed && parsed._id === id && parsed.data) {
            initialForm = { ...empData, ...parsed.data };
            setHasRestoredDraft(true);
          }
        }
      } catch (e) {
        console.error("Failed to restore draft:", e);
      }

      // Init form
      setFormData(initialForm);
      setSelectedDeptId(initialForm?.department_id !== null && initialForm?.department_id !== undefined ? String(initialForm.department_id) : "");
      setSelectedSectionId(initialForm?.section_id !== null && initialForm?.section_id !== undefined ? String(initialForm.section_id) : "");
    } catch {
      toast.error("שגיאה בטעינת הנתונים");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [id]);

  useEffect(() => {
    if (pathname.includes("/edit/")) {
      setEditMode(true);
    } else {
      setEditMode(false);
    }
  }, [pathname]);

  const sections = useMemo(() => {
    if (!selectedDeptId) return [];
    return (
      structure.find((d) => d.id.toString() === selectedDeptId)?.sections || []
    );
  }, [selectedDeptId, structure]);

  const teams = useMemo(() => {
    if (!selectedSectionId) return [];
    return (
      sections.find((s: any) => s.id.toString() === selectedSectionId)?.teams ||
      []
    );
  }, [selectedSectionId, sections]);

  // Check if form has unsaved modifications
  const isDirty = useMemo(() => {
    if (!employee || !formData || !editMode) return false;
    const fields = [
      "first_name",
      "last_name",
      "phone",
      "phone_number",
      "email",
      "personal_email",
      "city",
      "birth_date",
      "birthdate",
      "gender",
      "service_type",
      "service_type_id",
      "service_type_name",
      "police_license",
      "security_clearance",
      "is_commander",
      "department_id",
      "section_id",
      "team_id",
      "enlistment_date",
      "discharge_date",
      "emergency_contact",
    ];
    return fields.some((f) => {
      const v1 =
        formData[f] !== undefined && formData[f] !== null
          ? String(formData[f]).trim()
          : "";
      const empValue = (employee as unknown as Record<string, unknown>)[f];
      const v2 =
        empValue !== undefined && empValue !== null
          ? String(empValue).trim()
          : "";
      return v1 !== v2;
    });
  }, [formData, employee, editMode]);

  // Auto-save draft to localStorage whenever formData changes while in edit mode
  useEffect(() => {
    if (!id || !editMode) return;
    const draftKey = `employee_edit_draft_${id}`;
    if (isDirty) {
      localStorage.setItem(
        draftKey,
        JSON.stringify({ _id: id, ts: Date.now(), data: formData }),
      );
    }
  }, [formData, isDirty, editMode, id]);

  // Browser refresh / leave window event handler
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirty && editMode) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty, editMode]);

  // Intercept any internal React Router navigation if there are unsaved changes in editMode
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    Boolean(
      isDirty && editMode && currentLocation.pathname !== nextLocation.pathname,
    ),
  );

  const isBlocked = blocker.state === "blocked";
  const showUnsavedPrompt = showUnsavedModal || isBlocked;

  const handleCancelEdit = () => {
    if (id) {
      localStorage.removeItem(`employee_edit_draft_${id}`);
    }
    setHasRestoredDraft(false);
    if (employee) {
      setFormData({ ...employee });
      setSelectedDeptId(employee?.department_id?.toString() || "");
      setSelectedSectionId(employee?.section_id?.toString() || "");
    }
    setEditMode(false);
    setShowUnsavedModal(false);
    if (blocker.state === "blocked") {
      blocker.reset();
    }
    navigate(`/employees/${id}`);
  };

  const handleSafeNavigation = (targetPath?: string) => {
    if (isDirty && editMode) {
      setPendingNavigationPath(targetPath || `/employees/${id}`);
      setShowUnsavedModal(true);
    } else {
      if (targetPath) {
        navigate(targetPath);
      } else {
        setEditMode(false);
        navigate(`/employees/${id}`);
      }
    }
  };

  const handleFieldChange = (field: string, value: any) => {
    setFormData((prev: any) => {
      const next = { ...prev, [field]: value };
      if (field === "phone_number") next.phone = value;
      if (field === "phone") next.phone_number = value;
      if (field === "email") next.personal_email = value;
      if (field === "personal_email") next.email = value;
      if (field === "birth_date") next.birthdate = value;
      if (field === "birthdate") next.birth_date = value;
      return next;
    });
  };

  const handleInlineFieldSave = async (field: string, value: string) => {
    if (!employee || !id) return;

    if (field === "phone_number" || field === "phone") {
      if (value && !isValidIsraeliPhone(value)) {
        toast.error("מספר הטלפון אינו תקין (לדוגמה: 0501234567)");
        return;
      }
    }

    const loadingToast = toast.loading("שומר...");
    try {
      const payload: Record<string, any> = { [field]: value };
      if (field === "phone_number" || field === "phone") {
        payload.phone = value;
        payload.phone_number = value;
      }
      if (field === "email" || field === "personal_email") {
        payload.personal_email = value;
        payload.email = value;
      }
      if (field === "birth_date" || field === "birthdate") {
        payload.birthdate = value;
        payload.birth_date = value;
      }

      const { data: res } = await apiClient.put(
        endpoints.updateEmployeeEndpoint(id as any),
        payload,
      );
      const updatedData = res?.data || res;
      if (updatedData && typeof updatedData === "object") {
        setEmployee((prev: any) => ({
          ...prev,
          ...updatedData,
          [field]: value,
          ...(field === "phone_number" || field === "phone"
            ? { phone: value, phone_number: value }
            : {}),
          ...(field === "email" || field === "personal_email"
            ? { email: value, personal_email: value }
            : {}),
          ...(field === "birth_date" || field === "birthdate"
            ? { birth_date: value, birthdate: value }
            : {}),
          ...(field === "service_type" || field === "service_type_name"
            ? { service_type: value, service_type_name: value }
            : {}),
        }));
        setFormData((prev: any) => ({
          ...prev,
          ...updatedData,
          [field]: value,
          ...(field === "phone_number" || field === "phone"
            ? { phone: value, phone_number: value }
            : {}),
          ...(field === "email" || field === "personal_email"
            ? { email: value, personal_email: value }
            : {}),
          ...(field === "birth_date" || field === "birthdate"
            ? { birth_date: value, birthdate: value }
            : {}),
          ...(field === "service_type" || field === "service_type_name"
            ? { service_type: value, service_type_name: value }
            : {}),
        }));
      }
      // If inline saved, clear draft for this field
      if (id) {
        localStorage.removeItem(`employee_edit_draft_${id}`);
        setHasRestoredDraft(false);
      }
      toast.success("השדה עודכן בהצלחה", { id: loadingToast });
      await fetchData();
    } catch {
      toast.error("שגיאה בעדכון השדה", { id: loadingToast });
    }
  };

  const handleImpersonate = async () => {
    if (!employee || !isSupportAdmin || employee.id === user?.id) return;
    if (
      !window.confirm(
        `האם אתה בטוח שברצונך להתחבר בתור ${employee.first_name} ${employee.last_name}?`,
      )
    )
      return;
    try {
      const { data } = await apiClient.post("/auth/impersonate", {
        target_id: employee.id,
      });
      if (data.success && data.token) {
        const currentToken = localStorage.getItem("token");
        if (currentToken && !localStorage.getItem("admin_token")) {
          localStorage.setItem("admin_token", currentToken);
        }
        localStorage.setItem("token", data.token);
        localStorage.removeItem("dashboard_filters");
        toast.success(
          `התחברת בהצלחה בתור ${employee.first_name} ${employee.last_name}`,
        );
        window.location.href = "/";
      }
    } catch (e: any) {
      toast.error(
        extractErrorMessage(e, "שגיאה בהתחברות כמשתמש"),
      );
    }
  };

  const handleSubmit = async () => {
    if (!employee) return;
    setSaving(true);

    const isNowCmd = Boolean(formData.is_commander);
    const wasCmd = Boolean(employee.is_commander);
    const isNewlyPromotedCommander = isNowCmd && !wasCmd;

    let payload: any = { ...formData };
    if (formData.phone_number !== undefined) {
      payload.phone = formData.phone_number;
      payload.phone_number = formData.phone_number;
    }
    if (formData.email !== undefined) {
      payload.personal_email = formData.email;
      payload.email = formData.email;
    }
    if (formData.birth_date !== undefined) {
      payload.birthdate = formData.birth_date;
      payload.birth_date = formData.birth_date;
    }

    const chosenServiceType =
      formData.service_type ||
      formData.service_type_name ||
      employee.service_type ||
      employee.service_type_name;
    if (chosenServiceType) {
      payload.service_type = chosenServiceType;
      payload.service_type_name = chosenServiceType;
    }

    // Organizational hierarchy payload
    const chosenDeptId =
      formData.department_id !== undefined && formData.department_id !== null && formData.department_id !== ""
        ? parseInt(String(formData.department_id), 10)
        : (selectedDeptId ? parseInt(selectedDeptId, 10) : null);

    const chosenSectionId =
      formData.section_id !== undefined && formData.section_id !== null && formData.section_id !== ""
        ? parseInt(String(formData.section_id), 10)
        : (selectedSectionId ? parseInt(selectedSectionId, 10) : null);

    const chosenTeamId =
      formData.team_id !== undefined && formData.team_id !== null && formData.team_id !== ""
        ? parseInt(String(formData.team_id), 10)
        : null;

    payload.department_id = chosenDeptId;
    payload.section_id = chosenSectionId;
    payload.team_id = chosenTeamId;

    const targetUnit = chosenTeamId || chosenSectionId || chosenDeptId;
    if (targetUnit) {
      payload.org_unit_id = `00000000-0000-0000-0000-${String(targetUnit).padStart(12, "0")}`;
    }

    if (isNewlyPromotedCommander) {
      // The server creates the account and returns its one-time password
      payload.username = generateUniqueUsername(
        formData.first_name || employee.first_name || "",
        formData.last_name || employee.last_name || "",
      );
    }

    try {
      const { data: res } = await apiClient.put(
        endpoints.updateEmployeeEndpoint(id!),
        payload,
      );

      const { account, ...updatedEntity } = (res?.data || res || {}) as any;
      if (updatedEntity && typeof updatedEntity === "object") {
        const syncedEntity = {
          ...employee,
          ...formData,
          ...updatedEntity,
          department_id: chosenDeptId,
          section_id: chosenSectionId,
          team_id: chosenTeamId,
          department_name: updatedEntity.department_name || formData.department_name || employee.department_name,
          section_name: updatedEntity.section_name || formData.section_name || employee.section_name,
          team_name: updatedEntity.team_name || formData.team_name || employee.team_name,
          service_type:
            updatedEntity.service_type ||
            updatedEntity.service_type_name ||
            chosenServiceType,
          service_type_name:
            updatedEntity.service_type_name ||
            updatedEntity.service_type ||
            chosenServiceType,
        };
        setEmployee((prev: any) => ({ ...prev, ...syncedEntity }));
        setFormData((prev: any) => ({ ...prev, ...syncedEntity }));
        setSelectedDeptId(chosenDeptId ? String(chosenDeptId) : "");
        setSelectedSectionId(chosenSectionId ? String(chosenSectionId) : "");
      }

      // Successfully saved - remove stored draft
      if (id) {
        localStorage.removeItem(`employee_edit_draft_${id}`);
        setHasRestoredDraft(false);
      }

      if (account) {
        setCreatedCredentials({
          name:
            formData.first_name && formData.last_name
              ? `${formData.first_name} ${formData.last_name}`
              : employee.dominant_name ||
                `${employee.first_name || ""} ${employee.last_name || ""}`,
          user: account.username,
          pass: account.temporary_password,
          phone:
            formData.phone ||
            formData.phone_number ||
            employee.phone ||
            employee.phone_number ||
            "",
        });
      } else {
        toast.success("כרטיס שוטר עודכן בהצלחה");
        await fetchData();
        setEditMode(false);
        navigate(`/employees/${id}`); // Back to non-edit URL
      }
    } catch (err) {
      toast.error(extractErrorMessage(err, "שגיאה בעדכון כרטיס שוטר"));
    } finally {
      setSaving(false);
    }
  };

  const loadDeletionRequest = async () => {
    if (!id || id === "NaN" || id === "undefined" || id === "null") return;
    try {
      const { data } = await apiClient.get<{ data: DeletionRequest | null }>(endpoints.employeeDeletionRequestEndpoint(id));
      setDeletionRequest(data?.data ?? null);
    } catch {
      setDeletionRequest(null);
    }
  };

  useEffect(() => {
    if (isSupportAdmin) return;
    loadDeletionRequest();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, isSupportAdmin]);

  const handleActiveToggleRequest = () => {
    if (!employee) return;
    const currentActive =
      employee.is_active !== undefined
        ? Boolean(employee.is_active)
        : (employee as any).status === "ACTIVE";

    if (currentActive) {
      setShowDeactivateModal(true);
    } else {
      if (!user?.is_admin) {
        toast.error("רק מנהל מערכת (אדמין) מוסמך להחזיר שוטר לא פעיל למערכת");
        return;
      }
      executeToggleActiveStatus(true);
    }
  };

  const executeToggleActiveStatus = async (targetNextActive?: boolean) => {
    const targetId = employee?.id || id;
    if (!targetId || targetId === "0") return;

    const currentActive =
      employee?.is_active !== undefined
        ? Boolean(employee.is_active)
        : (employee as any)?.status === "ACTIVE";
    const nextActive =
      targetNextActive !== undefined ? targetNextActive : !currentActive;

    setDeactivatingLoading(true);
    const loadingToast = toast.loading(
      nextActive ? "מחזיר שוטר למצב פעיל..." : "מעביר שוטר למצב לא פעיל...",
    );
    try {
      await apiClient.put(endpoints.updateEmployeeEndpoint(targetId), {
        ...(employee || {}),
        is_active: nextActive,
        status: nextActive ? "ACTIVE" : "INACTIVE",
      });
      toast.success(
        nextActive
          ? "השוטר הוחזר למצב פעיל בהצלחה"
          : "השוטר הועבר למצב לא פעיל",
        { id: loadingToast },
      );
      setShowDeactivateModal(false);
      await fetchData();
    } catch (err) {
      console.error("executeToggleActiveStatus error:", err);
      toast.error("שגיאה בעדכון סטטוס השוטר", { id: loadingToast });
    } finally {
      setDeactivatingLoading(false);
    }
  };

  if (loading) return <LoadingScreen />;
  if (!employee) return null;

  const isSupportUser =
    employee.username === "admin" ||
    (employee as any).personal_email === "admin@matzevet.gov.il" ||
    (employee as any).employee_number === "ADMIN" ||
    (employee.first_name === "צוות" && employee.last_name === "תמיכה") ||
    employee.team_name === "צוות תמיכה";

  const canDelete =
    !user?.is_temp_commander &&
    !isSupportUser &&
    String(employee.id) !== String(user?.id) &&
    (!employee.user_id || String(employee.user_id) !== String(user?.id)) &&
    Boolean(user?.is_commander || user?.is_admin);
  const deletionMode: "request" | "pending" | "direct" = isSupportAdmin
    ? "direct"
    : deletionRequest
      ? "pending"
      : "request";

  const handleDeletionSubmit = async (reason: string) => {
    if (!employee) return;
    setDeletionLoading(true);
    try {
      if (deletionMode === "direct") {
        await apiClient.delete(endpoints.deleteEmployeeEndpoint(employee.id));
        toast.success("השוטר נמחק מהמערכת");
        setShowDeletionDialog(false);
        navigate("/employees");
        return;
      }
      const { data } = await apiClient.post<{ data: DeletionRequest | null }>(
        endpoints.employeeDeletionRequestEndpoint(employee.id),
        { reason },
      );
      setDeletionRequest(data?.data ?? null);
      setShowDeletionDialog(false);
      toast.success("בקשת המחיקה נשלחה לאישור צוות התמיכה");
    } catch (err) {
      toast.error(extractErrorMessage(err, "שליחת הבקשה נכשלה"));
      if (isAxiosError(err) && err.response?.status === 409) loadDeletionRequest();
    } finally {
      setDeletionLoading(false);
    }
  };

  const handleDeletionWithdraw = async () => {
    if (!employee) return;
    setDeletionLoading(true);
    try {
      await apiClient.delete(endpoints.employeeDeletionRequestEndpoint(employee.id));
      setDeletionRequest(null);
      setShowDeletionDialog(false);
      toast.success("בקשת המחיקה בוטלה");
    } catch (err) {
      toast.error(extractErrorMessage(err, "ביטול הבקשה נכשל"));
      loadDeletionRequest();
    } finally {
      setDeletionLoading(false);
    }
  };

  const displayName = employee.dominant_name
    ? `${employee.dominant_name} ${employee.last_name}`
    : `${employee.first_name} ${employee.last_name}`;

  const isBirthdayToday = (() => {
    if (!employee.birth_date) return false;
    const today = new Date();
    const bd = new Date(employee.birth_date);
    return (
      today.getDate() === bd.getDate() && today.getMonth() === bd.getMonth()
    );
  })();

  const commanderTitle = (() => {
    if (!employee.is_commander) return null;
    if (employee.commands_team_id)
      return `מפקד חוליית ${cleanUnitName(employee.team_name)}`;
    if (employee.commands_section_id)
      return `מפקד מדור ${cleanUnitName(employee.section_name)}`;
    if (employee.commands_department_id)
      return `מפקד מחלקת ${cleanUnitName(employee.department_name)}`;
    return "מפקד";
  })();

  // Synchronized active organizational status (real-time during editMode & on view)
  const activeServiceTypeName = editMode
    ? (formData?.service_type ||
       formData?.service_type_name ||
       employee?.service_type_name ||
       employee?.service_type ||
       "")
    : (employee?.service_type_name ||
       employee?.service_type ||
       formData?.service_type ||
       formData?.service_type_name ||
       "");

  return (
    <div className="min-h-screen bg-slate-50/50 dark:bg-background" dir="rtl">
      <BirthdayGreetingsModal
        open={showBirthdayModal}
        onOpenChange={setShowBirthdayModal}
        targetEmployee={
          employee
            ? {
                id: employee.id,
                first_name: employee.first_name,
                last_name: employee.last_name,
                phone_number: employee.phone_number || "",
                birth_date: employee.birth_date,
                day: employee.birth_date
                  ? new Date(employee.birth_date).getDate()
                  : 1,
                month: employee.birth_date
                  ? new Date(employee.birth_date).getMonth() + 1
                  : 1,
              }
            : undefined
        }
      />

      <Dialog
        open={!!createdCredentials}
        onOpenChange={async () => {
          setCreatedCredentials(null);
          await fetchData();
          setEditMode(false);
          navigate(`/employees/${id}`);
        }}
      >
        <DialogContent
          className="sm:max-w-md bg-card/95 backdrop-blur-xl border-border/50 text-right p-0 overflow-hidden"
          dir="rtl"
        >
          <DialogHeader className="p-6 bg-primary/5 pb-4 border-b border-primary/10">
            <div className="w-12 h-10 rounded-full bg-emerald-500/10 text-emerald-600 flex items-center justify-center mx-auto mb-4">
              <Check className="w-6 h-6" />
            </div>
            <DialogTitle className="text-2xl font-black text-center text-primary mb-1">
              מינוי המפקד הושלם!
            </DialogTitle>
            <DialogDescription className="text-center font-bold text-muted-foreground">
              פרטי הגישה החדשים נוצרו בהצלחה
            </DialogDescription>
          </DialogHeader>

          <div className="p-6 space-y-6">
            <div className="bg-muted/50 rounded-2xl p-5 border border-border/50 space-y-4">
              <div>
                <Label className="text-xs font-bold text-muted-foreground uppercase tracking-widest mb-1.5 block">
                  שם משתמש
                </Label>
                <div className="flex items-center gap-2">
                  <div className="flex-1 bg-background border border-border/50 rounded-xl px-4 py-2.5 font-mono text-center font-black text-lg text-foreground tracking-widest select-all">
                    {createdCredentials?.user}
                  </div>
                  <Button
                    variant="outline"
                    size="icon"
                    className="h-[46px] w-[46px] border-border/50 shrink-0 text-muted-foreground hover:text-primary"
                    onClick={() => {
                      navigator.clipboard.writeText(
                        createdCredentials?.user || "",
                      );
                      setCopiedField("user");
                      setTimeout(() => setCopiedField(""), 2000);
                    }}
                  >
                    {copiedField === "user" ? (
                      <Check className="w-4 h-4 text-emerald-500" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                  </Button>
                </div>
              </div>

              <div>
                <Label className="text-xs font-bold text-muted-foreground uppercase tracking-widest mb-1.5 block">
                  סיסמה זמנית
                </Label>
                <div className="flex items-center gap-2">
                  <div className="flex-1 bg-background border border-border/50 rounded-xl px-4 py-2.5 font-mono text-center font-black text-lg text-foreground tracking-widest select-all">
                    {createdCredentials?.pass}
                  </div>
                  <Button
                    variant="outline"
                    size="icon"
                    className="h-[46px] w-[46px] border-border/50 shrink-0 text-muted-foreground hover:text-primary"
                    onClick={() => {
                      navigator.clipboard.writeText(
                        createdCredentials?.pass || "",
                      );
                      setCopiedField("pass");
                      setTimeout(() => setCopiedField(""), 2000);
                    }}
                  >
                    {copiedField === "pass" ? (
                      <Check className="w-4 h-4 text-emerald-500" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                  </Button>
                </div>
              </div>
            </div>

            <div className="bg-amber-500/5 border border-amber-500/10 rounded-2xl p-4 flex gap-3 text-right">
              <div className="p-2 bg-amber-500/10 rounded-xl h-fit">
                <Loader2 className="w-4 h-4 text-amber-600 animate-spin" />
              </div>
              <div>
                <p className="text-xs font-black text-amber-900 leading-tight">
                  דרישת החלפת סיסמה הופעלה
                </p>
                <p className="text-[10px] font-bold text-amber-600/80 mt-0.5 leading-tight">
                  בחיבורו הראשון של המפקד למערכת, הוא יידרש להחליף סיסמה זו
                  לסיסמה אישית משלו.
                </p>
              </div>
            </div>

            <div className="flex flex-col gap-3 pt-2">
              <Button
                onClick={async () => {
                  const fullMsg = `שלום ${createdCredentials?.name || ""},\nהוגדרת כמפקד במערכת.\n\nפרטי ההתחברות שלך:\nשם משתמש: ${createdCredentials?.user || ""}\nסיסמה זמנית: ${createdCredentials?.pass || ""}\n\n* בחיבור הראשון המערכת תדרוש ממך להחליף סיסמה.`;
                  try {
                    navigator.clipboard.writeText(fullMsg);
                  } catch (e) {
                    console.error("Clipboard copy error:", e);
                  }

                  let url = "";
                  const phone = createdCredentials?.phone?.trim();
                  if (phone) {
                    let formattedPhone = phone.replace(/\D/g, "");
                    if (
                      !formattedPhone.startsWith("972") &&
                      !formattedPhone.startsWith("1")
                    ) {
                      if (formattedPhone.startsWith("0")) {
                        formattedPhone = "972" + formattedPhone.substring(1);
                      } else {
                        formattedPhone = "972" + formattedPhone;
                      }
                    }
                    url = `https://wa.me/${formattedPhone}?text=${encodeURIComponent(fullMsg)}`;
                  } else {
                    url = `https://wa.me/?text=${encodeURIComponent(fullMsg)}`;
                  }

                  window.open(url, "_blank");
                  toast.success("פותח צ'אט בוואטסאפ...");
                  setCreatedCredentials(null);
                  await fetchData();
                  setEditMode(false);
                  navigate(`/employees/${id}`);
                }}
                className="w-full h-10 bg-emerald-600 hover:bg-[#128C7E] text-white gap-2"
              >
                <MessageCircle className="w-5 h-5 ml-1" />
                שליחת פרטי כניסה בוואטסאפ
              </Button>
              <Button
                variant="ghost"
                className="w-full h-10 text-muted-foreground hover:text-foreground"
                onClick={async () => {
                  setCreatedCredentials(null);
                  await fetchData();
                  setEditMode(false);
                  navigate(`/employees/${id}`);
                }}
              >
                סגירה
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Unsaved Changes Confirmation Modal */}
      <Dialog
        open={showUnsavedPrompt}
        onOpenChange={(open) => {
          if (!open) {
            setShowUnsavedModal(false);
            if (blocker.state === "blocked") {
              blocker.reset();
            }
          }
        }}
      >
        <DialogContent
          className="sm:max-w-md bg-card/95 backdrop-blur-xl border-border/50 text-right p-0 overflow-hidden"
          dir="rtl"
        >
          <DialogHeader className="p-6 bg-amber-500/5 pb-4 border-b border-amber-500/10">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto mb-3">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <DialogTitle className="text-xl font-black text-center text-foreground mb-1">
              שינויים שלא נשמרו
            </DialogTitle>
            <DialogDescription className="text-center font-bold text-muted-foreground text-sm">
              ביצעת שינויים בכרטיס השוטר שטרם נשמרו. כיצד ברצונך להמשיך?
            </DialogDescription>
          </DialogHeader>

          <div className="p-6 space-y-3">
            <Button
              className="w-full h-10 gap-2"
              onClick={async () => {
                setShowUnsavedModal(false);
                await handleSubmit();
                if (blocker.state === "blocked") {
                  blocker.proceed();
                } else if (pendingNavigationPath) {
                  navigate(pendingNavigationPath);
                }
              }}
            >
              <Save className="w-4 h-4" />
              שמור שינויים וצא
            </Button>

            <Button
              variant="destructive"
              className="w-full h-10 gap-2 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/20"
              onClick={() => {
                if (id) localStorage.removeItem(`employee_edit_draft_${id}`);
                setFormData(employee);
                setHasRestoredDraft(false);
                setShowUnsavedModal(false);
                setEditMode(false);
                toast.info("השינויים בוטלו");
                if (blocker.state === "blocked") {
                  blocker.proceed();
                } else {
                  navigate(pendingNavigationPath || `/employees/${id}`);
                }
              }}
            >
              <Trash2 className="w-4 h-4" />
              מחק טיוטה וצא ללא שמירה
            </Button>

            <Button
              variant="ghost"
              className="w-full h-10 text-muted-foreground hover:text-foreground"
              onClick={() => {
                setShowUnsavedModal(false);
                if (blocker.state === "blocked") {
                  blocker.reset();
                }
              }}
            >
              המשך עריכה
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <div className="w-full px-3 sm:px-6 lg:px-8 pt-2 sm:pt-6 pb-32 lg:pb-12 space-y-5 sm:space-y-7">
        {/* Top Header Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border/50 pb-4">
          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex items-center gap-2 text-sm sm:text-base font-medium text-muted-foreground">
              <button
                type="button"
                onClick={() =>
                  editMode ? handleCancelEdit() : handleSafeNavigation("/employees")
                }
                className="flex items-center gap-1.5 hover:text-foreground transition-colors cursor-pointer"
              >
                <ArrowRight className="w-4 h-4" />
                <span>{editMode ? "חזור לדף פרופיל" : "רשימת שוטרים"}</span>
              </button>
              <span>/</span>
              <span className="text-foreground font-semibold truncate max-w-[200px] sm:max-w-none">
                {displayName}
              </span>
            </div>

            {!employee.is_active && (
              <Badge
                variant="destructive"
                className="text-xs sm:text-sm font-bold px-2.5 py-0.5 rounded-md bg-destructive/10 text-destructive border-destructive/20"
              >
                לא פעיל
              </Badge>
            )}

            {commanderTitle && (
              <Badge
                variant="secondary"
                className="gap-1.5 font-semibold text-xs sm:text-sm py-0.5 px-2.5"
              >
                <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                {commanderTitle}
              </Badge>
            )}
          </div>

          {/* Desktop Actions Toolbar */}
          <div className="hidden sm:flex items-center gap-2 flex-wrap">
            {!editMode && isBirthdayToday && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowBirthdayModal(true)}
                className="bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50 h-9 gap-1.5"
              >
                <Cake className="w-4 h-4 text-amber-500" />
                <span>יום הולדת 🎂</span>
              </Button>
            )}

            {editMode ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleCancelEdit}
                  disabled={saving}
                  className="h-9 px-4"
                >
                  ביטול
                </Button>
                <Button
                  size="sm"
                  onClick={handleSubmit}
                  disabled={saving}
                  className="h-9 px-4 gap-1.5"
                >
                  {saving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  שמור שינויים
                </Button>
              </>
            ) : (
              <>
                {!user?.is_temp_commander && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => navigate(`/employees/edit/${id}`)}
                    className="h-9 px-3.5 gap-1.5"
                  >
                    <Settings className="w-3.5 h-3.5 text-muted-foreground" />
                    <span>עריכת פרופיל</span>
                  </Button>
                )}

                {isSupportAdmin && employee.id !== user?.id && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleImpersonate}
                    className="h-9 px-3.5 gap-1.5 text-primary hover:text-primary hover:bg-primary/5 border-primary/20"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>התחבר כמשתמש זה</span>
                  </Button>
                )}

                {employee.is_active ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleActiveToggleRequest}
                    className="h-9 px-3.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 border-rose-200 dark:border-rose-900/50 gap-1.5"
                  >
                    <UserX className="w-3.5 h-3.5" />
                    <span>העבר ללא פעיל</span>
                  </Button>
                ) : user?.is_admin ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleActiveToggleRequest}
                    className="h-9 px-3.5 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/50 gap-1.5"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>החזר לפעיל</span>
                  </Button>
                ) : null}

                {canDelete && (
                  deletionMode === "pending" ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={openDeletionDialog}
                      className="h-9 px-3.5 gap-1.5 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-900/50 hover:bg-amber-50 dark:hover:bg-amber-950/30"
                    >
                      <Clock className="w-3.5 h-3.5" />
                      <span>ממתין לאישור מחיקה</span>
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={openDeletionDialog}
                      className="h-9 px-3.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 border-rose-200 dark:border-rose-900/50 gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{deletionMode === "direct" ? "מחיקה" : "בקשת מחיקה"}</span>
                    </Button>
                  )
                )}
              </>
            )}
          </div>
        </div>

        {/* Mobile Profile Header */}
        <MobileProfileHeader
          employee={employee}
          displayName={displayName}
          commanderTitle={commanderTitle}
          serviceTypeName={activeServiceTypeName}
        />

        <div className="flex flex-col lg:flex-row gap-6 xl:gap-8 items-start">
          {/* ── DESKTOP SIDEBAR: PROFILE SUMMARY CARD ── */}
          <div className="hidden lg:block w-80 xl:w-96 shrink-0 lg:sticky lg:top-24 space-y-4">
            <div className="rounded-xl border border-border/50 bg-card p-6 xl:p-7 space-y-6 shadow-2xs">
              {/* Avatar & Basic Info */}
              <div className="flex flex-col items-center text-center">
                <div
                  className={cn(
                    "w-24 h-24 rounded-2xl flex items-center justify-center text-3xl font-black transition-all shadow-xs",
                    employee.is_active
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground",
                  )}
                >
                  {formData.first_name?.[0]}
                  {formData.last_name?.[0]}
                </div>

                <div className="mt-4 space-y-1">
                  <h2 className="text-xl xl:text-2xl font-bold text-foreground tracking-tight">
                    {editMode
                      ? `${formData.first_name || ""} ${formData.last_name || ""}`
                      : displayName}
                  </h2>
                  {commanderTitle && (
                    <p className="text-sm font-semibold text-primary flex items-center justify-center gap-1.5">
                      <Star className="w-3.5 h-3.5 fill-primary text-primary" />
                      {commanderTitle}
                    </p>
                  )}
                </div>

                {/* Direct Contact Icons */}
                {(employee.phone_number || employee.phone || employee.email || employee.personal_email) && (
                  <div className="flex items-center justify-center gap-2.5 mt-4">
                    {(employee.phone_number || employee.phone) && (
                      <>
                        <a
                          href={`tel:${employee.phone_number || employee.phone}`}
                          className="w-10 h-10 rounded-xl border border-border/60 bg-background flex items-center justify-center text-muted-foreground hover:text-foreground hover:border-border transition-colors cursor-pointer"
                          title={`התקשר: ${employee.phone_number || employee.phone}`}
                        >
                          <Phone className="w-4 h-4" />
                        </a>
                        <a
                          href={`https://wa.me/${(employee.phone_number || employee.phone || "").replace(/\D/g, "").startsWith("0") ? "972" + (employee.phone_number || employee.phone || "").replace(/\D/g, "").slice(1) : (employee.phone_number || employee.phone || "").replace(/\D/g, "")}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-10 h-10 rounded-xl border border-emerald-500/20 bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20 flex items-center justify-center transition-colors cursor-pointer"
                          title="וואטסאפ"
                        >
                          <WhatsAppIcon className="w-4 h-4" />
                        </a>
                      </>
                    )}
                    {(employee.email || employee.personal_email) && (
                      <a
                        href={`https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(employee.email || employee.personal_email || "")}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-10 h-10 rounded-xl border border-border/60 bg-background flex items-center justify-center text-muted-foreground hover:text-foreground hover:border-border transition-colors cursor-pointer"
                        title={`דוא"ל: ${employee.email || employee.personal_email}`}
                      >
                        <Mail className="w-4 h-4" />
                      </a>
                    )}
                  </div>
                )}
              </div>

              {/* Organization Hierarchy */}
              <div className="border-t border-border/50 pt-5 space-y-3.5 text-sm text-right">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground font-medium">מחלקה</span>
                  <span className="font-semibold text-foreground">
                    {cleanUnitName(
                      structure.find((d) => d.id.toString() === selectedDeptId)?.name ||
                      employee.department_name
                    ) || "—"}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground font-medium">מדור</span>
                  <span className="font-semibold text-foreground">
                    {cleanUnitName(
                      sections.find((s: any) => s.id.toString() === selectedSectionId)?.name ||
                      employee.section_name
                    ) || "—"}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground font-medium">חוליה</span>
                  <span className="font-semibold text-foreground">
                    {cleanUnitName(
                      teams.find((t: any) => t.id === formData.team_id)?.name ||
                      employee.team_name
                    ) || "—"}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground font-medium">מעמד ארגוני</span>
                  <span className="font-semibold text-foreground">
                    {activeServiceTypeName || "—"}
                  </span>
                </div>
              </div>

              {/* Quick Actions in Sidebar (only shown in edit mode to avoid duplication with top header) */}
              {editMode && (
                <div className="border-t border-border/50 pt-4 space-y-2">
                  <Button
                    onClick={handleSubmit}
                    disabled={saving}
                    className="w-full h-9 gap-2"
                  >
                    {saving ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Save className="w-4 h-4" />
                    )}
                    שמור שינויים
                  </Button>
                  <Button
                    variant="outline"
                    onClick={handleCancelEdit}
                    className="w-full h-9"
                  >
                    ביטול
                  </Button>
                </div>
              )}
            </div>
          </div>

          {/* ── MAIN CONTENT AREA ── */}
          <div className="flex-1 w-full min-w-0">
            {/* Tabs Navigation Header — same style as every page */}
            <div className={cn(pageStyles.tabs, "mx-0 mb-5")}>
              <button
                type="button"
                onClick={() => setActiveTab("personal")}
                className={cn(
                  pageStyles.tab, "justify-center",
                  activeTab === "personal"
                    ? pageStyles.tabActive
                    : pageStyles.tabInactive,
                )}
              >
                <UserIcon className="w-4 h-4" />
                <span>פרטים אישיים וקשר</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("pro")}
                className={cn(
                  pageStyles.tab, "justify-center",
                  activeTab === "pro"
                    ? pageStyles.tabActive
                    : pageStyles.tabInactive,
                )}
              >
                <Shield className="w-4 h-4" />
                <span>מקצועי והרשאות</span>
              </button>
            </div>

            {/* Restored Draft Banner */}
            {hasRestoredDraft && editMode && (
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-200 mb-6 shadow-xs">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-amber-500/20 flex items-center justify-center shrink-0">
                    <RotateCcw className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  </div>
                  <div>
                    <p className="text-sm font-bold">
                      שוחזרה טיוטה של נתונים שלא נשמרו
                    </p>
                    <p className="text-xs font-normal text-amber-800/80 dark:text-amber-300/80">
                      השינויים שביצעת נשמרו וממתינים לאישורך
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      if (id)
                        localStorage.removeItem(`employee_edit_draft_${id}`);
                      setFormData(employee);
                      setHasRestoredDraft(false);
                      toast.info("הטיוטה נמחקה ושוחזרו הנתונים המקוריים");
                    }}
                    className="h-8 bg-background border-amber-500/30 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10"
                  >
                    <Trash2 className="w-3.5 h-3.5 ml-1.5" />
                    בטל טיוטה ושחזר מקור
                  </Button>
                </div>
              </div>
            )}

            <AnimatePresence mode="wait">
              {!editMode ? (
                <motion.div
                  key="view"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2 }}
                  className="space-y-6"
                >
                  {/* PERSONAL TAB */}
                  {activeTab === "personal" && (
                    <div className="space-y-6 sm:space-y-7 max-sm:space-y-0 max-sm:divide-y max-sm:divide-border/50 max-sm:[&>*]:py-5 max-sm:[&>*:first-child]:pt-1">
                      <Section title="פרטים אישיים" icon={UserIcon}>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-5 sm:gap-8">
                          <Field
                            label="שם מלא *"
                            value={`${employee.first_name || ""} ${employee.last_name || ""}`}
                          />
                          <Field
                            label="עיר מגורים"
                            value={employee.city}
                            fieldKey="city"
                            onSave={handleInlineFieldSave}
                          />
                          <Field
                            label="מין"
                            value={
                              employee.gender === "male"
                                ? "גבר"
                                : employee.gender === "female"
                                  ? "אישה"
                                  : employee.gender
                            }
                          />
                          <Field
                            label="תאריך לידה"
                            value={
                              employee.birth_date
                                ? format(
                                    new Date(employee.birth_date),
                                    "dd/MM/yyyy",
                                  )
                                : null
                            }
                          />
                        </div>
                      </Section>

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 sm:gap-7 max-sm:gap-0 max-sm:divide-y max-sm:divide-border/50 max-sm:[&>*:not(:first-child)]:pt-5 max-sm:[&>*:not(:last-child)]:pb-5">
                        <Section title="פרטי קשר" icon={Phone}>
                          <div className="grid grid-cols-2 gap-x-4 gap-y-5 sm:gap-6">
                            <Field
                              label="טלפון נייד"
                              value={employee.phone_number || employee.phone}
                              mono
                              href={`tel:${employee.phone_number || employee.phone}`}
                              icon={Phone}
                              fieldKey="phone_number"
                              onSave={handleInlineFieldSave}
                            />
                            <Field
                              label="דואר אלקטרוני"
                              value={employee.email || employee.personal_email}
                              href={`mailto:${employee.email || employee.personal_email}`}
                              className="max-sm:col-span-2"
                              icon={Mail}
                              fieldKey="email"
                              onSave={handleInlineFieldSave}
                            />
                          </div>
                        </Section>

                        <Section
                          title="איש קשר לחירום"
                          icon={HeartHandshake}
                        >
                          <div className="grid grid-cols-2 gap-x-4 gap-y-5 sm:gap-6">
                            <Field
                              label="שם וקרבה"
                              value={
                                employee.emergency_contact
                                  ?.split("-")?.[0]
                                  ?.trim() || null
                              }
                              icon={UserIcon}
                              fieldKey="emergency_contact"
                              onSave={handleInlineFieldSave}
                            />
                            <Field
                              label="טלפון חירום"
                              value={
                                employee.emergency_contact
                                  ?.split("-")?.[1]
                                  ?.trim() || employee.emergency_contact
                              }
                              icon={Phone}
                              mono
                              href={`tel:${
                                employee.emergency_contact
                                  ?.split("-")?.[1]
                                  ?.trim() || employee.emergency_contact
                              }`}
                            />
                          </div>
                        </Section>
                      </div>
                    </div>
                  )}

                  {/* PRO TAB */}
                  {activeTab === "pro" && (
                    <div className="space-y-6 sm:space-y-7 max-sm:space-y-0 max-sm:divide-y max-sm:divide-border/50 max-sm:[&>*]:py-5 max-sm:[&>*:first-child]:pt-1">
                      <Section title="שיבוץ וסטטוס ארגוני" icon={Building2}>
                        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-6 md:gap-10">
                          <OrgTree
                            levels={[
                              { label: "מחלקה", value: cleanUnitName(employee.department_name) },
                              { label: "מדור", value: cleanUnitName(employee.section_name) },
                              { label: "חוליה", value: cleanUnitName(employee.team_name) },
                            ]}
                          />
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-5 sm:gap-8 max-sm:pt-5 max-sm:border-t max-sm:border-border/50">
                            <Field
                              label="מעמד ארגוני"
                              value={activeServiceTypeName || "לא הוגדר"}
                              icon={Briefcase}
                              className="max-sm:col-span-2"
                            />
                            <Field
                              label="תאריך גיוס"
                              value={
                                employee.enlistment_date
                                  ? format(new Date(employee.enlistment_date), "dd/MM/yyyy")
                                  : null
                              }
                              icon={Calendar}
                            />
                            <Field
                              label="תאריך שחרור"
                              value={
                                employee.discharge_date
                                  ? format(new Date(employee.discharge_date), "dd/MM/yyyy")
                                  : null
                              }
                              icon={Calendar}
                            />
                          </div>
                        </div>
                      </Section>

                      <Section title="הגדרות תפקיד והרשאות" icon={Shield}>
                        <div className="grid grid-cols-3 gap-x-3 gap-y-5 sm:gap-8">
                          <Field
                            label="דרגת פיקוד"
                            value={
                              employee.is_commander ? (
                                <Badge
                                  variant="secondary"
                                  className="gap-1.5 bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20 font-bold text-sm px-2.5 py-0.5"
                                >
                                  <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500" />
                                  מפקד
                                </Badge>
                              ) : (
                                <span className="text-muted-foreground font-medium text-sm sm:text-base">
                                  שוטר
                                </span>
                              )
                            }
                            icon={Shield}
                          />
                          <Field
                            label="רישיון משטרתי"
                            value={
                              employee.police_license ? (
                                <Badge
                                  variant="outline"
                                  className="gap-1.5 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20 font-bold text-sm px-2.5 py-0.5"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  אושר
                                </Badge>
                              ) : (
                                <span className="text-muted-foreground text-sm sm:text-base font-medium">
                                  לא אושר
                                </span>
                              )
                            }
                            icon={BadgeCheck}
                          />
                          <Field
                            label="סיווג ביטחוני"
                            value={
                              employee.security_clearance ? (
                                <Badge
                                  variant="outline"
                                  className="gap-1.5 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20 font-bold text-sm px-2.5 py-0.5"
                                >
                                  <ShieldCheck className="w-3.5 h-3.5" />
                                  אושר
                                </Badge>
                              ) : (
                                <span className="text-muted-foreground text-sm sm:text-base font-medium">
                                  לא אושר
                                </span>
                              )
                            }
                            icon={Shield}
                          />
                        </div>
                      </Section>
                    </div>
                  )}
                </motion.div>
              ) : (
                <motion.div
                  key="edit"
                  initial={{ opacity: 0, scale: 0.99 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 1.01 }}
                  className="space-y-6"
                >
                  {activeTab === "personal" && (
                    <div className="space-y-6">
                      <Section title="פרטים אישיים" icon={UserIcon}>
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                          <EditField label="שם פרטי *" icon={UserIcon}>
                            <Input
                              value={formData.first_name || ""}
                              onChange={(e) =>
                                handleFieldChange(
                                  "first_name",
                                  e.target.value,
                                )
                              }
                              className="h-9 font-medium text-sm bg-background border-border/60 rounded-lg"
                            />
                          </EditField>

                          <EditField label="שם משפחה *" icon={UserIcon}>
                            <Input
                              value={formData.last_name || ""}
                              onChange={(e) =>
                                handleFieldChange(
                                  "last_name",
                                  e.target.value,
                                )
                              }
                              className="h-9 font-medium text-sm bg-background border-border/60 rounded-lg"
                            />
                          </EditField>

                          <EditField label="עיר מגורים" icon={MapPin}>
                            <Input
                              value={formData.city || ""}
                              onChange={(e) =>
                                handleFieldChange("city", e.target.value)
                              }
                              className="h-9 font-medium text-sm bg-background border-border/60 rounded-lg"
                            />
                          </EditField>

                          <EditField label="מין" icon={UserIcon}>
                            <Select
                              value={formData.gender}
                              onValueChange={(val) =>
                                handleFieldChange("gender", val)
                              }
                            >
                              <SelectTrigger className="w-full h-9 font-medium text-sm bg-background border-border/60 rounded-lg">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent dir="rtl">
                                <SelectItem value="male">גבר</SelectItem>
                                <SelectItem value="female">אישה</SelectItem>
                              </SelectContent>
                            </Select>
                          </EditField>

                          <EditField label="תאריך לידה" icon={Calendar}>
                            <Input
                              type="date"
                              value={
                                formData.birth_date
                                  ? formData.birth_date.split("T")[0]
                                  : ""
                              }
                              onChange={(e) =>
                                handleFieldChange(
                                  "birth_date",
                                  e.target.value,
                                )
                              }
                              className="h-9 font-medium text-sm bg-background border-border/60 rounded-lg"
                            />
                          </EditField>
                        </div>
                      </Section>

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        <Section title="פרטי קשר" icon={Phone}>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <EditField label="טלפון נייד" icon={Phone}>
                              <Input
                                type="tel"
                                inputMode="tel"
                                value={formData.phone_number || ""}
                                onChange={(e) =>
                                  handleFieldChange(
                                    "phone_number",
                                    e.target.value,
                                  )
                                }
                                className="h-9 font-medium text-sm bg-background border-border/60 rounded-lg text-right"
                                dir="rtl"
                              />
                            </EditField>

                            <EditField label="אימייל" icon={Mail}>
                              <Input
                                value={formData.email || ""}
                                onChange={(e) =>
                                  handleFieldChange("email", e.target.value)
                                }
                                className="h-9 font-medium text-sm bg-background border-border/60 rounded-lg"
                                dir="ltr"
                              />
                            </EditField>
                          </div>
                        </Section>

                        <Section
                          title="איש קשר לחירום"
                          icon={HeartHandshake}
                        >
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <EditField label="שם וקרבה" icon={UserIcon}>
                              <Input
                                value={
                                  formData.emergency_contact
                                    ?.split("-")?.[0]
                                    ?.trim() || ""
                                }
                                onChange={(e) => {
                                  const [_, phone] = (
                                    formData.emergency_contact || ""
                                  )
                                    .split("-")
                                    .map((s: string) => s.trim());
                                  handleFieldChange(
                                    "emergency_contact",
                                    `${e.target.value} - ${phone || ""}`,
                                  );
                                }}
                                className="h-9 font-medium text-sm bg-background border-border/60 rounded-lg"
                              />
                            </EditField>
                            <EditField label="טלפון חירום" icon={Phone}>
                              <Input
                                type="tel"
                                inputMode="tel"
                                value={
                                  formData.emergency_contact
                                    ?.split("-")?.[1]
                                    ?.trim() || ""
                                }
                                onChange={(e) => {
                                  const [name, _] = (
                                    formData.emergency_contact || ""
                                  )
                                    .split("-")
                                    .map((s: string) => s.trim());
                                  handleFieldChange(
                                    "emergency_contact",
                                    `${name || ""} - ${e.target.value}`,
                                  );
                                }}
                                className="h-9 font-medium text-sm bg-background border-border/60 rounded-lg text-right"
                                dir="rtl"
                              />
                            </EditField>
                          </div>
                        </Section>
                      </div>
                    </div>
                  )}

                  {activeTab === "pro" && (
                    <div className="space-y-6">
                      <Section title="שיבוץ ארגוני" icon={Building2}>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                          {user && (
                            <>
                              <UnitPicker
                                label="מחלקה"
                                value={selectedDeptId}
                                options={structure}
                                onChange={(val: string) => {
                                  setSelectedDeptId(val);
                                  setSelectedSectionId("");
                                  const deptInt = val ? parseInt(val, 10) : null;
                                  handleFieldChange("department_id", deptInt);
                                  handleFieldChange("section_id", null);
                                  handleFieldChange("team_id", null);
                                  const foundDept = (Array.isArray(structure) ? structure : []).find(
                                    (d: any) => String(d.id) === String(val)
                                  );
                                  handleFieldChange("department_name", foundDept?.name || "");
                                  handleFieldChange("section_name", "");
                                  handleFieldChange("team_name", "");
                                }}
                                disabled={!user.is_admin && !user.is_division_commander}
                              />
                              <UnitPicker
                                label="מדור"
                                value={selectedSectionId}
                                options={sections}
                                onChange={(val: string) => {
                                  setSelectedSectionId(val);
                                  const secInt = val ? parseInt(val, 10) : null;
                                  handleFieldChange("section_id", secInt);
                                  handleFieldChange("team_id", null);
                                  const foundSec = (Array.isArray(sections) ? sections : []).find(
                                    (s: any) => String(s.id) === String(val)
                                  );
                                  handleFieldChange("section_name", foundSec?.name || "");
                                  handleFieldChange("team_name", "");
                                }}
                                disabled={
                                  !user.is_admin &&
                                  !user.is_division_commander &&
                                  !user.commands_department_id
                                }
                              />
                              <UnitPicker
                                label="חוליה"
                                value={formData.team_id !== null && formData.team_id !== undefined ? String(formData.team_id) : ""}
                                options={teams}
                                onChange={(val: string) => {
                                  const teamInt = val ? parseInt(val, 10) : null;
                                  handleFieldChange("team_id", teamInt);
                                  const foundTeam = (Array.isArray(teams) ? teams : []).find(
                                    (t: any) => String(t.id) === String(val)
                                  );
                                  handleFieldChange("team_name", foundTeam?.name || "");
                                }}
                                disabled={
                                  !user.is_admin &&
                                  !user.is_division_commander &&
                                  !user.commands_department_id &&
                                  !user.commands_section_id
                                }
                              />
                            </>
                          )}

                          <div className="space-y-1.5">
                            <Label className="text-xs font-semibold text-muted-foreground">
                              תאריך גיוס
                            </Label>
                            <Input
                              type="date"
                              value={
                                formData.enlistment_date
                                  ? formData.enlistment_date.split("T")[0]
                                  : ""
                              }
                              onChange={(e) =>
                                handleFieldChange(
                                  "enlistment_date",
                                  e.target.value,
                                )
                              }
                              className="h-9 font-medium text-sm bg-background border-border/60 rounded-lg"
                            />
                          </div>

                          <div className="space-y-1.5">
                            <Label className="text-xs font-semibold text-muted-foreground">
                              תאריך שחרור
                            </Label>
                            <Input
                              type="date"
                              value={
                                formData.discharge_date
                                  ? formData.discharge_date.split("T")[0]
                                  : ""
                              }
                              onChange={(e) =>
                                handleFieldChange(
                                  "discharge_date",
                                  e.target.value,
                                )
                              }
                              className="h-9 font-medium text-sm bg-background border-border/60 rounded-lg"
                            />
                          </div>
                        </div>
                      </Section>

                      <Section title="הגדרות תפקיד והרשאות" icon={Shield}>
                        <div className="space-y-4">
                          <div className="space-y-1.5 max-w-sm">
                            <Label className="text-xs font-semibold text-muted-foreground">
                              מעמד ארגוני
                            </Label>
                            <Select
                              value={
                                formData.service_type ||
                                formData.service_type_name ||
                                formData.service_type_id?.toString() ||
                                ""
                              }
                              onValueChange={(val) => {
                                const matched = (serviceTypes || []).find(
                                  (st: any) =>
                                    st.id?.toString() === val ||
                                    st.name === val ||
                                    st.code === val,
                                );
                                const nameVal = matched?.name || val;
                                handleFieldChange("service_type", nameVal);
                                handleFieldChange("service_type_name", nameVal);
                                handleFieldChange(
                                  "service_type_id",
                                  matched?.id || val,
                                );
                              }}
                            >
                              <SelectTrigger className="w-full h-9 rounded-lg font-medium text-sm bg-background border-border/60 text-right px-3 shadow-2xs hover:border-border transition-colors flex items-center justify-between">
                                <SelectValue placeholder="בחר מעמד ארגוני..." />
                              </SelectTrigger>
                              <SelectContent dir="rtl">
                                {(serviceTypes && serviceTypes.length > 0
                                  ? serviceTypes
                                  : [
                                      { id: "קבע", name: "קבע" },
                                      { id: "קבע - קצין", name: "קבע - קצין" },
                                      { id: "קבע - נגד", name: "קבע - נגד" },
                                      { id: "חובה", name: "חובה" },
                                      { id: 'שח"מ', name: 'שח"מ' },
                                      { id: 'שמ"ז', name: 'שמ"ז' },
                                      { id: "מילואים", name: "מילואים" },
                                      {
                                        id: 'אזרח עובד משטרה (אע"מ)',
                                        name: 'אזרח עובד משטרה (אע"מ)',
                                      },
                                      {
                                        id: "שירות לאומי",
                                        name: "שירות לאומי",
                                      },
                                      { id: "מתנדב", name: "מתנדב" },
                                      ...(user?.is_admin
                                        ? [
                                            {
                                              id: "מנהל מערכת",
                                              name: "מנהל מערכת",
                                            },
                                          ]
                                        : []),
                                    ]
                                )
                                  .filter(
                                    (st: any) =>
                                      user?.is_admin ||
                                      (st.name !== "מנהל מערכת" &&
                                        st.name !== "אדמין"),
                                  )
                                  .map((st: any) => (
                                    <SelectItem
                                      key={st.id || st.name}
                                      value={st.name || st.id?.toString()}
                                      className="font-medium text-sm py-2 cursor-pointer text-right"
                                    >
                                      <span>{st.name}</span>
                                    </SelectItem>
                                  ))}
                              </SelectContent>
                            </Select>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
                            <div className="flex items-center justify-between p-3.5 rounded-lg border border-border/60 bg-muted/20">
                              <span className="text-sm font-semibold text-foreground">
                                רישיון משטרתי
                              </span>
                              <Switch
                                checked={formData.police_license}
                                onCheckedChange={(val) =>
                                  handleFieldChange("police_license", val)
                                }
                              />
                            </div>

                            <div className="flex items-center justify-between p-3.5 rounded-lg border border-border/60 bg-muted/20">
                              <span className="text-sm font-semibold text-foreground">
                                סיווג ביטחוני
                              </span>
                              <Switch
                                checked={formData.security_clearance}
                                onCheckedChange={(val) =>
                                  handleFieldChange("security_clearance", val)
                                }
                              />
                            </div>

                            <div className="flex items-center justify-between p-3.5 rounded-lg border border-border/60 bg-muted/20">
                              <div className="flex flex-col">
                                <span className="text-sm font-semibold text-foreground">
                                  דרגת פיקוד
                                </span>
                                <span className="text-[11px] text-muted-foreground">
                                  סמכות ניהול שוטרים
                                </span>
                              </div>
                              <Switch
                                checked={formData.is_commander}
                                onCheckedChange={(val) =>
                                  handleFieldChange("is_commander", val)
                                }
                              />
                            </div>
                          </div>
                        </div>
                      </Section>
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      {/* Deactivate Confirmation Modal */}
      <DeactivateConfirmModal
        open={showDeactivateModal}
        onOpenChange={setShowDeactivateModal}
        employee={employee}
        onConfirm={() => executeToggleActiveStatus(false)}
        loading={deactivatingLoading}
      />

      <DeletionRequestDialog
        key={deletionDialogKey}
        open={showDeletionDialog}
        onOpenChange={setShowDeletionDialog}
        employeeName={displayName}
        mode={deletionMode}
        pending={deletionRequest}
        loading={deletionLoading}
        onSubmit={handleDeletionSubmit}
        onWithdraw={handleDeletionWithdraw}
      />

      {/* Sticky Bottom Bar for Mobile Actions */}
      <ActionFooter
        editMode={editMode}
        onEdit={() => navigate(`/employees/edit/${id}`)}
        onSave={handleSubmit}
        onCancel={handleCancelEdit}
        saving={saving}
        isActive={employee.is_active}
        onToggleActive={handleActiveToggleRequest}
        onDelete={canDelete ? openDeletionDialog : undefined}
        deletionPending={deletionMode === "pending"}
      />
    </div>
  );
}
