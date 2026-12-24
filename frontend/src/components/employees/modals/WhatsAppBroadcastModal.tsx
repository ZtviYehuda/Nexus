import React, { useState, useMemo, useEffect, useCallback, useRef } from "react";
import apiClient, { authFetch } from "@/config/api.client";
import { getEndpoint, whatsappApi, type GatewayStatus } from "@/features/whatsapp/whatsappShared";
import { WhatsAppConnectDialog } from "@/features/whatsapp/WhatsAppConnectDialog";
import type { DepartmentNode } from "@/types/employee.types";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { AppModalContent, AppModalHeader, AppModalBody, AppModalFooter } from "@/components/common/AppModal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Users,
  Search,
  Send,
  Copy,
  Sparkles,
  MessageCircle,
  Plus,
  Trash2,
  Edit2,
  Loader2,
  CheckCircle2,
  Check,
  ChevronLeft,
  Zap,
  Bell,
} from "lucide-react";
import { useEmployees } from "@/hooks/useEmployees";
import { useAuthContext } from "@/context/AuthContext";
import { cn, getWhatsAppUrl } from "@/lib/utils";
import { toast } from "sonner";
import { AiMessageGeneratorContent } from "@/components/messaging/AiMessageGeneratorModal";

interface WhatsAppBroadcastModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface CustomGroup {
  id: string;
  name: string;
  link: string;
  createdAt?: string;
}


const TEMPLATE_PRESETS = [
  {
    id: "morning",
    label: "מסדר בוקר",
    text: "בוקר טוב לכולם, נא להשלים דיווחי נוכחות למסדר בוקר בהקדם. יום מוצלח!",
  },
  {
    id: "reminder",
    label: "תזכורת דיווח",
    text: "תזכורת: מי שטרם עדכן סטטוס נוכחות להיום, מתבקש לעדכן במערכת כעת.",
  },
  {
    id: "briefing",
    label: "תדריך מבצעי",
    text: "שימו לב: תדריך יחידתי יתקיים בשעה 09:00. נוכחות חובה לכל בעלי התפקידים.",
  },
  {
    id: "event",
    label: "אירוע יחידתי",
    text: "שלום לכולם, תזכורת לגבי האירוע היחידתי שיתקיים היום. נשמח לראותכם!",
  },
];

export const WhatsAppBroadcastModal: React.FC<WhatsAppBroadcastModalProps> = ({
  open,
  onOpenChange,
}) => {
  const { user } = useAuthContext();
  const { employees: rawEmployees, loading, fetchEmployees, getStructure } = useEmployees();
  const [structure, setStructure] = useState<DepartmentNode[]>([]);
  const employees = useMemo(() => (Array.isArray(rawEmployees) ? rawEmployees : []), [rawEmployees]);
  
  const [targetType, setTargetType] = useState<"employees" | "groups">("employees");
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [selectedGroupIds, setSelectedGroupIds] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState("");
  
  // WhatsApp Gateway Status
  const [gatewayStatus, setGatewayStatus] = useState<"connected" | "disconnected" | "checking">("checking");
  // The commander's own WhatsApp connection and the QR dialog
  const [gateway, setGateway] = useState<GatewayStatus | null>(null);
  const [showConnect, setShowConnect] = useState(false);
  const [isAutoSending, setIsAutoSending] = useState(false);
  const [autoSendProgress, setAutoSendProgress] = useState({ sent: 0, total: 0 });

  // Inline AI Generator View State
  const [showAiView, setShowAiView] = useState(false);
  // Two steps: 1 = who receives the message, 2 = what to send
  const [step, setStep] = useState<1 | 2>(1);
  const [sendingInApp, setSendingInApp] = useState(false);

  // Storage key matching WhatsAppBroadcastTab.tsx
  const customGroupsStorageKey = useMemo(() => {
    return `pikud360_custom_whatsapp_groups_${user?.id || user?.username || "default"}`;
  }, [user?.id, user?.username]);

  // Custom Groups & Unit Group Links
  const [customGroups, setCustomGroups] = useState<CustomGroup[]>([]);
  const [unitGroupLinks, setUnitGroupLinks] = useState<Record<string, string>>({});

  // Add/Edit Custom Group Modal State
  const [showAddGroupModal, setShowAddGroupModal] = useState(false);
  const [editingGroup, setEditingGroup] = useState<CustomGroup | null>(null);
  const [newGroupName, setNewGroupName] = useState("");
  const [newGroupLink, setNewGroupLink] = useState("");

  // Audience: whole unit, a hand-picked list, or WhatsApp groups
  type Audience = "all" | "pick" | "groups";
  const [audience, setAudience] = useState<Audience>("all");
  const [broadcastMode, setBroadcastMode] = useState(false);
  const [currentSendIndex, setCurrentSendIndex] = useState(0);

  // Check Gateway Connection Status
  const applyGateway = useCallback((data: GatewayStatus | null) => {
    setGateway(data);
    setGatewayStatus(data?.status === "connected" ? "connected" : "disconnected");
  }, []);

  const checkGatewayStatus = useCallback(async () => {
    try {
      let data = await whatsappApi.status();
      // A saved connection reconnects by itself; give it a moment
      for (let i = 0; i < 3 && data.status === "connecting" && data.persist && !data.qr; i++) {
        await new Promise((r) => setTimeout(r, 1200));
        data = await whatsappApi.status();
      }
      applyGateway(data);
    } catch {
      applyGateway(null);
    }
  }, [applyGateway]);

  // A one-time connection ends when the commander is done, however the dialog closes
  const gatewayRef = useRef<GatewayStatus | null>(null);
  useEffect(() => {
    gatewayRef.current = gateway;
  }, [gateway]);
  useEffect(() => {
    if (open) return;
    whatsappApi.endIfTemporary(gatewayRef.current);
    gatewayRef.current = null;
  }, [open]);

  const handleDisconnectWhatsApp = async () => {
    await whatsappApi.logout().catch(() => {});
    applyGateway(null);
    toast.info("הוואטסאפ נותק");
  };

  // Load stored custom groups & gateway status when modal opens
  const loadStoredGroups = useCallback(() => {
    try {
      let savedCustom = localStorage.getItem(customGroupsStorageKey);
      if (!savedCustom) {
        savedCustom =
          localStorage.getItem("pikud360_custom_whatsapp_groups_default") ||
          localStorage.getItem("pikud360_whatsapp_custom_groups");
      }
      if (savedCustom) {
        const parsed = JSON.parse(savedCustom);
        if (Array.isArray(parsed)) {
          setCustomGroups(parsed);
        }
      } else {
        setCustomGroups([]);
      }

      const savedUnitLinks = localStorage.getItem("pikud360_whatsapp_group_links");
      if (savedUnitLinks) {
        setUnitGroupLinks(JSON.parse(savedUnitLinks));
      }
    } catch (e) {
      console.error("Failed to load whatsapp groups in modal", e);
    }
  }, [customGroupsStorageKey]);

  useEffect(() => {
    if (open) {
      fetchEmployees();
      getStructure().then((s) => setStructure(Array.isArray(s) ? s : []));
      loadStoredGroups();
      checkGatewayStatus();
      setBroadcastMode(false);
      setShowAiView(false);
      setIsAutoSending(false);
      setCurrentSendIndex(0);
      setAudience("all");
      setStep(1);
      setTargetType("employees");
      setMessage("");
    }
  }, [open, fetchEmployees, getStructure, loadStoredGroups, checkGatewayStatus]);

  // Save/Persist Custom Groups to LocalStorage
  const saveCustomGroups = (groups: CustomGroup[]) => {
    setCustomGroups(groups);
    try {
      localStorage.setItem(customGroupsStorageKey, JSON.stringify(groups));
      localStorage.setItem("pikud360_whatsapp_custom_groups", JSON.stringify(groups));
    } catch (e) {
      console.error("Failed to save custom whatsapp groups", e);
    }
  };

  const handleSaveGroup = () => {
    if (!newGroupName.trim()) {
      toast.error("יש להזין שם קבוצה");
      return;
    }

    if (editingGroup) {
      const updated = customGroups.map((g) =>
        g.id === editingGroup.id
          ? { ...g, name: newGroupName.trim(), link: newGroupLink.trim() }
          : g
      );
      saveCustomGroups(updated);
      toast.success("קבוצת הוואטסאפ עודכנה בהצלחה");
    } else {
      const newGrp: CustomGroup = {
        id: `custom_${Date.now()}`,
        name: newGroupName.trim(),
        link: newGroupLink.trim(),
        createdAt: new Date().toISOString(),
      };
      saveCustomGroups([...customGroups, newGrp]);
      toast.success("קבוצה חדשה נוצרה בהצלחה");
    }

    setShowAddGroupModal(false);
    setEditingGroup(null);
    setNewGroupName("");
    setNewGroupLink("");
  };

  const handleDeleteGroup = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = customGroups.filter((g) => g.id !== id);
    saveCustomGroups(updated);
    const nextSelected = new Set(selectedGroupIds);
    nextSelected.delete(id);
    setSelectedGroupIds(nextSelected);
    toast.success("הקבוצה הוסרה בהצלחה");
  };

  const handleOpenEditGroup = (group: CustomGroup, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingGroup(group);
    setNewGroupName(group.name);
    setNewGroupLink(group.link || "");
    setShowAddGroupModal(true);
  };

  // Reset employee selection when loaded
  useEffect(() => {
    if (employees.length > 0) {
      const validIds = employees
        .filter((e) => !!e.phone_number)
        .map((e) => e.id);
      setSelectedIds(new Set(validIds));
    }
  }, [employees]);

  // Combine Unit Groups (Departments / Sections / Teams) with Custom Groups
  const allGroups = useMemo(() => {
    const list: Array<{ id: string; name: string; link: string; type: "custom" | "unit" }> = [];

    customGroups.forEach((cg) => {
      list.push({
        id: cg.id,
        name: cg.name,
        link: cg.link,
        type: "custom",
      });
    });

    if (Array.isArray(structure)) {
      structure.forEach((dept) => {
        const link = unitGroupLinks[`department_${dept.id}`] || "";
        list.push({
          id: `unit_dept_${dept.id}`,
          name: `מחלקת ${dept.name}`,
          link,
          type: "unit",
        });

        if (Array.isArray(dept.sections)) {
          dept.sections.forEach((sec) => {
            const secLink = unitGroupLinks[`section_${sec.id}`] || "";
            list.push({
              id: `unit_sec_${sec.id}`,
              name: `מדור ${sec.name}`,
              link: secLink,
              type: "unit",
            });

            if (Array.isArray(sec.teams)) {
              sec.teams.forEach((team) => {
                const teamLink = unitGroupLinks[`team_${team.id}`] || "";
                list.push({
                  id: `unit_team_${team.id}`,
                  name: `צוות ${team.name}`,
                  link: teamLink,
                  type: "unit",
                });
              });
            }
          });
        }
      });
    }

    return list;
  }, [customGroups, structure, unitGroupLinks]);

  const filteredEmployees = useMemo(() => {
    return employees.filter((emp) => {
      const matchesSearch =
        emp.first_name.toLowerCase().includes(search.toLowerCase()) ||
        emp.last_name.toLowerCase().includes(search.toLowerCase()) ||
        (emp.phone_number && emp.phone_number.includes(search));
      return matchesSearch;
    });
  }, [employees, search]);

  // Employees grouped by team (or section), for the picker list
  const [pickView, setPickView] = useState<"all" | "selected">("all");
  const employeeSections = useMemo(() => {
    const source = pickView === "selected" ? filteredEmployees.filter((e) => selectedIds.has(e.id)) : filteredEmployees;
    const map = new Map<string, typeof source>();
    source.forEach((emp) => {
      const key = emp.team_name || emp.section_name || emp.department_name || "ללא שיוך";
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(emp);
    });
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b, "he"));
  }, [filteredEmployees, pickView, selectedIds]);
  const toggleSection = (members: { id: number; phone_number?: string | null }[]) => {
    const ids = members.filter((m) => !!m.phone_number).map((m) => m.id);
    const allOn = ids.length > 0 && ids.every((id) => selectedIds.has(id));
    const next = new Set(selectedIds);
    ids.forEach((id) => (allOn ? next.delete(id) : next.add(id)));
    setSelectedIds(next);
  };

  const filteredGroups = useMemo(() => {
    return allGroups.filter((grp) =>
      grp.name.toLowerCase().includes(search.toLowerCase())
    );
  }, [allGroups, search]);

  const selectedEmployeesList = useMemo(() => {
    return employees.filter((e) => selectedIds.has(e.id) && !!e.phone_number);
  }, [employees, selectedIds]);

  const selectedGroupsList = useMemo(() => {
    return allGroups.filter((g) => selectedGroupIds.has(g.id));
  }, [allGroups, selectedGroupIds]);

  const toggleSelectEmployee = (id: number) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else {
      const emp = employees.find((e) => e.id === id);
      if (emp?.phone_number) {
        next.add(id);
      }
    }
    setSelectedIds(next);
  };

  const chooseAudience = (next: Audience) => {
    setAudience(next);
    setSearch("");
    setTargetType(next === "groups" ? "groups" : "employees");
    if (next === "all") setSelectedIds(new Set(employees.filter((e) => !!e.phone_number).map((e) => e.id)));
  };

  // In-app message + push to every selected employee (phone not needed).
  const inAppRecipients = useMemo(
    () =>
      employees
        .filter((e) => e.is_active !== false && (audience === "all" || selectedIds.has(e.id)))
        .map((e) => e.id),
    [employees, selectedIds, audience],
  );

  const handleSendInApp = async () => {
    if (!message.trim()) return toast.error("יש להזין תוכן להודעה");
    if (inAppRecipients.length === 0) return toast.error("לא נבחרו נמענים");
    setSendingInApp(true);
    try {
      await apiClient.post("/notifications/send", {
        recipient_ids: inAppRecipients,
        title: "הודעה יחידתית",
        description: message.trim(),
      });
      toast.success(`ההודעה נשלחה במערכת ל-${inAppRecipients.length} שוטרים`);
    } catch {
      toast.error("שליחת ההודעה במערכת נכשלה");
    } finally {
      setSendingInApp(false);
    }
  };

  const handleCopyMessage = async () => {
    if (!message.trim()) return;
    try {
      await navigator.clipboard.writeText(message);
      toast.success("ההודעה הועתקה");
    } catch {
      toast.error("ההעתקה נכשלה");
    }
  };

  const toggleSelectGroup = (id: string) => {
    const next = new Set(selectedGroupIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedGroupIds(next);
  };

  const toggleSelectAllEmployees = () => {
    const employeesWithPhone = employees.filter((e) => !!e.phone_number);
    if (
      selectedIds.size >= employeesWithPhone.length &&
      employeesWithPhone.length > 0
    ) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(employeesWithPhone.map((e) => e.id)));
    }
  };

  const toggleSelectAllGroups = () => {
    if (selectedGroupIds.size >= allGroups.length && allGroups.length > 0) {
      setSelectedGroupIds(new Set());
    } else {
      setSelectedGroupIds(new Set(allGroups.map((g) => g.id)));
    }
  };

  const handleCopyNumbers = () => {
    if (targetType === "employees") {
      const numbers = selectedEmployeesList.map((e) => e.phone_number).join(",");
      if (!numbers) {
        toast.error("לא נבחרו נמענים עם מספר טלפון");
        return;
      }
      navigator.clipboard.writeText(numbers);
      toast.success(`${selectedEmployeesList.length} מספרים הועתקו ללוח`);
    } else {
      const links = selectedGroupsList.map((g) => g.link).filter(Boolean).join("\n");
      if (!links) {
        toast.error("לא נבחרו קבוצות עם קישור תקין");
        return;
      }
      navigator.clipboard.writeText(links);
      toast.success(`${selectedGroupsList.length} קישורי קבוצות הועתקו ללוח`);
    }
  };

  // Start Sending (Automatic WhatsApp Gateway vs Manual Loop)
  const handleStartBroadcast = async () => {
    if (targetType === "employees" && selectedEmployeesList.length === 0) {
      toast.error("יש לבחור לפחות נמען אחד");
      return;
    }
    if (targetType === "groups" && selectedGroupsList.length === 0) {
      toast.error("יש לבחור לפחות קבוצה אחת");
      return;
    }

    if (!message.trim()) {
      toast.error("יש להקליד תוכן להודעה");
      return;
    }

    // 🌟 AUTOMATIC WHATSAPP GATEWAY SENDING (If WhatsApp service is connected!)
    if (gatewayStatus === "connected") {
      setIsAutoSending(true);

      try {
        if (targetType === "employees") {
          const targets = selectedEmployeesList.map((e) => e.phone_number!).filter(Boolean);
          setAutoSendProgress({ sent: 0, total: targets.length });

          const endpoint = getEndpoint("/api/whatsapp/broadcast");

          const res = await authFetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ targets, message: message.trim(), delayMs: 400 }),
          });
          const data = await res.json();

          if (data.success) {
            toast.success(`נשלחו בהצלחה ${data.results?.sent || targets.length} הודעות באופן אוטומטי! 🚀`);
            onOpenChange(false);
          } else {
            toast.error(`שגיאה בשידור האוטומטי: ${data.error || "נסה שנית"}`);
          }
        } else {
          // Automatic sending to WhatsApp Groups
          let sentCount = 0;
          const totalGroups = selectedGroupsList.length;
          setAutoSendProgress({ sent: 0, total: totalGroups });

          const endpoint = getEndpoint("/api/whatsapp/send");

          for (let i = 0; i < selectedGroupsList.length; i++) {
            const group = selectedGroupsList[i];
            if (group.link) {
              try {
                const res = await authFetch(endpoint, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ target: group.link, message: message.trim() }),
                });
                const data = await res.json();
                if (data.success) sentCount++;
              } catch (e) {
                console.error("Failed auto send to group", group.name, e);
              }
            }
            setAutoSendProgress({ sent: i + 1, total: totalGroups });
          }

          toast.success(`ההודעה נשלחה באופן אוטומטי ל-${sentCount} קבוצות וואטסאפ! 🚀`);
          onOpenChange(false);
        }
      } catch {
        toast.error("שגיאה בתקשורת עם שרת הוואטסאפ האוטומטי");
      } finally {
        setIsAutoSending(false);
      }
      return;
    }

    // Fallback: If gateway is disconnected, perform direct group opening or interactive send
    if (targetType === "groups") {
      let openedCount = 0;
      selectedGroupsList.forEach((group, index) => {
        if (group.link) {
          if (index === 0) {
            const win = window.open(group.link, "_blank");
            if (!win || win.closed || typeof win.closed === "undefined") {
              window.location.href = group.link;
            }
          } else {
            setTimeout(() => {
              window.open(group.link, "_blank");
            }, index * 400);
          }
          openedCount++;
        }
      });

      if (openedCount > 0) {
        toast.info(`הוואטסאפ אינו מחובר בסריקת QR. נפתחו ${openedCount} קבוצות בדפדפן. לסריקת קוד QR ושליחה אוטומטית לחץ על כפתור ה-QR 📱`);
      } else {
        toast.warning("הקבוצות שנבחרו אינן כוללות קישור וואטסאפ מוגדר");
      }
      onOpenChange(false);
      return;
    }

    if (selectedEmployeesList.length === 1) {
      const emp = selectedEmployeesList[0];
      const waUrl = getWhatsAppUrl(emp.phone_number, message);
      toast.success("טוען צ'אט לוואטסאפ...", { duration: 1500 });
      const win = window.open(waUrl, "_blank");
      if (!win || win.closed || typeof win.closed === "undefined") {
        window.location.href = waUrl;
      }
      onOpenChange(false);
      return;
    }

    setBroadcastMode(true);
    setCurrentSendIndex(0);
  };

  const handleSendNext = () => {
    if (currentSendIndex >= selectedEmployeesList.length) return;

    const emp = selectedEmployeesList[currentSendIndex];
    if (emp && emp.phone_number) {
      const waUrl = getWhatsAppUrl(emp.phone_number, message);
      const win = window.open(waUrl, "_blank");
      if (!win || win.closed || typeof win.closed === "undefined") {
        window.location.href = waUrl;
      }
    }

    if (currentSendIndex < selectedEmployeesList.length - 1) {
      setCurrentSendIndex((prev) => prev + 1);
    } else {
      toast.success("כל ההודעות בסבב נשלחו בהצלחה!");
      setBroadcastMode(false);
      onOpenChange(false);
    }
  };

  if (!user) return null;

  const phoneCount = employees.filter((e) => !!e.phone_number).length;
  const isGroups = audience === "groups";
  const waCount = isGroups ? selectedGroupsList.length : selectedEmployeesList.length;
  const canSend = message.trim().length > 0 && waCount > 0;
  const recipientCount = isGroups ? selectedGroupsList.length : Math.max(waCount, inAppRecipients.length);
  const recipientSummary = isGroups
    ? `${recipientCount} קבוצות`
    : audience === "all"
      ? `כל היחידה · ${recipientCount} שוטרים`
      : `${recipientCount} שוטרים נבחרו`;
  const autoMode = gatewayStatus === "connected";

  const waLabel = isGroups
    ? autoMode ? `שליחה אוטומטית ל-${waCount} קבוצות` : `פתיחת ${waCount} קבוצות בוואטסאפ`
    : autoMode ? `שליחה אוטומטית ל-${waCount}` : waCount === 1 ? "שליחה בוואטסאפ" : `שליחה בוואטסאפ ל-${waCount}`;

  const audienceOptions: { id: Audience; label: string; count: number; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: "all", label: "כל היחידה", count: phoneCount, icon: Users },
    { id: "pick", label: "בחירה", count: selectedIds.size, icon: CheckCircle2 },
    { id: "groups", label: "קבוצות", count: allGroups.length, icon: MessageCircle },
  ];

  const sectionLabel = "text-xs font-semibold text-muted-foreground";

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(val) => {
          if (!val) {
            setBroadcastMode(false);
            setShowAiView(false);
            setIsAutoSending(false);
          }
          onOpenChange(val);
        }}
      >
        <AppModalContent size="xl" className="h-[90dvh] sm:h-[min(740px,88vh)]">
          <AppModalHeader
            icon={Send}
            title="הודעה ליחידה"
            subtitle={
              <button
                type="button"
                onClick={() => (autoMode ? undefined : setShowConnect(true))}
                className={cn(
                  "mt-0.5 inline-flex items-center gap-1.5 text-xs font-medium",
                  autoMode ? "text-emerald-600 cursor-default" : "text-muted-foreground hover:text-primary",
                )}
              >
                <span className={cn("size-1.5 rounded-full", autoMode ? "bg-emerald-500" : "bg-muted-foreground/50")} />
                {gatewayStatus === "checking"
                  ? "בודק חיבור וואטסאפ..."
                  : autoMode
                    ? "וואטסאפ מחובר · שליחה אוטומטית"
                    : "וואטסאפ לא מחובר · לחצו לחיבור בסריקת QR"}
              </button>
            }
            action={
              autoMode ? (
                <Button variant="ghost" size="sm" onClick={handleDisconnectWhatsApp} className="h-8 text-xs text-muted-foreground">
                  נתק
                </Button>
              ) : undefined
            }
          />

          <AppModalBody className="p-4 sm:p-6 space-y-5">
            {isAutoSending ? (
              <div className="flex flex-col items-center justify-center py-12 text-center space-y-4">
                <Loader2 className="size-10 text-emerald-600 animate-spin" />
                <div>
                  <h3 className="text-lg font-bold">שולח הודעות...</h3>
                  <p className="text-sm text-muted-foreground">ההודעה נשלחת ברקע לנמענים שנבחרו</p>
                </div>
                {autoSendProgress.total > 0 && (
                  <div className="w-full max-w-xs space-y-1.5">
                    <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                      <div
                        className="h-full bg-emerald-500 transition-all"
                        style={{ width: `${(autoSendProgress.sent / autoSendProgress.total) * 100}%` }}
                      />
                    </div>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {autoSendProgress.sent} מתוך {autoSendProgress.total}
                    </p>
                  </div>
                )}
              </div>
            ) : broadcastMode ? (
              <div className="space-y-4 py-2">
                <div className="text-center space-y-1">
                  <h3 className="text-lg font-bold">שליחה אחד-אחד</h3>
                  <p className="text-sm text-muted-foreground">
                    כל לחיצה פותחת את הוואטסאפ של הנמען הבא עם ההודעה מוכנה
                  </p>
                </div>
                <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 transition-all"
                    style={{ width: `${(currentSendIndex / Math.max(1, selectedEmployeesList.length)) * 100}%` }}
                  />
                </div>
                <div className="rounded-2xl border border-border/50 bg-muted/20 p-4 text-sm whitespace-pre-wrap leading-relaxed max-h-60 overflow-y-auto">
                  {message}
                </div>
              </div>
            ) : showAiView ? (
              <AiMessageGeneratorContent
                onApplyMessage={(title, body) => {
                  setMessage(title?.trim() && !body.includes(title.trim()) ? `*${title.trim()}*\n\n${body}` : body);
                  setShowAiView(false);
                }}
                onCancel={() => setShowAiView(false)}
                showBackButton={true}
              />
            ) : (
              <>
                {/* Step indicator */}
                <div className="flex items-center gap-2" aria-label="שלבי שליחה">
                  {[
                    { n: 1 as const, label: "למי לשלוח" },
                    { n: 2 as const, label: "מה לשלוח" },
                  ].map(({ n, label }, idx) => (
                    <React.Fragment key={n}>
                      {idx > 0 && <div className={cn("h-px flex-1", step === 2 ? "bg-primary/50" : "bg-border")} />}
                      <button
                        type="button"
                        onClick={() => (n === 1 || recipientCount > 0) && setStep(n)}
                        className={cn(
                          "flex items-center gap-2 text-sm font-semibold transition-colors",
                          step === n ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <span
                          className={cn(
                            "size-6 rounded-full text-xs font-bold flex items-center justify-center",
                            step === n ? "bg-primary text-primary-foreground" : step > n ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground",
                          )}
                        >
                          {step > n ? <Check className="size-3.5" /> : n}
                        </span>
                        {label}
                      </button>
                    </React.Fragment>
                  ))}
                </div>

                {step === 2 && (
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-border/50 bg-muted/30 px-3.5 py-2.5">
                    <span className="text-sm">
                      <span className="text-muted-foreground">נמענים: </span>
                      <span className="font-semibold">{recipientSummary}</span>
                    </span>
                    <button type="button" onClick={() => setStep(1)} className="text-xs font-semibold text-primary hover:underline shrink-0">
                      שינוי
                    </button>
                  </div>
                )}

                {/* 1 — Who */}
                {step === 1 && <section className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className={sectionLabel}>בחירת נמענים</span>
                    {waCount > 0 && (
                      <button type="button" onClick={handleCopyNumbers} className="text-xs text-muted-foreground hover:text-primary inline-flex items-center gap-1">
                        <Copy className="size-3" />
                        {isGroups ? "העתק קישורים" : "העתק מספרים"}
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-1 rounded-2xl bg-muted/50 p-1">
                    {audienceOptions.map(({ id, label, count, icon: Icon }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => chooseAudience(id)}
                        aria-pressed={audience === id}
                        className={cn(
                          "flex items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-sm font-semibold transition-all",
                          audience === id ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <Icon className="size-4 shrink-0 max-sm:hidden" aria-hidden="true" />
                        <span className="truncate">{label}</span>
                        <span className={cn("text-xs tabular-nums", audience === id ? "text-primary" : "opacity-60")}>{count}</span>
                      </button>
                    ))}
                  </div>

                  {audience === "all" && (
                    <p className="text-xs text-muted-foreground px-1">
                      ההודעה תישלח ל-{phoneCount} השוטרים ביחידה שיש להם מספר טלפון
                    </p>
                  )}

                  {audience !== "all" && (
                    <div className="rounded-2xl border border-border/50 overflow-hidden">
                      <div className="flex items-center gap-2 border-b border-border/40 px-3">
                        <Search className="size-4 text-muted-foreground shrink-0" />
                        <input
                          value={search}
                          onChange={(e) => setSearch(e.target.value)}
                          placeholder={isGroups ? "חיפוש קבוצה" : "חיפוש שוטר"}
                          className="h-10 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                        />
                        <button
                          type="button"
                          onClick={isGroups ? toggleSelectAllGroups : toggleSelectAllEmployees}
                          className="text-xs font-semibold text-primary shrink-0"
                        >
                          {(isGroups ? selectedGroupIds.size >= allGroups.length && allGroups.length > 0 : selectedIds.size >= phoneCount && phoneCount > 0)
                            ? "נקה הכל"
                            : "בחר הכל"}
                        </button>
                        {isGroups && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingGroup(null);
                              setNewGroupName("");
                              setNewGroupLink("");
                              setShowAddGroupModal(true);
                            }}
                            className="text-xs font-semibold text-primary shrink-0 inline-flex items-center gap-0.5 border-r border-border/50 pr-2"
                          >
                            <Plus className="size-3.5" /> חדשה
                          </button>
                        )}
                      </div>
                      {!isGroups && (
                        <div className="flex items-center gap-1 px-3 py-2 border-b border-border/40 bg-muted/20">
                          {([
                            { id: "all", label: "כל השוטרים", count: employees.length },
                            { id: "selected", label: "נבחרו", count: selectedIds.size },
                          ] as const).map((v) => (
                            <button
                              key={v.id}
                              type="button"
                              onClick={() => setPickView(v.id)}
                              className={cn(
                                "h-7 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer",
                                pickView === v.id ? "bg-background text-foreground shadow-sm border border-border/60" : "text-muted-foreground hover:text-foreground",
                              )}
                            >
                              {v.label}
                              <span className="tabular-nums text-[11px] text-muted-foreground">{v.count}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      <div className={cn("overflow-y-auto custom-scrollbar", isGroups ? "max-h-56 divide-y divide-border/30" : "max-h-[min(340px,42vh)]")}>
                        {loading && !isGroups ? (
                          <div className="flex justify-center py-6"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>
                        ) : isGroups ? (
                          filteredGroups.length === 0 ? (
                            <p className="py-6 text-center text-sm text-muted-foreground">אין קבוצות</p>
                          ) : (
                            filteredGroups.map((g) => {
                              const on = selectedGroupIds.has(g.id);
                              const custom = customGroups.find((c) => c.id === g.id);
                              return (
                                <div
                                  key={g.id}
                                  role="checkbox"
                                  aria-checked={on}
                                  tabIndex={0}
                                  onClick={() => toggleSelectGroup(g.id)}
                                  onKeyDown={(e) => (e.key === " " || e.key === "Enter") && toggleSelectGroup(g.id)}
                                  className={cn("flex items-center gap-3 px-3 py-2.5 cursor-pointer transition-colors", on ? "bg-primary/5" : "hover:bg-muted/40")}
                                >
                                  <Checkbox checked={on} className="pointer-events-none" />
                                  <div className="min-w-0 flex-1">
                                    <p className="text-sm font-medium truncate">{g.name}</p>
                                    <p className={cn("text-xs truncate", g.link ? "text-muted-foreground" : "text-amber-600")} dir={g.link ? "ltr" : undefined}>
                                      {g.link ? g.link.replace(/^https?:\/\//, "") : "ללא קישור"}
                                    </p>
                                  </div>
                                  {custom && (
                                    <div className="flex shrink-0">
                                      <button type="button" aria-label="עריכה" onClick={(e) => handleOpenEditGroup(custom, e)} className="p-1.5 text-muted-foreground hover:text-foreground">
                                        <Edit2 className="size-3.5" />
                                      </button>
                                      <button type="button" aria-label="מחיקה" onClick={(e) => handleDeleteGroup(custom.id, e)} className="p-1.5 text-muted-foreground hover:text-destructive">
                                        <Trash2 className="size-3.5" />
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            })
                          )
                        ) : employeeSections.length === 0 ? (
                          <p className="py-8 text-center text-sm text-muted-foreground">
                            {pickView === "selected" ? "עוד לא נבחרו שוטרים" : "לא נמצאו שוטרים"}
                          </p>
                        ) : (
                          employeeSections.map(([sectionName, members]) => {
                            const withPhone = members.filter((m) => !!m.phone_number);
                            const onCount = withPhone.filter((m) => selectedIds.has(m.id)).length;
                            const allOn = withPhone.length > 0 && onCount === withPhone.length;
                            return (
                              <section key={sectionName}>
                                <div className="sticky top-0 z-10 flex items-center justify-between gap-2 px-3 py-1.5 bg-background/95 backdrop-blur-sm border-b border-border/40">
                                  <span className="flex items-center gap-2 min-w-0 text-xs font-bold text-foreground/80">
                                    <span className="truncate">{sectionName}</span>
                                    <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground tabular-nums" dir="ltr">
                                      {onCount}/{withPhone.length}
                                    </span>
                                  </span>
                                  {withPhone.length > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => toggleSection(members)}
                                      className="text-[11px] font-semibold text-primary hover:underline shrink-0"
                                    >
                                      {allOn ? "בטל בחירה" : "בחר את כולם"}
                                    </button>
                                  )}
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 p-2">
                                  {members.map((emp) => {
                                    const on = selectedIds.has(emp.id);
                                    const noPhone = !emp.phone_number;
                                    return (
                                      <div
                                        key={emp.id}
                                        role="checkbox"
                                        aria-checked={on}
                                        aria-disabled={noPhone}
                                        tabIndex={noPhone ? -1 : 0}
                                        onClick={() => !noPhone && toggleSelectEmployee(emp.id)}
                                        onKeyDown={(e) => !noPhone && (e.key === " " || e.key === "Enter") && toggleSelectEmployee(emp.id)}
                                        className={cn(
                                          "flex items-center gap-2.5 rounded-xl border px-2.5 py-2 transition-all",
                                          noPhone ? "opacity-50 border-transparent" : "cursor-pointer",
                                          on ? "border-primary/40 bg-primary/5" : !noPhone && "border-border/40 hover:border-border hover:bg-muted/40",
                                        )}
                                      >
                                        <span
                                          className={cn(
                                            "size-8 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 transition-colors",
                                            on ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
                                          )}
                                        >
                                          {on ? <Check className="size-4" /> : `${emp.first_name?.[0] ?? ""}${emp.last_name?.[0] ?? ""}`}
                                        </span>
                                        <div className="min-w-0 flex-1">
                                          <p className="text-sm font-medium truncate leading-tight">{emp.first_name} {emp.last_name}</p>
                                          <p className="text-[11px] text-muted-foreground tabular-nums truncate text-right" dir={noPhone ? undefined : "ltr"}>
                                            {emp.phone_number || "אין טלפון"}
                                          </p>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </section>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </section>}

                {/* 2 — What */}
                {step === 2 && <section className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className={sectionLabel}>ההודעה</span>
                    <span className="text-xs text-muted-foreground tabular-nums">{message.length} תווים</span>
                  </div>
                  <div className="rounded-2xl border border-border/60 bg-card focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/10 transition-all">
                    <Textarea
                      placeholder="כתבו את ההודעה, או תנו ל-AI לנסח אותה בשבילכם"
                      className="min-h-[150px] sm:min-h-[170px] resize-none border-0 bg-transparent shadow-none focus-visible:ring-0 p-4 text-sm leading-relaxed"
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                    />
                    <div className="flex items-center gap-2 border-t border-border/40 p-2">
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => setShowAiView(true)}
                        className="h-8 shrink-0 gap-1.5 rounded-lg bg-primary/10 text-primary hover:bg-primary/15 shadow-none"
                      >
                        <Sparkles className="size-3.5" aria-hidden="true" />
                        נסח עם AI
                      </Button>
                      <div className="h-4 w-px bg-border shrink-0" aria-hidden="true" />
                      <div className="flex flex-wrap gap-1.5">
                        {TEMPLATE_PRESETS.map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => setMessage(preset.text)}
                            className="shrink-0 rounded-lg px-2.5 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </section>}
              </>
            )}
          </AppModalBody>

          {!showAiView && !isAutoSending && (
            <AppModalFooter>
              {step === 1 && !broadcastMode ? (
                <Button
                  onClick={() => setStep(2)}
                  disabled={recipientCount === 0}
                  className="h-11 w-full gap-2"
                >
                  המשך לכתיבת ההודעה
                  <span className="text-xs opacity-80 tabular-nums">({recipientSummary})</span>
                  <ChevronLeft className="size-4" />
                </Button>
              ) : broadcastMode ? (
                <div className="flex w-full gap-2">
                  <Button variant="outline" onClick={() => setBroadcastMode(false)} className="h-11 flex-1">
                    עצור
                  </Button>
                  <Button onClick={handleSendNext} className="h-11 flex-[2] gap-2 bg-emerald-600 hover:bg-emerald-700 text-white">
                    <Send className="size-4 -scale-x-100" />
                    הבא: {selectedEmployeesList[currentSendIndex]?.first_name}
                    <span className="text-xs opacity-80 tabular-nums">
                      ({currentSendIndex + 1}/{selectedEmployeesList.length})
                    </span>
                  </Button>
                </div>
              ) : (
                <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:items-center">
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      onClick={handleCopyMessage}
                      disabled={!message.trim()}
                      aria-label="העתק הודעה"
                      title="העתק הודעה"
                      className="h-11 w-11 shrink-0 p-0"
                    >
                      <Copy className="size-4" />
                    </Button>
                    {!isGroups && (
                      <Button
                        variant="outline"
                        onClick={handleSendInApp}
                        disabled={sendingInApp || !message.trim() || inAppRecipients.length === 0}
                        className="h-11 flex-1 gap-2 sm:flex-none"
                      >
                        {sendingInApp ? <Loader2 className="size-4 animate-spin" /> : <Bell className="size-4 text-primary" />}
                        <span>במערכת</span>
                        <span className="text-xs text-muted-foreground tabular-nums">{inAppRecipients.length}</span>
                      </Button>
                    )}
                  </div>
                  <Button
                    onClick={handleStartBroadcast}
                    disabled={!canSend}
                    className="h-11 gap-2 bg-emerald-600 hover:bg-emerald-700 text-white sm:flex-1"
                  >
                    {autoMode ? <Zap className="size-4 fill-white" /> : <MessageCircle className="size-4" />}
                    {waLabel}
                  </Button>
                </div>
              )}
            </AppModalFooter>
          )}
        </AppModalContent>
      </Dialog>

      {/* Modal for Adding / Editing Custom WhatsApp Group */}
      <Dialog open={showAddGroupModal} onOpenChange={setShowAddGroupModal}>
        <DialogContent className="sm:max-w-md p-5 rounded-2xl" dir="rtl">
          <DialogTitle className="text-lg font-black">
            {editingGroup ? "עריכת קבוצת וואטסאפ" : "יצירת קבוצת וואטסאפ חדשה"}
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            הזן שם קבוצה וקישור הצטרפות/צ'אט של קבוצת הוואטסאפ
          </DialogDescription>

          <div className="space-y-3 mt-3">
            <div>
              <label className="text-xs font-bold mb-1 block text-foreground">שם הקבוצה</label>
              <Input
                placeholder="rehewy / קבוצת כוננות"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                className="h-10 text-xs font-bold rounded-xl"
              />
            </div>
            <div>
              <label className="text-xs font-bold mb-1 block text-foreground">קישור וואטסאפ (אופציונלי)</label>
              <Input
                placeholder="https://chat.whatsapp.com/..."
                value={newGroupLink}
                onChange={(e) => setNewGroupLink(e.target.value)}
                className="h-10 text-xs font-bold rounded-xl dir-ltr"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 mt-4">
            <Button
              variant="outline"
              onClick={() => setShowAddGroupModal(false)}
              className="h-9 px-4"
            >
              ביטול
            </Button>
            <Button
              onClick={handleSaveGroup}
              className="h-9 px-4 bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              שמור קבוצה
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <WhatsAppConnectDialog
        open={showConnect}
        onOpenChange={setShowConnect}
        onConnected={applyGateway}
      />
    </>
  );
};
