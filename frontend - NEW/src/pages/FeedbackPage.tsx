import React, { useState, useEffect, useMemo } from "react";
import { MessageSquare, Send, History, AlertCircle, CheckCircle2, XCircle, X, Search, Activity, Archive, RefreshCw, ChevronLeft, ChevronDown, ShieldCheck, Download, Eye, Filter, Loader2, Trash2, Plus, Users, GitPullRequest, ArrowRight, RotateCcw, Clock, Calendar } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { useSearchParams } from "react-router-dom";
import apiClient from "../config/api.client";
import { toast } from "sonner";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { cn, extractErrorMessage } from "../lib/utils";
import { Card } from "../components/ui/card";
import { useAuthContext } from "../context/AuthContext";
import { useChat } from "@/context/ChatContext";
import { Dialog } from "../components/ui/dialog";
import { useNotifications } from "../hooks/useNotifications";
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/popover";
import { PageHeader } from "@/components/layout/PageHeader";
import type { SupportTicket, Ticket } from "@/types/feedback.types";
import { WhatsAppBroadcastTab } from "@/components/messaging/WhatsAppBroadcastTab";
import { TabItem, MobileBottomNavLink } from "@/features/feedback/feedbackNavItems";
import { getScreenshotUrl, isSupportAlias, isSameContactId, normalizeCategory, feedbackCategoryLabels } from "@/features/feedback/feedbackUtils";

const FeedbackPage = () => {
  const { user: currentUser } = useAuthContext();
  const { openChat, openGroupModal } = useChat();
  const { alerts, markAsRead, refreshAlerts } = useNotifications();
  const isAdmin = currentUser?.is_admin;

  const isCommanderMode =
    sessionStorage.getItem("admin_mode") === "commander" ||
    currentUser?.is_commander ||
    Boolean(currentUser?.role_name?.includes("מפקד")) ||
    currentUser?.is_temp_commander;

  const isSupportTeam = Boolean(
    !isCommanderMode &&
    (currentUser?.is_support ||
     (currentUser?.is_admin && sessionStorage.getItem("admin_mode") === "support") ||
     (currentUser?.username === "admin" && sessionStorage.getItem("admin_mode") !== "commander"))
  );

  const [searchParams, setSearchParams] = useSearchParams();
  const tabFromUrl = searchParams.get("tab");
  const initialTab =
    isAdmin && tabFromUrl === "my-tickets"
      ? "admin-view"
      : (tabFromUrl as any) || "messages";
  const [activeTab, setActiveTab] = useState<
    | "messages"
    | "whatsapp-broadcast"
    | "admin-view"
    | "send"
    | "my-tickets"
    | "chat-admin"
    | "whats-new"
  >(initialTab);
  const targetTicketId = searchParams.get("ticket_id");
  const targetTicketRef = React.useRef<HTMLDivElement>(null);

  // Sync activeTab whenever searchParams changes (e.g. from alert clicks or deep links)
  useEffect(() => {
    let tabParam = searchParams.get("tab");
    if (isAdmin && tabParam === "my-tickets") {
      tabParam = "admin-view";
      setSearchParams({ tab: "admin-view" }, { replace: true });
    }
    if (
      tabParam &&
      tabParam !== activeTab &&
      [
        "messages",
        "whatsapp-broadcast",
        "admin-view",
        "send",
        "my-tickets",
        "chat-admin",
        "whats-new",
      ].includes(tabParam)
    ) {
      setActiveTab(tabParam as any);
    }
  }, [searchParams, isAdmin]);

  const [myTickets, setMyTickets] = useState<Ticket[]>([]);
  const [allTickets, setAllTickets] = useState<Ticket[]>([]);
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);
  const [isLoadingTickets, setIsLoadingTickets] = useState(false);

  // Admin Chat Management State
  const [allConversations, setAllConversations] = useState<any[]>([]);
  const [selectedConvExport, setSelectedConvExport] = useState<any | null>(
    null,
  );
  const [convMessages, setConvMessages] = useState<any[]>([]);
  const [loadingConv, setLoadingConv] = useState(false);
  const [convSearch, setConvSearch] = useState("");
  const [convSortBy, setConvSortBy] = useState<"name" | "date" | "count">(
    "name",
  );

  // Message Board State
  const [internalMessages, setInternalMessages] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeTo, setComposeTo] = useState("");
  const [isBroadcast, setIsBroadcast] = useState(false);
  const [composeToList, setComposeToList] = useState<string[]>([]);
  const [composeTitle, setComposeTitle] = useState("");
  const [composeDesc, setComposeDesc] = useState("");
  const [recipientSearch, setRecipientSearch] = useState("");

  // Chat UI State
  const [selectedChatContact, setSelectedChatContact] = useState<any | null>(
    null,
  );
  const [chatMessages, setChatMessages] = useState<any[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [sendingChat, setSendingChat] = useState(false);
  const [loadingChat, setLoadingChat] = useState(false);
  const [contactSearch, setContactSearch] = useState("");
  const chatEndRef = React.useRef<HTMLDivElement>(null);
  const [sidebarWidth, setSidebarWidth] = useState(300);
  const isResizingRef = React.useRef(false);
  const [isMobile, setIsMobile] = useState(false);
  const [isActionPopoverOpen, setIsActionPopoverOpen] = useState(false);

  // System Updates State
  const [systemUpdates, setSystemUpdates] = useState<any[]>([]);
  const [isLoadingUpdates, setIsLoadingUpdates] = useState(false);
  const [isCreatingTicket, setIsCreatingTicket] = useState(false);
  const [addUpdateOpen, setAddUpdateOpen] = useState(false);
  const [newUpdateVersion, setNewUpdateVersion] = useState("");
  const [newUpdateDate, setNewUpdateDate] = useState(
    new Date().toISOString().split("T")[0],
  );
  const [newUpdateFeatures, setNewUpdateFeatures] = useState<string[]>([""]);
  const [isSubmittingUpdate, setIsSubmittingUpdate] = useState(false);

  // Send ticket form state
  const [ticketCategory, setTicketCategory] = useState("קריאת תמיכה");
  const [ticketDescription, setTicketDescription] = useState("");
  const [isSendingTicket, setIsSendingTicket] = useState(false);
  const [screenshotFile, setScreenshotFile] = useState<File | null>(null);
  const [screenshotPreview, setScreenshotPreview] = useState<string | null>(
    null,
  );

  const handleSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticketDescription.trim()) {
      toast.error("אנא הזן תיאור");
      return;
    }
    setIsSendingTicket(true);
    try {
      let uploadedUrl = null;
      if (screenshotFile) {
        const formData = new FormData();
        formData.append("screenshot", screenshotFile);
        const uploadRes = await apiClient.post(
          "/feedback/upload-screenshot",
          formData,
          {
            headers: {
              "Content-Type": "multipart/form-data",
            },
          },
        );
        if (uploadRes.data && uploadRes.data.screenshot_url) {
          uploadedUrl = uploadRes.data.screenshot_url;
        }
      }

      const categoryMapping: Record<string, string> = {
        "קריאת תמיכה": "support",
        תמיכה: "support",
        "באג במערכת": "bug",
        באג: "bug",
        "הצעה לשיפור": "improvement",
        "פיצ'ר חדש": "feature",
      };

      const mappedCategory = categoryMapping[ticketCategory] || "support";
      const titlePrefix =
        mappedCategory === "support"
          ? "קריאת תמיכה"
          : mappedCategory === "bug"
            ? "דיווח על באג"
            : mappedCategory === "feature"
              ? "בקשת פיצ'ר"
              : "הצעה לשיפור";

      await apiClient.post("/feedback", {
        category: mappedCategory,
        title: `${titlePrefix}: ${ticketDescription.slice(0, 45).trim()}`,
        description: ticketDescription,
        screenshot_url: uploadedUrl,
        context_page: "feedback_page",
      });
      toast.success("הפנייה נשלחה בהצלחה לצוות המערכת");
      setTicketDescription("");
      setScreenshotFile(null);
      setScreenshotPreview(null);
      setActiveTab("my-tickets");
      fetchMyTickets();
      refreshAlerts(); // Force refresh to show the auto-reply in global alerts instantly
    } catch (error) {
      toast.error("שגיאה בשליחת הפנייה");
    } finally {
      setIsSendingTicket(false);
    }
  };

  useEffect(() => {
    const checkMobile = () => {
      setIsMobile(window.innerWidth < 768);
    };
    checkMobile();
    window.addEventListener("resize", checkMobile);
    return () => window.removeEventListener("resize", checkMobile);
  }, []);

  const startResizing = React.useCallback(
    (mouseDownEvent: React.MouseEvent) => {
      isResizingRef.current = true;
      const startX = mouseDownEvent.clientX;
      const startWidth = sidebarWidth;

      const doDrag = (mouseMoveEvent: MouseEvent) => {
        if (!isResizingRef.current) return;
        // RTL dragging: divider moves left -> sidebar (on the right) becomes wider
        const newWidth = startWidth + (startX - mouseMoveEvent.clientX);
        if (newWidth >= 180 && newWidth <= 500) {
          setSidebarWidth(newWidth);
        }
      };

      const stopDrag = () => {
        isResizingRef.current = false;
        document.removeEventListener("mousemove", doDrag);
        document.removeEventListener("mouseup", stopDrag);
      };

      document.addEventListener("mousemove", doDrag);
      document.addEventListener("mouseup", stopDrag);
    },
    [sidebarWidth],
  );

  // Track read contacts: { [contactId]: ISO timestamp of last read }
  const [readTimestamps, setReadTimestamps] = useState<Record<number, string>>(
    () => {
      try {
        const saved = localStorage.getItem("chat_read_timestamps");
        return saved ? JSON.parse(saved) : {};
      } catch {
        return {};
      }
    },
  );

  const markContactAsRead = (contactId: any, timestamp?: string) => {
    // Clear global alerts for this contact
    alerts
      .filter(
        (a) =>
          a.id.startsWith("msg-") &&
          isSameContactId(a.data?.sender_id || a.data?.raw_sender_id, contactId),
      )
      .forEach((a) => markAsRead(a.id));

    const timeToSave = timestamp || new Date().toISOString();
    setReadTimestamps((prev) => {
      const next = { ...prev, [String(contactId)]: timeToSave };
      localStorage.setItem("chat_read_timestamps", JSON.stringify(next));
      return next;
    });
  };

  const getUnreadCount = (contactId: any) => {
    const alertMatches = alerts.filter(
      (a) =>
        a.id.startsWith("msg-") &&
        (isSameContactId(a.data?.sender_id, contactId) ||
          isSameContactId(a.data?.raw_sender_id, contactId) ||
          isSameContactId(a.data?.sender_user_id, contactId)),
    ).length;
    const msgSummary = internalMessages.find((m: any) =>
      isSameContactId(m.other_id, contactId),
    );
    return Math.max(alertMatches, Number(msgSummary?.unread_count || 0));
  };

  // SaaS Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [adminFilter, setAdminFilter] = useState<
    "all" | "pending" | "approved" | "rejected" | "dismissed"
  >("pending");
  const [adminCategoryFilter, setAdminCategoryFilter] = useState<
    "all" | "archive_restore" | "bug" | "improvement" | "feature" | "support"
  >("all");
  const [categoryPopoverOpen, setCategoryPopoverOpen] = useState(false);

  const categoryOptions = [
    { value: "all" as const, label: "כל הסוגים" },
    { value: "archive_restore" as const, label: "שחזור ארכיון" },
    { value: "bug" as const, label: "באגים (Bugs)" },
    { value: "improvement" as const, label: "הצעות לשיפור" },
    { value: "feature" as const, label: "פיצ'רים חדשים" },
    { value: "support" as const, label: "קריאות תמיכה" },
  ];

  const [selectedItem, setSelectedItem] = useState<{
    data: any;
    type: "feedback" | "support";
  } | null>(null);
  const [replyText, setReplyText] = useState("");
  const [archiveDuration, setArchiveDuration] = useState<
    "24h" | "7d" | "30d" | "permanent"
  >("24h");
  const [generalDecision, setGeneralDecision] = useState<
    "approved" | "done" | "in_progress" | "rejected"
  >("approved");
  const [isSubmittingDecision, setIsSubmittingDecision] = useState(false);
  const [isFilterOpen, setIsFilterOpen] = useState(false);

  const fetchMyTickets = async () => {
    setIsLoadingTickets(true);
    try {
      const ticketIdParam = searchParams.get("ticket_id");
      const response = await apiClient.get("/feedback/my", {
        params: ticketIdParam ? { ticket_id: ticketIdParam } : undefined,
      });
      setMyTickets(response.data);
    } catch (error) {
      console.error(error);
    } finally {
      setIsLoadingTickets(false);
    }
  };

  const fetchAdminTickets = async () => {
    setIsLoadingTickets(true);
    try {
      const [feedbackRes, supportRes] = await Promise.all([
        apiClient.get("/feedback/admin/all"),
        apiClient.get("/support/tickets"),
      ]);
      setAllTickets(feedbackRes.data);
      setSupportTickets(supportRes.data);
    } catch (error) {
      console.error(error);
    } finally {
      setIsLoadingTickets(false);
    }
  };

  const fetchSystemUpdates = async () => {
    setIsLoadingUpdates(true);
    try {
      const response = await apiClient.get("/feedback/updates");
      setSystemUpdates(response.data);
    } catch (error) {
      console.error("Error fetching system updates:", error);
    } finally {
      setIsLoadingUpdates(false);
    }
  };

  const handleDeleteSystemUpdate = async (id: number) => {
    if (!window.confirm("האם אתה בטוח שברצונך למחוק עדכון גרסה זה?")) return;
    try {
      await apiClient.delete(`/feedback/updates/${id}`);
      toast.success("עדכון הגרסה נמחק בהצלחה");
      fetchSystemUpdates();
    } catch (error) {
      console.error("Error deleting update:", error);
      toast.error("שגיאה במחיקת העדכון");
    }
  };

  const handleAddSystemUpdate = async () => {
    const cleanFeatures = newUpdateFeatures.filter((f) => f.trim());
    if (
      !newUpdateVersion.trim() ||
      !newUpdateDate ||
      cleanFeatures.length === 0
    ) {
      toast.error("נא להזין מספר גרסה, תאריך ולפחות שינוי אחד");
      return;
    }
    setIsSubmittingUpdate(true);
    try {
      await apiClient.post("/feedback/updates", {
        version: newUpdateVersion.trim(),
        release_date: newUpdateDate,
        features: cleanFeatures,
      });
      toast.success("עדכון הגרסה פורסם בהצלחה 🎉");
      setNewUpdateVersion("");
      setNewUpdateDate(new Date().toISOString().split("T")[0]);
      setNewUpdateFeatures([""]);
      setAddUpdateOpen(false);
      fetchSystemUpdates();
    } catch (error: any) {
      console.error("Error saving update:", error);
      toast.error(extractErrorMessage(error, "שגיאה בשמירת עדכון הגרסה"));
    } finally {
      setIsSubmittingUpdate(false);
    }
  };

  const fetchInternalMessages = async () => {
    setIsLoadingTickets(true);
    try {
      const response = await apiClient.get("/notifications/messages");
      setInternalMessages(response.data);
    } catch (error) {
      console.error(error);
    } finally {
      setIsLoadingTickets(false);
    }
  };

  const fetchEmployeesForMessages = async () => {
    try {
      const response = await apiClient.get("/employees/chat-contacts");
      setEmployees(response.data.filter((e: any) => e.is_active));
    } catch (error) {
      console.error(error);
    }
  };

  const fetchChatMessages = async (otherId: any) => {
    setLoadingChat(true);
    try {
      const { data } = await apiClient.get(
        `/notifications/messages/conversation/${otherId}`,
      );
      setChatMessages(data);

      // Update read status locally with timezone-safe logic
      if (data && data.length > 0) {
        const receivedMsgs = data.filter(
          (m: any) => isSameContactId(m.sender_id, otherId),
        );
        if (receivedMsgs.length > 0) {
          const latestMsg = receivedMsgs[receivedMsgs.length - 1];
          markContactAsRead(otherId, latestMsg.created_at);
        } else {
          markContactAsRead(otherId);
        }
      } else {
        markContactAsRead(otherId);
      }

      // Automatically mark backend message alerts for this user as read
      alerts.forEach((alert) => {
        if (
          alert.id.startsWith("msg-") &&
          isSameContactId(alert.data?.sender_id || alert.data?.raw_sender_id, otherId)
        ) {
          markAsRead(alert.id);
        }
      });

      setTimeout(
        () => chatEndRef.current?.scrollIntoView({ behavior: "smooth" }),
        100,
      );
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingChat(false);
    }
  };

  const handleSendChat = async () => {
    if (!chatInput.trim() || !selectedChatContact || sendingChat) return;
    setSendingChat(true);
    try {
      await apiClient.post("/notifications/send", {
        recipient_id: selectedChatContact.id,
        title: `הודעה מ${currentUser?.first_name || ""} ${currentUser?.last_name || ""}`.trim() || "הודעה חדשה",
        description: chatInput.trim(),
      });
      setChatInput("");
      await fetchChatMessages(selectedChatContact.id);
      fetchInternalMessages();
      refreshAlerts();
    } catch (e) {
      toast.error("שגיאה בשליחת ההודעה");
    } finally {
      setSendingChat(false);
    }
  };

  const fetchAllConversations = async () => {
    try {
      const { data } = await apiClient.get(
        "/notifications/messages/admin/all-conversations",
      );
      setAllConversations(data);
    } catch (e) {
      console.error(e);
    }
  };

  const fetchConvMessages = async (user1_id: number, user2_id: number) => {
    setLoadingConv(true);
    try {
      const { data } = await apiClient.get(
        `/notifications/messages/conversation/${user1_id}/${user2_id}/export`,
      );
      setConvMessages(data.messages || []);
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingConv(false);
    }
  };

  const handleExportJson = (conv: any) => {
    const dataStr = JSON.stringify(
      { ...conv, messages: convMessages },
      null,
      2,
    );
    const blob = new Blob([dataStr], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `chat_${conv.user1_name}_${conv.user2_name}_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const sortedConversations = useMemo(() => {
    let list = [...allConversations];
    if (convSearch) {
      const q = convSearch.toLowerCase();
      list = list.filter(
        (c) =>
          c.user1_name?.toLowerCase().includes(q) ||
          c.user2_name?.toLowerCase().includes(q),
      );
    }
    if (convSortBy === "name") {
      list.sort((a, b) =>
        (a.user1_name || "").localeCompare(b.user1_name || "", "he"),
      );
    } else if (convSortBy === "date") {
      list.sort(
        (a, b) =>
          new Date(b.last_message_at).getTime() -
          new Date(a.last_message_at).getTime(),
      );
    } else if (convSortBy === "count") {
      list.sort((a, b) => b.total_messages - a.total_messages);
    }
    return list;
  }, [allConversations, convSearch, convSortBy]);

  useEffect(() => {
    if (activeTab === "my-tickets") fetchMyTickets();
    else if (activeTab === "admin-view" && isAdmin) fetchAdminTickets();
    else if (activeTab === "messages") {
      fetchInternalMessages();
      fetchEmployeesForMessages();
    } else if (activeTab === "chat-admin" && isAdmin) fetchAllConversations();
    else if (activeTab === "whats-new") fetchSystemUpdates();
  }, [activeTab, isAdmin, currentUser?.id, currentUser?.is_impersonated, searchParams.get("ticket_id")]);

  // Auto-scroll to target ticket when specified in query params
  useEffect(() => {
    if (targetTicketId && myTickets.length > 0) {
      const timer = setTimeout(() => {
        targetTicketRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [targetTicketId, myTickets]);

  // Real-time message polling
  useEffect(() => {
    if (activeTab !== "messages") return;
    const interval = setInterval(() => {
      fetchInternalMessages();
      if (selectedChatContact) {
        apiClient
          .get(`/notifications/messages/conversation/${selectedChatContact.id}`)
          .then(({ data }) => {
            setChatMessages(data);
            if (data && data.length > 0) {
              const receivedMsgs = data.filter(
                (m: any) =>
                  isSameContactId(m.sender_id, selectedChatContact.id),
              );
              if (receivedMsgs.length > 0) {
                const latestMsg = receivedMsgs[receivedMsgs.length - 1];
                markContactAsRead(selectedChatContact.id, latestMsg.created_at);
              }
            }
          })
          .catch((err) => console.error(err));
      }
    }, 2500);
    return () => clearInterval(interval);
  }, [activeTab, selectedChatContact]);

  const handleSendInternalMessage = async () => {
    if (
      (!isBroadcast && !composeTo) ||
      (isBroadcast && composeToList.length === 0) ||
      !composeTitle
    )
      return;
    try {
      await apiClient.post("/notifications/send", {
        recipient_id: isBroadcast ? undefined : composeTo,
        recipient_ids: isBroadcast ? composeToList : undefined,
        title: composeTitle,
        description: composeDesc,
      });
      toast.success(
        isBroadcast ? "ההודעות נשלחו בהצלחה לקבוצה" : "הודעה נשלחה בהצלחה",
      );
      setComposeOpen(false);
      setComposeTo("");
      setComposeToList([]);
      setIsBroadcast(false);
      setComposeTitle("");
      setComposeDesc("");
      fetchInternalMessages();
    } catch (error) {
      toast.error("שגיאה בשליחת ההודעה");
    }
  };

  const handleAdminDecision = async (
    decision: "approved" | "done" | "in_progress" | "rejected",
    customDuration?: "24h" | "7d" | "30d" | "permanent",
  ) => {
    if (!selectedItem) return;

    if (decision === "rejected" && !replyText.trim()) {
      toast.error("נא להזין נימוק לדחיית הבקשה");
      return;
    }

    setIsSubmittingDecision(true);
    try {
      const isArchive =
        selectedItem.data.category === "archive_restore" ||
        selectedItem.data.title?.includes("שחזור");

      const dur = customDuration || archiveDuration;
      let finalComment = replyText.trim();

      if (isArchive && decision === "approved") {
        const durationLabels = {
          "24h": "חד-פעמית (24 שעות)",
          "7d": "למשך שבוע (7 ימים)",
          "30d": "למשך חודש (30 ימים)",
          "permanent": "אישור קבוע ללא הגבלת זמן",
        };
        const durationText = durationLabels[dur] || "24 שעות";
        if (!finalComment) {
          finalComment = `בקשת השחזור מהארכיון אושרה לצפייה (${durationText}). הנתונים זמינים כעת במערכת.`;
        } else {
          finalComment = `בקשת השחזור מהארכיון אושרה (${durationText}). ${finalComment}`;
        }
      } else if (!finalComment) {
        if (decision === "approved") finalComment = "הבקשה אושרה ע״י צוות הניהול.";
        else if (decision === "done") finalComment = "הפנייה טופלה בהצלחה.";
        else if (decision === "in_progress")
          finalComment = "הפנייה נמצאת בבדיקה ובטיפול.";
        else if (decision === "rejected")
          finalComment = "הבקשה נדחתה ע״י צוות הניהול.";
      }

      if (selectedItem.type === "feedback") {
        await apiClient.put(`/feedback/admin/update/${selectedItem.data.id}`, {
          status: decision,
          admin_reply: finalComment,
          resolution_comment: finalComment,
          access_duration: isArchive ? dur : undefined,
        });
      } else {
        await apiClient.put(`/support/tickets/${selectedItem.data.id}/reply`, {
          status: decision,
          admin_reply: finalComment,
        });
      }

      const decisionMessages = {
        approved: "הבקשה אושרה בהצלחה",
        rejected: "הבקשה נדחתה",
        done: "הפנייה סומנה כטופלה",
        in_progress: "הפנייה הועברה לטיפול",
      };
      toast.success(decisionMessages[decision]);
      setReplyText("");
      setSelectedItem(null);
      fetchAdminTickets();
      fetchMyTickets();
    } catch (error) {
      toast.error("שגיאה בעדכון הפנייה");
    } finally {
      setIsSubmittingDecision(false);
    }
  };

  const handleAdminReply = async () => {
    if (!selectedItem) return;
    const isArchive =
      selectedItem.data.category === "archive_restore" ||
      selectedItem.data.title?.includes("שחזור");
    const defaultDecision = isArchive ? "approved" : "done";
    await handleAdminDecision(defaultDecision);
  };

  const availableCommanders = useMemo(() => {
    if (!currentUser) return [];

    let list: any[] = Array.isArray(employees) ? [...employees] : [];

    // Always ensure Support Team Admin is in the list for non-admin users
    const hasAdmin = list.some(
      (c: any) => c.is_admin || isSupportAlias(c.id) || isSupportAlias(c.user_id),
    );
    if (!hasAdmin && !currentUser?.is_admin) {
      list.unshift({
        id: "691b0694-1c0f-49de-9213-1f4ed4ea2936",
        user_id: "691b0694-1c0f-49de-9213-1f4ed4ea2936",
        employee_number: "admin",
        first_name: "צוות",
        last_name: "תמיכה",
        is_admin: true,
        is_commander: true,
        rank: "מנהל מערכת ראשי",
        department_name: "מטה הפיקוד",
        section_name: "ניהול מערכת",
        team_name: "צוות תמיכה",
        is_active: true,
        is_online: true,
        chat_status: "online",
      });
    }

    // Include any sender from internalMessages if not already present
    if (Array.isArray(internalMessages)) {
      internalMessages.forEach((m: any) => {
        if (!m.other_id) return;
        const exists = list.some(
          (c: any) =>
            isSameContactId(c.id, m.other_id) ||
            isSameContactId(c.user_id, m.other_id),
        );
        if (!exists && !isSameContactId(m.other_id, currentUser.id)) {
          const isSup = isSupportAlias(m.other_id);
          list.push({
            id: isSup ? "691b0694-1c0f-49de-9213-1f4ed4ea2936" : m.other_id,
            user_id: isSup ? "691b0694-1c0f-49de-9213-1f4ed4ea2936" : m.other_id,
            first_name: isSup ? "צוות" : (m.sender_first || m.title || "איש קשר"),
            last_name: isSup ? "תמיכה" : (m.sender_last || ""),
            is_admin: isSup,
            is_commander: true,
            is_active: true,
            is_online: isSup,
          });
        }
      });
    }

    // Include any sender from unread message alerts
    if (Array.isArray(alerts)) {
      alerts.forEach((a: any) => {
        if (!a.id?.startsWith("msg-") || !a.data?.sender_id) return;
        const sId = a.data.sender_id;
        const exists = list.some(
          (c: any) =>
            isSameContactId(c.id, sId) || isSameContactId(c.user_id, sId),
        );
        if (!exists && !isSameContactId(sId, currentUser.id)) {
          const isSup = Boolean(a.data.is_support || isSupportAlias(sId));
          list.push({
            id: isSup ? "691b0694-1c0f-49de-9213-1f4ed4ea2936" : sId,
            user_id: a.data.sender_user_id || sId,
            employee_number: a.data.sender_emp_num || "",
            first_name: isSup
              ? "צוות"
              : (a.data.sender_first || a.title?.replace("הודעה מאת ", "") || "איש קשר"),
            last_name: isSup ? "תמיכה" : (a.data.sender_last || ""),
            is_admin: isSup,
            is_commander: true,
            is_active: true,
            is_online: true,
          });
        }
      });
    }

    // Exclude logged-in user themselves
    const nonSelf = list.filter((e: any) => {
      return (
        !isSameContactId(e.id, currentUser.id) &&
        !isSameContactId(e.user_id, currentUser.id) &&
        !isSameContactId(e.employee_number, currentUser.username)
      );
    });

    // Deduplicate by normalized contact key
    const unique = new Map<string, any>();
    nonSelf.forEach((item: any) => {
      const key = isSupportAlias(item.id)
        ? "admin"
        : String(item.id || item.user_id);
      if (!unique.has(key)) {
        unique.set(key, item);
      }
    });

    return Array.from(unique.values()).sort((a: any, b: any) => {
      // 1. Support Team Admin ALWAYS at the top
      if (a.is_admin && !b.is_admin) return -1;
      if (!a.is_admin && b.is_admin) return 1;

      // 2. Contacts with unread messages
      const unreadA = getUnreadCount(a.id);
      const unreadB = getUnreadCount(b.id);
      if (unreadA > 0 && unreadB === 0) return -1;
      if (unreadA === 0 && unreadB > 0) return 1;

      // 3. Contacts with recent messages
      const msgA = internalMessages.find((m: any) =>
        isSameContactId(m.other_id, a.id),
      );
      const msgB = internalMessages.find((m: any) =>
        isSameContactId(m.other_id, b.id),
      );
      if (msgA && !msgB) return -1;
      if (!msgA && msgB) return 1;
      if (msgA && msgB) {
        return (
          new Date(msgB.created_at).getTime() - new Date(msgA.created_at).getTime()
        );
      }

      return 0;
    });
  }, [employees, currentUser, internalMessages, alerts]);

  // Synchronize selected contact with URL params or auto-select first active contact
  useEffect(() => {
    if (activeTab !== "messages" || availableCommanders.length === 0) return;

    const contactIdParam = searchParams.get("contact_id");
    if (contactIdParam) {
      const match = availableCommanders.find(
        (c) =>
          isSameContactId(c.id, contactIdParam) ||
          isSameContactId(c.user_id, contactIdParam),
      );
      if (match && !isSameContactId(selectedChatContact?.id, match.id)) {
        setSelectedChatContact(match);
        fetchChatMessages(match.id);
        return;
      }
    }

    if (!selectedChatContact) {
      const first = availableCommanders[0];
      setSelectedChatContact(first);
      fetchChatMessages(first.id);
    }
  }, [activeTab, availableCommanders, searchParams, selectedChatContact]);

  const totalUnreadCount = useMemo(() => {
    return alerts.filter((a) => a.id.startsWith("msg-")).length;
  }, [alerts]);

  const allAdminItems = useMemo(() => {
    if (!isAdmin) return [];
    return [
      ...allTickets.map((t) => ({ ...t, type: "feedback" as const })),
      ...supportTickets.map((t) => ({
        ...t,
        type: "support" as const,
        description: t.message,
        category: t.subject,
      })),
    ];
  }, [allTickets, supportTickets, isAdmin]);

  const pendingTicketsCount = useMemo(() => {
    return allAdminItems.filter(
      (item) =>
        item.status !== "done" &&
        item.status !== "resolved" &&
        item.status !== "dismissed" &&
        item.status !== "irrelevant" &&
        item.status !== "closed" &&
        item.status !== "approved" &&
        item.status !== "rejected",
    ).length;
  }, [allAdminItems]);

  const approvedTicketsCount = useMemo(() => {
    return allAdminItems.filter((item) => item.status === "approved").length;
  }, [allAdminItems]);

  const rejectedTicketsCount = useMemo(() => {
    return allAdminItems.filter((item) => item.status === "rejected").length;
  }, [allAdminItems]);

  const archivedTicketsCount = useMemo(() => {
    return allAdminItems.filter(
      (item) =>
        item.status === "done" ||
        item.status === "resolved" ||
        item.status === "dismissed" ||
        item.status === "irrelevant" ||
        item.status === "closed",
    ).length;
  }, [allAdminItems]);

  const getAuthorName = (item: any) => {
    if (!item) return "משתמש מערכת";
    const name =
      item.sender_name ||
      (item.type === "feedback"
        ? [item.first_name, item.last_name].filter(Boolean).join(" ")
        : item.full_name) ||
      item.user_name ||
      item.submitted_by_name;
    return name && name.trim() ? name.trim() : "משתמש מערכת";
  };

  const getCategoryBadge = (category: string, type: "feedback" | "support") => {
    if (type === "support") {
      return (
        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 shrink-0">
          קריאת תמיכה
        </span>
      );
    }
    switch (category) {
      case "archive_restore":
      case "שחזור ארכיון":
        return (
          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 shrink-0 flex items-center gap-1">
            <Archive className="w-3 h-3" />
            שחזור ארכיון
          </span>
        );
      case "bug":
      case "באג":
        return (
          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20 shrink-0">
            באג / תקלה
          </span>
        );
      case "improvement":
      case "הצעה לשיפור":
        return (
          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20 shrink-0">
            הצעה לשיפור
          </span>
        );
      case "feature":
      case "פיצ'ר חדש":
        return (
          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 shrink-0">
            פיצ'ר חדש
          </span>
        );
      default:
        return (
          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-muted text-muted-foreground border border-border/40 shrink-0">
            משוב כללי
          </span>
        );
    }
  };

  const filteredItems = useMemo(() => {
    if (!isAdmin) return [];
    return allAdminItems
      .filter((item) => {
        const authorName = getAuthorName(item);
        if (
          searchQuery &&
          !`${authorName} ${item.description || ""} ${item.category || ""} ${(item as any).department_name || ""}`
            .toLowerCase()
            .includes(searchQuery.toLowerCase())
        )
          return false;
        if (
          adminFilter === "pending" &&
          (item.status === "done" ||
            item.status === "resolved" ||
            item.status === "dismissed" ||
            item.status === "irrelevant" ||
            item.status === "closed" ||
            item.status === "approved" ||
            item.status === "rejected")
        )
          return false;
        if (adminFilter === "approved" && item.status !== "approved")
          return false;
        if (adminFilter === "rejected" && item.status !== "rejected")
          return false;
        if (
          adminFilter === "dismissed" &&
          item.status !== "done" &&
          item.status !== "resolved" &&
          item.status !== "dismissed" &&
          item.status !== "irrelevant" &&
          item.status !== "closed"
        )
          return false;
        if (adminCategoryFilter !== "all") {
          const itemCat = normalizeCategory(item.category, item.title);
          if (adminCategoryFilter === "support") {
            if (item.type !== "support" && itemCat !== "support") return false;
          } else if (itemCat !== adminCategoryFilter) {
            return false;
          }
        }
        return true;
      })
      .sort(
        (a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      );
  }, [
    allAdminItems,
    adminFilter,
    adminCategoryFilter,
    searchQuery,
    isAdmin,
  ]);

  const getStatusBadge = (status: string) => {
    const configs: any = {
      received: {
        label: "ממתין לטיפול",
        classes: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20",
      },
      reviewing: {
        label: "בבדיקה",
        classes: "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20",
      },
      in_progress: {
        label: "בטיפול",
        classes: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/20",
      },
      approved: {
        label: "אושר",
        classes: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
      },
      rejected: {
        label: "נדחה",
        classes: "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20",
      },
      resolved: {
        label: "טופל",
        classes: "bg-teal-500/10 text-teal-600 dark:text-teal-400 border-teal-500/20",
      },
      done: {
        label: "טופל",
        classes: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
      },
      dismissed: {
        label: "בארכיון",
        classes: "bg-muted text-muted-foreground border-border/40",
      },
      irrelevant: {
        label: "לא רלוונטי",
        classes: "bg-muted text-muted-foreground border-border/40",
      },
      open: {
        label: "פתוח",
        classes: "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20",
      },
      closed: {
        label: "נענה",
        classes: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
      },
    };
    const config = configs[status] || configs.received;
    return (
      <span
        className={cn(
          "text-[11px] font-semibold px-2.5 py-0.5 rounded-full border inline-flex items-center gap-1.5 shrink-0 select-none",
          config.classes,
        )}
      >
        <span className="w-1.5 h-1.5 rounded-full bg-current opacity-75 shrink-0" />
        {config.label}
      </span>
    );
  };

  return (
    <>
      <div
        className={cn(
          "w-full relative bg-background font-assistant flex flex-col pb-20 lg:pb-0",
          activeTab === "messages"
            ? "h-[calc(100vh-70px)] md:h-full overflow-hidden pb-16 md:pb-0"
            : "min-h-screen",
        )}
        dir="rtl"
      >
        {/* Page Header with Integrated Desktop Segmented Tabs */}
        <div className="hidden sm:block pt-3 pb-2 px-3 sm:px-6 shrink-0">
          <PageHeader
            icon={MessageSquare}
            title="מרכז הודעות ותקשורת"
            className="mb-0"
            hideMobile={true}
            badge={
              <div className="hidden md:flex items-center gap-1.5 bg-card/80 dark:bg-card/50 p-1 rounded-2xl border border-border/60 shadow-2xs backdrop-blur-xs">
                <TabItem
                  icon={MessageSquare}
                  label="הודעות וצ'אט"
                  active={activeTab === "messages"}
                  onClick={() => {
                    setActiveTab("messages");
                    setSearchParams({ tab: "messages" });
                  }}
                  badge={totalUnreadCount}
                />
                <TabItem
                  icon={Send}
                  label="תפוצה בוואטסאפ"
                  active={activeTab === "whatsapp-broadcast"}
                  onClick={() => {
                    setActiveTab("whatsapp-broadcast");
                    setSearchParams({ tab: "whatsapp-broadcast" });
                  }}
                />
                {isAdmin ? (
                  <TabItem
                    icon={Filter}
                    label="ניהול פניות"
                    active={activeTab === "admin-view"}
                    onClick={() => {
                      setActiveTab("admin-view");
                      setSearchParams({ tab: "admin-view" });
                    }}
                  />
                ) : (
                  <TabItem
                    icon={Archive}
                    label="הפניות שלי"
                    active={activeTab === "my-tickets"}
                    onClick={() => {
                      setActiveTab("my-tickets");
                      setSearchParams({ tab: "my-tickets" });
                      fetchMyTickets();
                    }}
                  />
                )}
                {!isAdmin && (
                  <TabItem
                    icon={Plus}
                    label="פנייה חדשה"
                    active={activeTab === "send"}
                    onClick={() => {
                      setActiveTab("send");
                      setSearchParams({ tab: "send" });
                    }}
                  />
                )}
                {!isAdmin && (
                  <TabItem
                    icon={Activity}
                    label="מה חדש?"
                    active={activeTab === "whats-new"}
                    onClick={() => {
                      setActiveTab("whats-new");
                      setSearchParams({ tab: "whats-new" });
                    }}
                  />
                )}
              </div>
            }
          />
        </div>
        <div className="flex-1 min-h-0 flex flex-col">
          {/* Main Card */}
          <main
            className={cn(
              "flex-1 px-2.5 sm:px-6 pb-6 mt-1",
              activeTab === "messages"
                ? "overflow-hidden flex flex-col min-h-0"
                : "overflow-y-auto",
            )}
          >
            <div
              className={cn(
                "flex flex-col flex-grow",
                activeTab === "messages"
                  ? "overflow-hidden flex-1 min-h-0"
                  : "min-h-0",
              )}
            >
              {/* Tab Content */}
              <div
                className={cn(
                  "flex-1",
                  activeTab === "messages"
                    ? "overflow-hidden flex flex-col min-h-0 p-0"
                    : activeTab === "whatsapp-broadcast"
                      ? "flex flex-col min-h-0 p-0"
                      : "overflow-y-auto space-y-6 custom-scrollbar p-2 sm:p-6",
                )}
              >
                <AnimatePresence mode="wait">
                  {activeTab === "admin-view" && isAdmin && (
                    <motion.div
                      key="admin-tab"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="space-y-4 sm:space-y-5"
                    >
                      {/* ── Section 1: System Releases Management Banner ── */}
                      <div className="relative overflow-hidden rounded-2xl border border-border/60 bg-card/80 dark:bg-card/50 backdrop-blur-xs p-4 sm:p-4.5 shadow-2xs space-y-3.5">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0 border border-primary/20 shadow-2xs">
                              <GitPullRequest className="w-5 h-5" />
                            </div>
                            <div>
                              <div className="flex items-center gap-2">
                                <h3 className="text-sm font-bold text-foreground">
                                  ניהול ושחרור גרסאות מערכת
                                </h3>
                                {systemUpdates.length > 0 && (
                                  <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 shadow-2xs">
                                    גרסה פעילה: {systemUpdates[0].version}
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-muted-foreground mt-0.5">
                                {systemUpdates.length > 0
                                  ? `פורסמה בתאריך: ${new Date(systemUpdates[0].release_date).toLocaleDateString("he-IL")}`
                                  : "פרסום גרסאות וחידושים המוצגים למשתמשים"}
                              </p>
                            </div>
                          </div>

                          {isSupportTeam && (
                            <Button
                              onClick={() => setAddUpdateOpen(true)}
                              size="sm"
                              className="h-9.5 px-4 rounded-xl text-xs font-bold gap-1.5 shadow-xs bg-primary hover:bg-primary/90 text-primary-foreground cursor-pointer shrink-0"
                            >
                              <Plus className="w-4 h-4" />
                              פרסם עדכון גרסה חדש
                            </Button>
                          )}
                        </div>

                        {/* Recent Releases List */}
                        {systemUpdates.length > 0 && (
                          <div className="pt-3 border-t border-border/40 space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] font-bold text-muted-foreground">
                                גרסאות שפורסמו במערכת ({systemUpdates.length}):
                              </span>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                              {systemUpdates
                                .slice(0, 4)
                                .map((upd: any, idx: number) => {
                                  let featuresCount = 0;
                                  try {
                                    const parsed =
                                      typeof upd.features === "string"
                                        ? JSON.parse(upd.features)
                                        : upd.features;
                                    featuresCount = Array.isArray(parsed)
                                      ? parsed.length
                                      : 0;
                                  } catch {}

                                  return (
                                    <div
                                      key={upd.id}
                                      className="flex items-center justify-between p-2.5 px-3 rounded-xl border border-border/50 bg-background/60 hover:bg-background transition-all shadow-2xs text-xs"
                                    >
                                      <div className="min-w-0 flex-1 pl-2">
                                        <div className="flex items-center gap-1.5">
                                          <span className="font-bold text-foreground">
                                            {upd.version}
                                          </span>
                                          {idx === 0 ? (
                                            <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-bold border border-emerald-500/20">
                                              פעילה
                                            </span>
                                          ) : null}
                                          {featuresCount > 0 && (
                                            <span className="text-[10px] text-muted-foreground font-medium">
                                              ({featuresCount} שינויים)
                                            </span>
                                          )}
                                        </div>
                                        <span className="text-[10px] text-muted-foreground block truncate mt-0.5">
                                          {new Date(
                                            upd.release_date,
                                          ).toLocaleDateString("he-IL")}
                                        </span>
                                      </div>
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        onClick={() =>
                                          handleDeleteSystemUpdate(upd.id)
                                        }
                                        className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-lg shrink-0 cursor-pointer"
                                        title="מחק גרסה"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </Button>
                                    </div>
                                  );
                                })}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* ── Section 2: Metric KPI Cards ── */}
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3">
                        {/* Card 1: Pending */}
                        <button
                          type="button"
                          onClick={() =>
                            setAdminFilter(
                              adminFilter === "pending" ? "all" : "pending",
                            )
                          }
                          className={cn(
                            "group relative overflow-hidden rounded-2xl border transition-all text-right w-full cursor-pointer select-none",
                            "p-3 sm:p-4 bg-card/80 dark:bg-card/50 backdrop-blur-xs shadow-2xs hover:shadow-xs",
                            adminFilter === "pending"
                              ? "border-amber-500/60 ring-2 ring-amber-500/20 bg-amber-500/[0.04]"
                              : "border-border/60 hover:border-border hover:bg-card",
                          )}
                        >
                          <div
                            className={cn(
                              "absolute top-0 inset-x-0 h-1 transition-opacity",
                              adminFilter === "pending"
                                ? "opacity-100"
                                : "opacity-0 group-hover:opacity-40",
                            )}
                            style={{ backgroundColor: "#f59e0b" }}
                          />
                          <div className="flex items-center justify-between gap-2">
                            <div className="space-y-0.5 text-right min-w-0 flex-1">
                              <span className="text-xs font-semibold text-muted-foreground block truncate">
                                ממתין לטיפול
                              </span>
                              <span className="text-xl sm:text-2xl font-bold tracking-tight text-foreground leading-none">
                                {pendingTicketsCount}
                              </span>
                            </div>
                            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl border flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 bg-amber-500/10 dark:bg-amber-500/20 text-amber-600 dark:text-amber-400 border-amber-500/20 shadow-2xs">
                              <Clock className="w-4 h-4" />
                            </div>
                          </div>
                        </button>

                        {/* Card 2: Approved */}
                        <button
                          type="button"
                          onClick={() =>
                            setAdminFilter(
                              adminFilter === "approved" ? "all" : "approved",
                            )
                          }
                          className={cn(
                            "group relative overflow-hidden rounded-2xl border transition-all text-right w-full cursor-pointer select-none",
                            "p-3 sm:p-4 bg-card/80 dark:bg-card/50 backdrop-blur-xs shadow-2xs hover:shadow-xs",
                            adminFilter === "approved"
                              ? "border-emerald-500/60 ring-2 ring-emerald-500/20 bg-emerald-500/[0.04]"
                              : "border-border/60 hover:border-border hover:bg-card",
                          )}
                        >
                          <div
                            className={cn(
                              "absolute top-0 inset-x-0 h-1 transition-opacity",
                              adminFilter === "approved"
                                ? "opacity-100"
                                : "opacity-0 group-hover:opacity-40",
                            )}
                            style={{ backgroundColor: "#10b981" }}
                          />
                          <div className="flex items-center justify-between gap-2">
                            <div className="space-y-0.5 text-right min-w-0 flex-1">
                              <span className="text-xs font-semibold text-muted-foreground block truncate">
                                אושרו
                              </span>
                              <span className="text-xl sm:text-2xl font-bold tracking-tight text-foreground leading-none">
                                {approvedTicketsCount}
                              </span>
                            </div>
                            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl border flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 bg-emerald-500/10 dark:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border-emerald-500/20 shadow-2xs">
                              <CheckCircle2 className="w-4 h-4" />
                            </div>
                          </div>
                        </button>

                        {/* Card 3: Rejected */}
                        <button
                          type="button"
                          onClick={() =>
                            setAdminFilter(
                              adminFilter === "rejected" ? "all" : "rejected",
                            )
                          }
                          className={cn(
                            "group relative overflow-hidden rounded-2xl border transition-all text-right w-full cursor-pointer select-none",
                            "p-3 sm:p-4 bg-card/80 dark:bg-card/50 backdrop-blur-xs shadow-2xs hover:shadow-xs",
                            adminFilter === "rejected"
                              ? "border-rose-500/60 ring-2 ring-rose-500/20 bg-rose-500/[0.04]"
                              : "border-border/60 hover:border-border hover:bg-card",
                          )}
                        >
                          <div
                            className={cn(
                              "absolute top-0 inset-x-0 h-1 transition-opacity",
                              adminFilter === "rejected"
                                ? "opacity-100"
                                : "opacity-0 group-hover:opacity-40",
                            )}
                            style={{ backgroundColor: "#f43f5e" }}
                          />
                          <div className="flex items-center justify-between gap-2">
                            <div className="space-y-0.5 text-right min-w-0 flex-1">
                              <span className="text-xs font-semibold text-muted-foreground block truncate">
                                נדחו
                              </span>
                              <span className="text-xl sm:text-2xl font-bold tracking-tight text-foreground leading-none">
                                {rejectedTicketsCount}
                              </span>
                            </div>
                            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl border flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 bg-rose-500/10 dark:bg-rose-500/20 text-rose-600 dark:text-rose-400 border-rose-500/20 shadow-2xs">
                              <XCircle className="w-4 h-4" />
                            </div>
                          </div>
                        </button>

                        {/* Card 4: Dismissed / Handled */}
                        <button
                          type="button"
                          onClick={() =>
                            setAdminFilter(
                              adminFilter === "dismissed" ? "all" : "dismissed",
                            )
                          }
                          className={cn(
                            "group relative overflow-hidden rounded-2xl border transition-all text-right w-full cursor-pointer select-none",
                            "p-3 sm:p-4 bg-card/80 dark:bg-card/50 backdrop-blur-xs shadow-2xs hover:shadow-xs",
                            adminFilter === "dismissed"
                              ? "border-teal-500/60 ring-2 ring-teal-500/20 bg-teal-500/[0.04]"
                              : "border-border/60 hover:border-border hover:bg-card",
                          )}
                        >
                          <div
                            className={cn(
                              "absolute top-0 inset-x-0 h-1 transition-opacity",
                              adminFilter === "dismissed"
                                ? "opacity-100"
                                : "opacity-0 group-hover:opacity-40",
                            )}
                            style={{ backgroundColor: "#14b8a6" }}
                          />
                          <div className="flex items-center justify-between gap-2">
                            <div className="space-y-0.5 text-right min-w-0 flex-1">
                              <span className="text-xs font-semibold text-muted-foreground block truncate">
                                טופלו / ארכיון
                              </span>
                              <span className="text-xl sm:text-2xl font-bold tracking-tight text-foreground leading-none">
                                {archivedTicketsCount}
                              </span>
                            </div>
                            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl border flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 bg-teal-500/10 dark:bg-teal-500/20 text-teal-600 dark:text-teal-400 border-teal-500/20 shadow-2xs">
                              <Archive className="w-4 h-4" />
                            </div>
                          </div>
                        </button>

                        {/* Card 5: All Items */}
                        <button
                          type="button"
                          onClick={() => setAdminFilter("all")}
                          className={cn(
                            "group relative overflow-hidden rounded-2xl border transition-all text-right w-full cursor-pointer select-none",
                            "p-3 sm:p-4 bg-card/80 dark:bg-card/50 backdrop-blur-xs shadow-2xs hover:shadow-xs",
                            adminFilter === "all"
                              ? "border-primary/60 ring-2 ring-primary/20 bg-primary/[0.04]"
                              : "border-border/60 hover:border-border hover:bg-card",
                          )}
                        >
                          <div
                            className={cn(
                              "absolute top-0 inset-x-0 h-1 transition-opacity",
                              adminFilter === "all"
                                ? "opacity-100"
                                : "opacity-0 group-hover:opacity-40",
                            )}
                            style={{ backgroundColor: "#3b82f6" }}
                          />
                          <div className="flex items-center justify-between gap-2">
                            <div className="space-y-0.5 text-right min-w-0 flex-1">
                              <span className="text-xs font-semibold text-muted-foreground block truncate">
                                כלל הפניות
                              </span>
                              <span className="text-xl sm:text-2xl font-bold tracking-tight text-foreground leading-none">
                                {allAdminItems.length}
                              </span>
                            </div>
                            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl border flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 bg-primary/10 text-primary border-primary/20 shadow-2xs">
                              <MessageSquare className="w-4 h-4" />
                            </div>
                          </div>
                        </button>
                      </div>

                      {/* ── Section 3: Toolbar (Search, Category Filter & Refresh) ── */}
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                        {/* Search Bar */}
                        <div className="relative flex-1 min-w-0">
                          <Search className="absolute right-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground/60 pointer-events-none" />
                          <Input
                            placeholder="חיפוש לפי שם, תוכן או מחלקה..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="pr-10 pl-9 h-10 bg-card/80 dark:bg-card/50 border-border/60 hover:border-border font-medium text-xs sm:text-sm rounded-xl focus:ring-2 focus:ring-primary/20 focus:bg-background focus:border-primary transition-all text-right w-full shadow-2xs"
                          />
                          {searchQuery && (
                            <button
                              type="button"
                              onClick={() => setSearchQuery("")}
                              className="absolute left-3 top-1/2 -translate-y-1/2 p-1 text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        {/* Category Filter Popover Menu */}
                        <Popover
                          open={categoryPopoverOpen}
                          onOpenChange={setCategoryPopoverOpen}
                        >
                          <PopoverTrigger asChild>
                            <Button
                              variant="outline"
                              className={cn(
                                "h-10 px-3.5 justify-between text-xs font-bold rounded-xl border shrink-0 bg-card/80 dark:bg-card/50 hover:bg-card min-w-[130px] sm:min-w-[150px] cursor-pointer shadow-2xs transition-all",
                                adminCategoryFilter !== "all"
                                  ? "border-primary/50 text-primary bg-primary/5"
                                  : "border-border/60 text-foreground",
                              )}
                            >
                              <div className="flex items-center gap-1.5 truncate">
                                <Filter className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                                <span className="truncate">
                                  {categoryOptions.find(
                                    (c) => c.value === adminCategoryFilter,
                                  )?.label || "כל הסוגים"}
                                </span>
                              </div>
                              <ChevronDown className="w-3 h-3 text-muted-foreground mr-1 opacity-60 shrink-0" />
                            </Button>
                          </PopoverTrigger>
                          <PopoverContent
                            align="end"
                            className="w-48 p-1.5 rounded-xl shadow-lg border border-border/50 bg-popover text-right z-50"
                            dir="rtl"
                          >
                            <div className="space-y-0.5">
                              {categoryOptions.map((opt) => {
                                const isSelected =
                                  adminCategoryFilter === opt.value;
                                return (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    onClick={() => {
                                      setAdminCategoryFilter(opt.value);
                                      setCategoryPopoverOpen(false);
                                    }}
                                    className={cn(
                                      "w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-medium transition-colors text-right select-none cursor-pointer",
                                      isSelected
                                        ? "bg-primary/10 text-primary font-bold"
                                        : "hover:bg-muted text-foreground",
                                    )}
                                  >
                                    <span>{opt.label}</span>
                                    {isSelected && (
                                      <CheckCircle2 className="w-3.5 h-3.5 text-primary" />
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          </PopoverContent>
                        </Popover>

                        {/* Refresh Button */}
                        <Button
                          variant="outline"
                          onClick={fetchAdminTickets}
                          disabled={isLoadingTickets}
                          className="h-10 px-3.5 rounded-xl border border-border/60 bg-card/80 dark:bg-card/50 hover:bg-card text-foreground font-bold text-xs gap-1.5 shrink-0 shadow-2xs transition-all cursor-pointer"
                        >
                          <RefreshCw
                            className={cn(
                              "w-3.5 h-3.5",
                              isLoadingTickets && "animate-spin text-primary",
                            )}
                          />
                          <span>רענן פניות</span>
                        </Button>
                      </div>

                      {/* Active Custom Filter Reset Banner */}
                      {(adminCategoryFilter !== "all" ||
                        searchQuery.trim() !== "") && (
                        <div className="flex items-center justify-between p-2 px-3.5 rounded-xl bg-card/60 dark:bg-card/40 border border-border/50 text-xs transition-all animate-in fade-in duration-200 shadow-2xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <Filter className="w-3.5 h-3.5 text-primary shrink-0" />
                            <div className="flex items-center gap-1.5 truncate">
                              <span className="text-muted-foreground font-medium">
                                סינון פעיל:
                              </span>
                              {adminCategoryFilter !== "all" && (
                                <span className="font-bold text-foreground">
                                  {
                                    categoryOptions.find(
                                      (c) =>
                                        c.value === adminCategoryFilter,
                                    )?.label
                                  }
                                </span>
                              )}
                              {searchQuery.trim() && (
                                <span className="font-bold text-foreground">
                                  "{searchQuery}"
                                </span>
                              )}
                              <span className="text-muted-foreground font-normal">
                                ({filteredItems.length} תוצאות)
                              </span>
                            </div>
                          </div>

                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setAdminCategoryFilter("all");
                              setSearchQuery("");
                            }}
                            className="h-7 px-2 text-xs font-bold text-primary hover:text-primary hover:bg-primary/10 rounded-lg flex items-center gap-1 shrink-0 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>איפוס סינון</span>
                          </Button>
                        </div>
                      )}

                      {/* ── Section 4: Stylized Cards List ── */}
                      <div className="space-y-2.5">
                        {filteredItems.length === 0 ? (
                          <div className="py-14 flex flex-col items-center justify-center text-center bg-card/40 rounded-2xl border border-dashed border-border/60">
                            <div className="w-12 h-12 mb-3 rounded-2xl bg-muted/50 flex items-center justify-center text-muted-foreground/50 border border-border/40">
                              <Archive className="w-6 h-6" />
                            </div>
                            <h3 className="text-xs font-bold text-foreground">
                              אין פניות תואמות
                            </h3>
                            <p className="text-[11px] text-muted-foreground mt-1 max-w-[240px] leading-relaxed">
                              לא נמצאו פניות העונות לתנאי הסינון שהוגדרו.
                            </p>
                          </div>
                        ) : (
                          filteredItems.map((item) => {
                            const authorName = getAuthorName(item);
                            const initials =
                              authorName
                                .split(" ")
                                .filter(Boolean)
                                .slice(0, 2)
                                .map((n: string) => n[0])
                                .join("") || "U";

                            return (
                              <div
                                key={`${item.type}-${item.id}`}
                                onClick={() =>
                                  setSelectedItem({
                                    data: item,
                                    type: item.type,
                                  })
                                }
                                className="group relative overflow-hidden rounded-2xl border border-border/60 bg-card/80 dark:bg-card/50 hover:bg-card hover:border-primary/40 hover:shadow-xs transition-all duration-150 p-3.5 sm:p-4 cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 select-none backdrop-blur-xs shadow-2xs"
                              >
                                <div className="flex items-start sm:items-center gap-3.5 flex-1 min-w-0">
                                  {/* Avatar */}
                                  <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary border border-primary/20 flex items-center justify-center font-extrabold text-xs sm:text-sm shrink-0 shadow-2xs transition-transform group-hover:scale-105">
                                    {initials}
                                  </div>

                                  {/* Details */}
                                  <div className="space-y-1 flex-1 min-w-0">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-bold text-sm text-foreground truncate">
                                        {authorName}
                                      </span>
                                      {item.department_name && (
                                        <span className="text-[11px] font-semibold text-muted-foreground bg-muted/60 border border-border/40 px-2 py-0.5 rounded-lg shrink-0">
                                          {item.department_name}
                                        </span>
                                      )}
                                      {getCategoryBadge(
                                        item.category,
                                        item.type,
                                      )}
                                      {item.screenshot_url && (
                                        <span className="text-[11px] font-medium text-muted-foreground flex items-center gap-1.5 bg-muted/40 px-2 py-0.5 rounded-lg border border-border/30 shrink-0">
                                          <Eye className="w-3 h-3 text-primary" />
                                          צילום מסך
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-xs text-muted-foreground line-clamp-1 leading-relaxed font-normal">
                                      {item.description}
                                    </p>
                                  </div>
                                </div>

                                {/* Left Side: Date, Status & Chevron */}
                                <div className="flex items-center justify-between sm:justify-end gap-3.5 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-border/20">
                                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground font-medium">
                                    <Calendar className="w-3.5 h-3.5 text-muted-foreground/60" />
                                    <span>
                                      {new Date(
                                        item.created_at,
                                      ).toLocaleDateString("he-IL", {
                                        day: "numeric",
                                        month: "numeric",
                                        year: "numeric",
                                      })}
                                    </span>
                                  </div>
                                  {getStatusBadge(item.status)}
                                  <ChevronLeft className="w-4 h-4 text-muted-foreground/40 group-hover:text-primary group-hover:-translate-x-1 transition-all" />
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </motion.div>
                  )}

                  {activeTab === "messages" && (
                    <motion.div
                      key="messages-tab"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="flex-grow min-h-0 flex flex-col overflow-hidden rounded-[2rem]"
                    >
                      <div className="flex flex-1 min-h-0 rounded-[2rem] overflow-hidden bg-card/40 backdrop-blur-xl shadow-sm">
                        {/* ── Contacts Sidebar ── */}
                        <div
                          className={cn(
                            "flex flex-col border-l border-border/10 bg-background/50 shrink-0",
                            selectedChatContact
                              ? "hidden md:flex"
                              : "flex w-full md:flex",
                          )}
                          style={
                            !isMobile
                              ? {
                                  width: `${sidebarWidth}px`,
                                  minWidth: "180px",
                                  maxWidth: "500px",
                                }
                              : undefined
                          }
                        >
                          {/* Sidebar Header */}
                          <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-border/10">
                            <span className="text-sm font-black text-foreground">
                              הודעות
                            </span>
                            <button
                              onClick={openGroupModal}
                              className="w-8 h-8 rounded-xl bg-primary/10 text-primary flex items-center justify-center hover:bg-primary/20 transition-all active:scale-90 shadow-sm"
                              title="הודעה קבוצתית"
                            >
                              <Users className="w-4 h-4" />
                            </button>
                          </div>

                          {/* Search */}
                          <div className="px-4 py-3">
                            <div className="relative">
                              <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground/50" />
                              <input
                                type="text"
                                placeholder="חיפוש..."
                                value={contactSearch}
                                onChange={(e) =>
                                  setContactSearch(e.target.value)
                                }
                                className="w-full h-8 pr-9 pl-3 bg-muted/30 rounded-xl text-xs text-foreground placeholder:text-muted-foreground/40 focus:outline-none focus:ring-1 focus:ring-primary/20 transition-all border-none"
                              />
                            </div>
                          </div>

                          {/* Contacts List */}
                          <div className="flex-1 overflow-y-auto divide-y divide-border/5 p-2 space-y-1 custom-scrollbar">
                            {availableCommanders
                              .filter((contact: any) => {
                                const name =
                                  contact.first_name &&
                                  contact.first_name !== "צוות"
                                    ? `${contact.first_name} ${contact.last_name || ""}`.trim()
                                    : contact.is_admin
                                      ? "צוות תמיכה"
                                      : `${contact.first_name || ""} ${contact.last_name || ""}`.trim() ||
                                        contact.employee_number;
                                return (
                                  !contactSearch ||
                                  name
                                    .toLowerCase()
                                    .includes(contactSearch.toLowerCase())
                                );
                              })
                              .map((contact: any) => {
                                const isSelected = isSameContactId(
                                  selectedChatContact?.id,
                                  contact.id,
                                );
                                const isGenericSupport =
                                  contact.is_admin &&
                                  (!contact.first_name ||
                                    contact.first_name === "צוות");
                                const displayName = isGenericSupport
                                  ? "צוות תמיכה"
                                  : `${contact.first_name || ""} ${contact.last_name || ""}`.trim() ||
                                    contact.employee_number;
                                const lastMsg = internalMessages.find(
                                  (m: any) =>
                                    isSameContactId(m.other_id, contact.id),
                                );
                                const unreadCount = getUnreadCount(contact.id);

                                return (
                                  <button
                                    key={contact.id}
                                    onClick={() => {
                                      setSelectedChatContact(contact);
                                      fetchChatMessages(contact.id);
                                    }}
                                    className={cn(
                                      "w-full flex items-center gap-3 p-3 rounded-xl transition-all text-right group border border-transparent",
                                      isSelected
                                        ? "bg-primary/10 text-foreground border-primary/20 shadow-sm"
                                        : "hover:bg-muted/40 text-foreground/85",
                                    )}
                                  >
                                    {/* Avatar */}
                                    <div className="relative shrink-0">
                                      <div
                                        className={cn(
                                          "w-10 h-10 rounded-xl flex items-center justify-center font-black text-xs transition-all",
                                          isSelected
                                            ? "bg-primary text-primary-foreground"
                                            : isGenericSupport
                                              ? "bg-emerald-500/10 text-emerald-600 border border-emerald-500/20"
                                              : contact.is_admin
                                                ? "bg-primary/10 text-primary border border-primary/20"
                                                : "bg-muted text-muted-foreground",
                                        )}
                                      >
                                        {isGenericSupport
                                          ? "💬"
                                          : `${contact.first_name?.[0] ?? ""}${contact.last_name?.[0] ?? ""}`}
                                      </div>
                                      {contact.is_online && (
                                        <div className="absolute -bottom-0.5 -left-0.5 w-3 h-3 rounded-full bg-emerald-500 border-2 border-background" />
                                      )}
                                    </div>

                                    {/* Details */}
                                    <div className="flex-1 min-w-0">
                                      <div className="flex items-center justify-between mb-0.5">
                                        <h4
                                          className={cn(
                                            "font-black text-xs sm:text-sm transition-colors truncate",
                                            isSelected
                                              ? "text-primary"
                                              : "text-foreground group-hover:text-primary",
                                          )}
                                        >
                                          {displayName}
                                        </h4>
                                        {lastMsg && (
                                          <span className="text-[9px] text-muted-foreground/60 font-bold shrink-0">
                                            {new Date(
                                              lastMsg.created_at,
                                            ).toLocaleTimeString("he-IL", {
                                              hour: "2-digit",
                                              minute: "2-digit",
                                            })}
                                          </span>
                                        )}
                                      </div>

                                      <div className="flex items-center justify-between gap-2">
                                        <p className="text-[11px] text-muted-foreground/75 truncate flex-1 min-w-0 font-medium leading-none text-right">
                                          {lastMsg
                                            ? lastMsg.description
                                            : contact.is_admin
                                              ? "ניהול מערכת"
                                              : contact.department_name ||
                                                "מפקד"}
                                        </p>
                                        {unreadCount > 0 && (
                                          <span className="bg-destructive text-destructive-foreground text-[9px] font-black w-4.5 h-4.5 rounded-full flex items-center justify-center shrink-0">
                                            {unreadCount}
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  </button>
                                );
                              })}
                            {availableCommanders.length === 0 && (
                              <div className="p-8 text-center text-xs text-muted-foreground font-bold">
                                לא נמצאו אנשי קשר זמינים.
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Drag Handle Divider - only visible on desktop (md and up) */}
                        {!isMobile && (
                          <div
                            onMouseDown={startResizing}
                            className="hidden md:block w-1 hover:w-1.5 active:w-1.5 bg-border/40 hover:bg-primary/50 active:bg-primary transition-all cursor-col-resize self-stretch shrink-0 z-20 relative"
                            title="גרור לשינוי גודל"
                          />
                        )}

                        {/* Right: Chat Panel */}
                        <div
                          className={cn(
                            "flex-grow flex flex-col bg-background/20 relative min-w-0",
                            !selectedChatContact
                              ? "hidden md:flex items-center justify-center"
                              : "flex h-full min-h-0",
                          )}
                        >
                          {selectedChatContact ? (
                            <div className="flex flex-col h-full min-h-0 w-full">
                              {/* Chat Header */}
                              <div className="flex items-center justify-between px-4 py-3 border-b border-border/10 bg-background/30 backdrop-blur-md z-10 shrink-0">
                                <div className="flex items-center gap-3 min-w-0">
                                  {/* Mobile Back Arrow */}
                                  <button
                                    onClick={() => setSelectedChatContact(null)}
                                    className="md:hidden p-1.5 hover:bg-muted/50 rounded-xl transition-all"
                                  >
                                    <ChevronLeft className="w-5 h-5 rotate-180 text-foreground" />
                                  </button>

                                  {/* Avatar */}
                                  <div className="relative shrink-0">
                                    <div
                                      className={cn(
                                        "w-10 h-10 rounded-xl flex items-center justify-center font-black text-xs bg-primary text-primary-foreground",
                                      )}
                                    >
                                      {selectedChatContact.is_admin
                                        ? "💬"
                                        : `${selectedChatContact.first_name?.[0] ?? ""}${selectedChatContact.last_name?.[0] ?? ""}`}
                                    </div>
                                    {selectedChatContact.is_online && (
                                      <div className="absolute -bottom-0.5 -left-0.5 w-3 h-3 rounded-full bg-emerald-500 border-2 border-background" />
                                    )}
                                  </div>

                                  {/* Name & Subtitle */}
                                  <div className="min-w-0 text-right">
                                    <h4 className="font-black text-sm text-foreground truncate">
                                      {selectedChatContact.is_admin &&
                                      (!selectedChatContact.first_name ||
                                        selectedChatContact.first_name ===
                                          "צוות")
                                        ? "צוות תמיכה"
                                        : `${selectedChatContact.first_name || ""} ${selectedChatContact.last_name || ""}`.trim() ||
                                          selectedChatContact.employee_number}
                                    </h4>
                                    <p className="text-[10px] text-muted-foreground truncate font-semibold">
                                      {selectedChatContact.is_admin &&
                                      (!selectedChatContact.first_name ||
                                        selectedChatContact.first_name ===
                                          "צוות")
                                        ? "צוות תמיכה וניהול פניות"
                                        : selectedChatContact.rank ||
                                          selectedChatContact.department_name ||
                                          "מנהל מערכת"}
                                    </p>
                                  </div>
                                </div>

                                <div className="flex items-center gap-2">
                                  <button
                                    onClick={() =>
                                      fetchChatMessages(selectedChatContact.id)
                                    }
                                    disabled={loadingChat}
                                    className="p-2 text-muted-foreground hover:text-foreground hover:bg-muted/50 rounded-xl transition-all"
                                    title="רענן שיחה"
                                  >
                                    <RefreshCw
                                      className={cn(
                                        "w-4 h-4",
                                        loadingChat && "animate-spin",
                                      )}
                                    />
                                  </button>
                                </div>
                              </div>

                              {/* Messages Area */}
                              <div className="flex-1 overflow-y-auto p-4 space-y-3 custom-scrollbar flex flex-col min-h-0 bg-background/5">
                                {loadingChat && chatMessages.length === 0 ? (
                                  <div className="flex-1 flex items-center justify-center">
                                    <Loader2 className="w-6 h-6 animate-spin text-primary" />
                                  </div>
                                ) : chatMessages.length === 0 ? (
                                  <div className="flex-1 flex flex-col items-center justify-center text-center opacity-30 gap-2">
                                    <MessageSquare className="w-8 h-8 text-muted-foreground" />
                                    <p className="text-xs font-bold">
                                      אין הודעות בשיחה זו עדיין.
                                    </p>
                                    <p className="text-[10px]">
                                      שלח הודעה כדי להתחיל את השיחה!
                                    </p>
                                  </div>
                                ) : (
                                  chatMessages.map((msg: any) => {
                                    const isOwn =
                                      isSameContactId(msg.sender_id, currentUser?.id) ||
                                      isSameContactId(msg.sender_id, currentUser?.user_id) ||
                                      isSameContactId(msg.sender_id, currentUser?.username);
                                    return (
                                      <div
                                        key={msg.id}
                                        className={cn(
                                          "flex flex-col max-w-[75%] sm:max-w-[65%]",
                                          isOwn
                                            ? "self-start align-left"
                                            : "self-end align-right",
                                        )}
                                      >
                                        {/* Bubble */}
                                        <div
                                          className={cn(
                                            "p-3 rounded-2xl text-xs font-medium leading-relaxed break-words shadow-sm text-right",
                                            isOwn
                                              ? "bg-primary text-primary-foreground rounded-tl-none"
                                              : "bg-card border border-border/20 text-foreground rounded-tr-none",
                                          )}
                                        >
                                          {msg.description}
                                        </div>
                                        {/* Time */}
                                        <span
                                          className={cn(
                                            "text-[9px] text-muted-foreground/60 font-semibold mt-1 px-1",
                                            isOwn
                                              ? "text-left self-start"
                                              : "text-right self-end",
                                          )}
                                        >
                                          {new Date(
                                            msg.created_at,
                                          ).toLocaleTimeString("he-IL", {
                                            hour: "2-digit",
                                            minute: "2-digit",
                                          })}
                                        </span>
                                      </div>
                                    );
                                  })
                                )}
                                <div ref={chatEndRef} />
                              </div>

                              {/* Chat Input Bar */}
                              <div className="p-3 border-t border-border/10 bg-background/30 backdrop-blur-md shrink-0">
                                <form
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    handleSendChat();
                                  }}
                                  className="flex items-end gap-2"
                                >
                                  <textarea
                                    id="chat-textarea"
                                    value={chatInput}
                                    onChange={(e) =>
                                      setChatInput(e.target.value)
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter" && !e.shiftKey) {
                                        e.preventDefault();
                                        handleSendChat();
                                      }
                                    }}
                                    placeholder="הקלד הודעה... (Enter לשליחה, Shift+Enter לשורה חדשה)"
                                    disabled={sendingChat}
                                    className="flex-1 min-h-[40px] h-11 max-h-[200px] py-2.5 px-4 bg-muted/40 border border-border/20 rounded-xl text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-primary/30 transition-all text-foreground placeholder:text-muted-foreground/50 resize-y custom-scrollbar"
                                  />
                                  <button
                                    type="submit"
                                    disabled={!chatInput.trim() || sendingChat}
                                    className="w-10 h-10 rounded-xl bg-primary text-primary-foreground flex items-center justify-center hover:bg-primary/95 transition-all active:scale-95 disabled:opacity-40 disabled:scale-100 shrink-0 mb-[2px]"
                                  >
                                    {sendingChat ? (
                                      <Loader2 className="w-4 h-4 animate-spin" />
                                    ) : (
                                      <Send className="w-4 h-4 transform rotate-180" />
                                    )}
                                  </button>
                                </form>
                              </div>
                            </div>
                          ) : (
                            <div className="flex-1 flex flex-col items-center justify-center gap-3 opacity-30 text-center p-6">
                              <div className="w-16 h-16 rounded-3xl bg-muted/50 flex items-center justify-center">
                                <MessageSquare className="w-8 h-8 text-muted-foreground" />
                              </div>
                              <div>
                                <h4 className="text-sm font-black text-foreground">
                                  התכתבות פנימית
                                </h4>
                                <p className="text-xs text-muted-foreground mt-1 max-w-[200px]">
                                  בחר איש קשר מהרשימה כדי להתחיל בשיחה
                                </p>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </motion.div>
                  )}

                  {activeTab === "whatsapp-broadcast" && (
                    <motion.div
                      key="broadcast-tab"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="space-y-6"
                    >
                      <WhatsAppBroadcastTab />
                    </motion.div>
                  )}

                  {activeTab === "my-tickets" && (
                    <motion.div
                      key="history-tab"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="space-y-6"
                    >
                      <div className="space-y-3">
                        {isLoadingTickets ? (
                          <div className="space-y-3">
                            {[1, 2, 3].map((i) => (
                              <div
                                key={i}
                                className="h-24 rounded-2xl bg-card/40 border border-border/40 animate-pulse p-4 flex flex-col justify-between"
                              >
                                <div className="h-4 w-1/4 bg-muted/60 rounded-md" />
                                <div className="h-3 w-3/4 bg-muted/40 rounded-md" />
                              </div>
                            ))}
                          </div>
                        ) : myTickets.length === 0 ? (
                          <div className="py-12 flex flex-col items-center justify-center text-center bg-card/20 rounded-3xl border border-dashed border-border/50">
                            <Archive className="w-12 h-12 text-muted-foreground/30 mb-3" />
                            <h3 className="text-sm font-black text-foreground">
                              אין היסטוריית פניות
                            </h3>
                          </div>
                        ) : (
                          myTickets.map((ticket) => {
                            const isTarget = Boolean(targetTicketId && ticket.id === targetTicketId);
                            const normalizedCat = normalizeCategory(ticket.category, ticket.title);
                            const categoryLabel = feedbackCategoryLabels[normalizedCat] || ticket.category;
                            const hasReply = Boolean(ticket.admin_reply || ticket.resolution_comment);

                            return (
                              <Card
                                key={ticket.id}
                                ref={isTarget ? targetTicketRef : undefined}
                                className={cn(
                                  "group bg-card/40 border backdrop-blur-xl rounded-2xl p-4 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-4",
                                  isTarget
                                    ? "border-primary/60 ring-2 ring-primary/30 bg-primary/[0.04] shadow-md shadow-primary/10"
                                    : "border-border/40 hover:bg-card/60"
                                )}
                              >
                                <div className="space-y-1.5 flex-1 min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-black text-sm text-foreground">
                                      {ticket.title || categoryLabel}
                                    </span>
                                    {ticket.title && (
                                      <span className="text-[10px] font-bold text-muted-foreground bg-muted/50 px-2 py-0.5 rounded-full">
                                        {categoryLabel}
                                      </span>
                                    )}
                                    <span className="text-[10px] font-bold text-muted-foreground bg-muted/50 px-2 py-0.5 rounded-full">
                                      {new Date(
                                        ticket.created_at,
                                      ).toLocaleDateString("he-IL")}
                                    </span>
                                    {isTarget && (
                                      <span className="text-[10px] font-black text-primary bg-primary/15 px-2 py-0.5 rounded-full animate-pulse">
                                        פנייה מבוקשת
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-xs font-medium text-muted-foreground line-clamp-2 max-w-xl whitespace-pre-wrap">
                                    {ticket.description}
                                  </p>
                                  {ticket.screenshot_url && (
                                    <div className="mt-3 flex items-center gap-3">
                                      <div
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          window.open(
                                            getScreenshotUrl(
                                              ticket.screenshot_url,
                                            ),
                                            "_blank",
                                          );
                                        }}
                                        className="relative w-16 h-12 rounded-xl overflow-hidden border border-border/40 bg-black/5 cursor-pointer hover:border-primary/40 transition-all group shrink-0"
                                      >
                                        <img
                                          src={getScreenshotUrl(
                                            ticket.screenshot_url,
                                          )}
                                          alt="צילום מסך פנייה"
                                          className="w-full h-full object-cover"
                                        />
                                        <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                                          <Eye className="w-3.5 h-3.5 text-white" />
                                        </div>
                                      </div>
                                      <span className="text-[10px] font-bold text-muted-foreground">
                                        צילום מסך מצורף (לחץ להגדלה)
                                      </span>
                                    </div>
                                  )}
                                  {hasReply && (
                                    <div className="mt-2.5 p-3.5 bg-primary/5 border border-primary/15 rounded-xl">
                                      <p className="text-[10px] font-black uppercase text-primary mb-1">
                                        תשובת צוות ניהול
                                      </p>
                                      <p className="text-xs font-bold text-foreground whitespace-pre-wrap">
                                        {ticket.admin_reply || ticket.resolution_comment}
                                      </p>
                                    </div>
                                  )}
                                </div>
                                <div className="self-start sm:self-center shrink-0">
                                  {getStatusBadge(ticket.status)}
                                </div>
                              </Card>
                            );
                          })
                        )}
                      </div>
                    </motion.div>
                  )}

                  {activeTab === "chat-admin" && isAdmin && (
                    <motion.div
                      key="chat-admin-tab"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="space-y-4"
                    >
                      <Card className="bg-card/40 border border-border/40 backdrop-blur-xl rounded-2xl p-4 flex items-center justify-between">
                        <div>
                          <h2 className="text-base font-black text-foreground">
                            גיבוי התכתבויות
                          </h2>
                          <p className="text-xs text-muted-foreground">
                            כל השיחות הפנימיות — לחץ לצפייה וייצוא
                          </p>
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          className="rounded-xl text-xs font-black"
                          onClick={fetchAllConversations}
                        >
                          <RefreshCw className="w-3.5 h-3.5 ml-1.5" />
                          רענן
                        </Button>
                      </Card>

                      {selectedConvExport ? (
                        <div className="space-y-3">
                          <div className="flex items-center gap-3">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="rounded-xl text-xs font-black"
                              onClick={() => {
                                setSelectedConvExport(null);
                                setConvMessages([]);
                              }}
                            >
                              <ChevronLeft className="w-4 h-4 ml-1" />
                              חזרה לרשימה
                            </Button>
                            <span className="text-sm font-black text-foreground">
                              {selectedConvExport.user1_name} ↔{" "}
                              {selectedConvExport.user2_name}
                            </span>
                            <Button
                              size="sm"
                              className="mr-auto rounded-xl text-xs font-black bg-primary hover:bg-primary/90"
                              onClick={() =>
                                handleExportJson(selectedConvExport)
                              }
                            >
                              <Download className="w-3.5 h-3.5 ml-1.5" />
                              ייצוא JSON
                            </Button>
                          </div>
                          <Card className="bg-card/40 border border-border/40 rounded-2xl overflow-hidden">
                            {loadingConv ? (
                              <div className="p-10 text-center text-xs text-muted-foreground">
                                טוען...
                              </div>
                            ) : convMessages.length === 0 ? (
                              <div className="p-10 text-center text-xs text-muted-foreground">
                                אין הודעות
                              </div>
                            ) : (
                              <div className="divide-y divide-border/30 max-h-[60vh] overflow-y-auto">
                                {convMessages.map((msg: any) => (
                                  <div key={msg.id} className="p-4 flex gap-3">
                                    <div className="w-8 h-8 rounded-xl bg-primary/10 text-primary flex items-center justify-center text-xs font-black shrink-0">
                                      {msg.sender_first?.[0]}
                                      {msg.sender_last?.[0]}
                                    </div>
                                    <div className="flex-1 min-w-0">
                                      <div className="flex items-center gap-2 mb-1">
                                        <span className="text-xs font-black text-foreground">
                                          {msg.sender_first} {msg.sender_last}
                                        </span>
                                        <span className="text-[10px] text-muted-foreground">
                                          {new Date(
                                            msg.created_at,
                                          ).toLocaleString("he-IL")}
                                        </span>
                                        {(msg.is_deleted_by_sender ||
                                          msg.is_deleted_by_recipient) && (
                                          <span className="text-[9px] bg-destructive/10 text-destructive px-1.5 py-0.5 rounded-full font-bold">
                                            נמחק מהתצוגה
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-xs text-foreground">
                                        {msg.description}
                                      </p>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </Card>
                        </div>
                      ) : (
                        <Card className="bg-card/40 border border-border/40 rounded-2xl overflow-hidden">
                          {allConversations.length === 0 ? (
                            <div className="py-12 flex flex-col items-center justify-center text-center">
                              <MessageSquare className="w-12 h-12 text-muted-foreground/30 mb-3" />
                              <h3 className="text-sm font-black">
                                אין התכתבויות במערכת
                              </h3>
                            </div>
                          ) : (
                            <>
                              <div className="flex flex-col sm:flex-row gap-3 px-5 py-4 border-b border-border/40">
                                <div className="relative flex-1">
                                  <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                                  <input
                                    type="text"
                                    placeholder="חיפוש לפי שם..."
                                    value={convSearch}
                                    onChange={(e) =>
                                      setConvSearch(e.target.value)
                                    }
                                    className="w-full h-9 pr-9 pl-4 bg-background/50 border border-border/50 rounded-xl text-xs font-medium focus:outline-none focus:ring-2 focus:ring-primary/20 transition-all text-foreground"
                                  />
                                </div>
                                <select
                                  value={convSortBy}
                                  onChange={(e) =>
                                    setConvSortBy(e.target.value as any)
                                  }
                                  className="h-9 px-3 bg-background/50 border border-border/50 rounded-xl text-xs font-black text-foreground outline-none focus:ring-2 focus:ring-primary/20 cursor-pointer w-full sm:w-auto"
                                >
                                  <option value="name">
                                    מיון לפי שם (א-ת)
                                  </option>
                                  <option value="date">מיון לפי תאריך</option>
                                  <option value="count">
                                    מיון לפי כמות הודעות
                                  </option>
                                </select>
                              </div>
                              {/* Table Header */}
                              <div className="hidden sm:grid grid-cols-[1fr_auto_auto_auto] items-center gap-4 px-5 py-3 border-b border-border/40 bg-muted/20">
                                <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                                  משתתפים
                                </span>
                                <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground text-center w-24">
                                  הודעות
                                </span>
                                <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground text-center w-28">
                                  תאריך אחרון
                                </span>
                                <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground text-center w-28">
                                  פעולות
                                </span>
                              </div>
                              {/* Rows */}
                              <div className="divide-y divide-border/30 max-h-[60vh] overflow-y-auto">
                                {sortedConversations.length === 0 ? (
                                  <div className="p-8 text-center text-xs font-bold text-muted-foreground">
                                    לא נמצאו תוצאות לחיפוש.
                                  </div>
                                ) : (
                                  sortedConversations.map(
                                    (conv: any, idx: number) => (
                                      <div
                                        key={idx}
                                        className="grid grid-cols-1 sm:grid-cols-[1fr_auto_auto_auto] items-center gap-3 sm:gap-4 px-4 sm:px-5 py-3.5 hover:bg-muted/20 transition-colors"
                                      >
                                        {/* Users */}
                                        <div className="flex items-center gap-3 min-w-0">
                                          <div className="flex -space-x-2 rtl:space-x-reverse shrink-0">
                                            <div className="w-8 h-8 rounded-full bg-primary/15 text-primary border-2 border-card flex items-center justify-center text-[11px] font-black z-10">
                                              {conv.user1_name?.[0]}
                                            </div>
                                            <div className="w-8 h-8 rounded-full bg-indigo-500/15 text-indigo-500 border-2 border-card flex items-center justify-center text-[11px] font-black">
                                              {conv.user2_name?.[0]}
                                            </div>
                                          </div>
                                          <div className="min-w-0">
                                            <p className="text-sm font-black text-foreground leading-tight">
                                              {conv.user1_name}
                                              <span className="mx-1.5 text-muted-foreground/40 font-normal">
                                                ↔
                                              </span>
                                              {conv.user2_name}
                                            </p>
                                          </div>
                                        </div>
                                        {/* Count */}
                                        <div className="flex justify-start sm:justify-center w-24">
                                          <span className="inline-flex items-center gap-1 bg-primary/10 text-primary text-[11px] font-black px-2.5 py-1 rounded-full border border-primary/20">
                                            <MessageSquare className="w-3 h-3" />
                                            {conv.total_messages}
                                          </span>
                                        </div>
                                        {/* Date */}
                                        <div className="hidden sm:flex justify-center w-28">
                                          <span className="text-[11px] text-muted-foreground font-bold">
                                            {conv.last_message_at
                                              ? new Date(
                                                  conv.last_message_at,
                                                ).toLocaleDateString("he-IL")
                                              : "—"}
                                          </span>
                                        </div>
                                        {/* Actions */}
                                        <div className="flex items-center gap-1.5 justify-start sm:justify-center w-28">
                                          <button
                                            className="h-7 px-2.5 rounded-lg text-[11px] font-black text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors flex items-center gap-1"
                                            onClick={() => {
                                              setSelectedConvExport(conv);
                                              fetchConvMessages(
                                                conv.user1_id,
                                                conv.user2_id,
                                              );
                                            }}
                                          >
                                            <Eye className="w-3.5 h-3.5" />
                                            צפה
                                          </button>
                                          <button
                                            className="h-7 px-2.5 rounded-lg text-[11px] font-black text-muted-foreground hover:text-emerald-600 hover:bg-emerald-500/10 transition-colors flex items-center gap-1"
                                            onClick={async () => {
                                              setSelectedConvExport(conv);
                                              await fetchConvMessages(
                                                conv.user1_id,
                                                conv.user2_id,
                                              );
                                              handleExportJson(conv);
                                            }}
                                          >
                                            <Download className="w-3.5 h-3.5" />
                                            ייצא
                                          </button>
                                        </div>
                                      </div>
                                    ),
                                  )
                                )}
                              </div>
                            </>
                          )}
                        </Card>
                      )}
                    </motion.div>
                  )}

                  {activeTab === "whats-new" && (
                    <motion.div
                      key="whats-new-tab"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="space-y-4"
                    >
                      {/* Header row */}
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <div className="w-8 h-8 rounded-xl bg-primary/10 text-primary flex items-center justify-center border border-primary/10">
                            <Activity className="w-4 h-4" />
                          </div>
                          <div>
                            <h3 className="font-black text-sm text-foreground">
                              עדכוני מערכת
                            </h3>
                            <p className="text-[10px] text-muted-foreground">
                              כל הגרסאות שהושקו
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={fetchSystemUpdates}
                            disabled={isLoadingUpdates}
                            className="p-1.5 rounded-lg hover:bg-muted/60 text-muted-foreground hover:text-foreground transition-all outline-none"
                          >
                            <RefreshCw
                              className={cn(
                                "w-3.5 h-3.5",
                                isLoadingUpdates && "animate-spin",
                              )}
                            />
                          </button>
                          {isSupportTeam && (
                            <button
                              onClick={() => setAddUpdateOpen(true)}
                              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-primary text-white font-black text-[11px] shadow-lg shadow-primary/20 hover:opacity-90 active:scale-95 transition-all"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              הוסף עדכון
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Updates List */}
                      {isLoadingUpdates ? (
                        <div className="flex items-center justify-center py-16">
                          <Loader2 className="w-8 h-8 animate-spin text-primary/40" />
                        </div>
                      ) : systemUpdates.length === 0 ? (
                        <div className="py-12 flex flex-col items-center justify-center text-center bg-card/20 rounded-3xl border border-dashed border-border/50">
                          <Activity className="w-10 h-10 text-primary/40 mb-3" />
                          <h3 className="text-base font-black text-foreground">
                            אין עדכונים עדיין
                          </h3>
                          <p className="text-sm text-muted-foreground mt-1">
                            המערכת מעודכנת לגרסה האחרונה.
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-3">
                          {systemUpdates.map((upd: any, idx: number) => {
                            let features: string[] = [];
                            try {
                              features =
                                typeof upd.features === "string"
                                  ? JSON.parse(upd.features)
                                  : upd.features;
                            } catch {
                              features = Array.isArray(upd.features)
                                ? upd.features
                                : [];
                            }

                            const isLatest = idx === 0;
                            return (
                              <div
                                key={upd.id}
                                className={cn(
                                  "group relative rounded-2xl border p-4 sm:p-5 transition-all",
                                  isLatest
                                    ? "bg-gradient-to-br from-primary/5 via-primary/8 to-transparent border-primary/20 shadow-sm shadow-primary/10"
                                    : "bg-card/40 border-border/40 hover:border-border/60",
                                )}
                              >
                                {/* Card Header */}
                                <div className="flex items-start justify-between mb-3 gap-3">
                                  <div className="flex items-center gap-2">
                                    <span
                                      className={cn(
                                        "text-xl font-black tracking-tight",
                                        isLatest
                                          ? "text-primary"
                                          : "text-foreground",
                                      )}
                                    >
                                      {upd.version}
                                    </span>
                                    {isLatest && (
                                      <span className="text-[9px] font-black px-2 py-0.5 rounded-full bg-primary text-primary-foreground uppercase tracking-widest">
                                        חדש
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <span className="text-[10px] font-bold text-muted-foreground">
                                      {new Date(
                                        upd.release_date,
                                      ).toLocaleDateString("he-IL", {
                                        day: "numeric",
                                        month: "long",
                                        year: "numeric",
                                      })}
                                    </span>
                                    {isAdmin && (
                                      <button
                                        onClick={() =>
                                          handleDeleteSystemUpdate(upd.id)
                                        }
                                        className="opacity-0 group-hover:opacity-100 p-1.5 rounded-lg hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition-all outline-none"
                                        title="מחק עדכון"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                                {/* Features List */}
                                <ul className="space-y-2">
                                  {features.map((f: string, fi: number) => (
                                    <li
                                      key={fi}
                                      className="flex items-start gap-2.5 text-sm text-foreground/80 font-medium leading-relaxed"
                                    >
                                      <div
                                        className={cn(
                                          "w-1.5 h-1.5 rounded-full mt-1.5 shrink-0",
                                          isLatest
                                            ? "bg-primary"
                                            : "bg-muted-foreground/40",
                                        )}
                                      />
                                      {f}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </motion.div>
                  )}

                  {activeTab === "send" && (
                    <motion.div
                      key="send-tab"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="space-y-4 w-full"
                    >
                      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                        {/* Right Column: The Form Card (lg:col-span-8) */}
                        <Card className="lg:col-span-8 bg-card/50 border border-border/30 backdrop-blur-xl rounded-2xl p-4 sm:p-6 space-y-4 text-right">
                          <div className="space-y-0.5 pb-1 border-b border-border/20">
                            <h3 className="text-sm font-black text-foreground">
                              שליחת פנייה לצוות
                            </h3>
                            <p className="text-[11px] text-muted-foreground">
                              אנחנו כאן כדי לשמוע אותך. הפידבק שלך בונה את
                              המערכת.
                            </p>
                          </div>

                          <form
                            onSubmit={handleSubmitTicket}
                            className="space-y-4"
                          >
                            {/* Category */}
                            <div className="space-y-2">
                              <label className="text-[10px] font-black uppercase text-muted-foreground tracking-widest block">
                                סוג הפנייה
                              </label>
                              <div className="flex gap-2">
                                {["קריאת תמיכה", "באג במערכת", "הצעה לשיפור", "פיצ'ר חדש"].map(
                                  (cat) => (
                                    <button
                                      type="button"
                                      key={cat}
                                      onClick={() => setTicketCategory(cat)}
                                      className={cn(
                                        "flex-1 py-2 px-2 rounded-xl text-[11px] font-black transition-all duration-200 border",
                                        ticketCategory === cat
                                          ? "bg-primary text-primary-foreground border-primary shadow-sm"
                                          : "bg-card/40 border-border/20 text-muted-foreground hover:bg-muted/50",
                                      )}
                                    >
                                      {cat}
                                    </button>
                                  ),
                                )}
                              </div>
                            </div>

                            {/* Description */}
                            <div className="space-y-2">
                              <label className="text-[10px] font-black uppercase text-muted-foreground tracking-widest block">
                                תיאור הפנייה
                              </label>
                              <textarea
                                placeholder="ספרו לנו מה אפשר לשפר..."
                                value={ticketDescription}
                                onChange={(e) =>
                                  setTicketDescription(e.target.value)
                                }
                                className="w-full min-h-[110px] resize-none rounded-xl border border-border/30 bg-background/40 text-sm text-right p-3 leading-relaxed focus:bg-background focus:border-primary/30 transition-all font-medium placeholder:text-muted-foreground/40 outline-none focus:ring-1 focus:ring-primary/10"
                                required
                              />
                            </div>

                            {/* Screenshot */}
                            <div className="space-y-2">
                              <label className="text-[10px] font-black uppercase text-muted-foreground tracking-widest block">
                                צרף צילום מסך (אופציונלי)
                              </label>
                              <input
                                type="file"
                                accept="image/*"
                                onChange={(e) => {
                                  const file = e.target.files?.[0];
                                  if (file) {
                                    setScreenshotFile(file);
                                    setScreenshotPreview(
                                      URL.createObjectURL(file),
                                    );
                                  }
                                }}
                                className="hidden"
                                id="screenshot-upload"
                              />
                              <label
                                htmlFor="screenshot-upload"
                                className="flex items-center justify-center gap-2 h-9 px-3 border border-dashed border-border/40 hover:border-primary/30 rounded-xl cursor-pointer bg-background/20 hover:bg-primary/5 transition-all text-[11px] font-bold text-muted-foreground hover:text-primary"
                              >
                                <span>📎 לחץ להעלאת תמונה / צילום מסך</span>
                              </label>

                              {screenshotPreview && (
                                <div className="relative rounded-xl overflow-hidden border border-border/50 max-h-36 flex items-center justify-center bg-muted/10 p-1">
                                  <img
                                    src={screenshotPreview}
                                    alt="תצוגה מקדימה"
                                    className="max-h-32 object-contain rounded-lg"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setScreenshotFile(null);
                                      setScreenshotPreview(null);
                                    }}
                                    className="absolute top-1.5 right-1.5 w-6 h-6 bg-destructive text-destructive-foreground rounded-lg flex items-center justify-center transition-all active:scale-90 shadow"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                </div>
                              )}
                            </div>

                            <Button
                              type="submit"
                              disabled={
                                isSendingTicket || !ticketDescription.trim()
                              }
                              className="w-full h-10 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground font-black text-sm shadow-md shadow-primary/20 transition-all active:scale-95 flex items-center justify-center gap-2"
                            >
                              {isSendingTicket ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <>
                                  <Send className="w-3.5 h-3.5 transform rotate-180 shrink-0" />
                                  שליחת פנייה לצוות
                                </>
                              )}
                            </Button>
                          </form>
                        </Card>

                        {/* Left Column: Guidelines Card (lg:col-span-4) */}
                        <Card className="lg:col-span-4 bg-card/50 border border-border/30 backdrop-blur-xl rounded-2xl p-4 sm:p-5 space-y-4 text-right">
                          <div className="space-y-0.5 pb-1 border-b border-border/20">
                            <h3 className="text-sm font-black text-primary">
                              מדריך לפנייה יעילה
                            </h3>
                            <p className="text-[11px] text-muted-foreground">
                              עקבו אחר הדגשים לטיפול מהיר יותר.
                            </p>
                          </div>

                          <div className="space-y-3">
                            {[
                              {
                                title: "פירוט שלבי התקלה",
                                desc: "מה ניסיתם, מה קרה, ומה הציפייה.",
                                icon: MessageSquare,
                              },
                              {
                                title: "צירוף צילום מסך",
                                desc: "מקצר את זמן איתור הבאג משמעותית.",
                                icon: Eye,
                              },
                              {
                                title: "פנייה ישירה למפתחים",
                                desc: "אינו מיועד להודעות פיקודיות.",
                                icon: ShieldCheck,
                              },
                            ].map((item, idx) => {
                              const IconComp = item.icon;
                              return (
                                <div
                                  key={idx}
                                  className="flex gap-3 items-start"
                                >
                                  <div className="w-7 h-7 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0 border border-primary/20">
                                    <IconComp className="w-3.5 h-3.5" />
                                  </div>
                                  <div className="space-y-0.5">
                                    <h4 className="text-[11px] font-black text-foreground">
                                      {item.title}
                                    </h4>
                                    <p className="text-[10px] font-medium text-muted-foreground leading-relaxed">
                                      {item.desc}
                                    </p>
                                  </div>
                                </div>
                              );
                            })}
                          </div>

                          <div className="p-3 rounded-xl bg-primary/5 border border-primary/10">
                            <p className="text-[10px] font-black text-primary mb-0.5 flex items-center gap-1">
                              <AlertCircle className="w-3 h-3" />
                              <span>טיפ מועיל</span>
                            </p>
                            <p className="text-[10px] font-medium text-muted-foreground leading-relaxed">
                              עקבו אחר הסטטוס תחת "הפניות שלי".
                            </p>
                          </div>
                        </Card>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
              {/* end tab content */}
            </div>
          </main>
        </div>{" "}
        {/* Close the extra flex-1 flex-col div wrapper */}
        {/* Detail Slider */}
        <AnimatePresence>
          {selectedItem && (
            <>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setSelectedItem(null)}
                className="fixed inset-0 bg-background/80 backdrop-blur-sm z-[200]"
              />
              <motion.div
                initial={{ x: "100%" }}
                animate={{ x: 0 }}
                exit={{ x: "100%" }}
                className="fixed top-0 right-0 h-screen w-full sm:w-[450px] bg-card border-r border-border/50 shadow-2xl z-[250] flex flex-col"
              >
                <div className="p-4 sm:p-5 border-b border-border/40 flex items-center justify-between bg-card">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-muted text-foreground border border-border/50 flex items-center justify-center font-bold text-xs sm:text-sm shrink-0">
                      {getAuthorName(selectedItem.data)
                        .split(" ")
                        .filter(Boolean)
                        .slice(0, 2)
                        .map((n: string) => n[0])
                        .join("") || "U"}
                    </div>
                    <div>
                      <h3 className="font-bold text-xs sm:text-sm text-foreground truncate max-w-[180px] sm:max-w-none">
                        {getAuthorName(selectedItem.data)}
                      </h3>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span className="text-[10px] font-medium text-muted-foreground">
                          {selectedItem.data.department_name ||
                            (selectedItem.type === "feedback"
                              ? "פניית משוב"
                              : "קריאת תמיכה")}
                        </span>
                        {getStatusBadge(selectedItem.data.status)}
                      </div>
                    </div>
                  </div>
                  <button
                    onClick={() => setSelectedItem(null)}
                    className="p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted rounded-xl transition-all cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
                <div className="flex-grow p-6 overflow-y-auto space-y-6 custom-scrollbar">
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase text-muted-foreground tracking-widest">
                      תוכן הפנייה
                    </label>
                    <div className="p-4 bg-muted/30 rounded-2xl text-sm font-medium leading-relaxed text-foreground border border-border/50">
                      {selectedItem.data.description}
                    </div>
                  </div>
                  {selectedItem.type === "feedback" &&
                    selectedItem.data.screenshot_url && (
                      <div className="space-y-2">
                        <label className="text-[10px] font-black uppercase text-muted-foreground tracking-widest">
                          צילום מסך מצורף
                        </label>
                        <div className="relative rounded-2xl overflow-hidden border border-border/50 max-h-[300px] flex items-center justify-center bg-black/5 hover:bg-black/10 transition-all cursor-pointer group">
                          <img
                            src={getScreenshotUrl(
                              selectedItem.data.screenshot_url,
                            )}
                            alt="צילום מסך פנייה"
                            className="max-w-full max-h-[300px] object-contain"
                            onClick={() =>
                              window.open(
                                getScreenshotUrl(
                                  selectedItem.data.screenshot_url,
                                ),
                                "_blank",
                              )
                            }
                          />
                          <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2">
                            <Eye className="w-5 h-5 text-white" />
                            <span className="text-xs font-black text-white">
                              לחץ להגדלה
                            </span>
                          </div>
                        </div>
                      </div>
                    )}
                  {/* Archive access duration picker if it's an archive restore request */}
                  {(selectedItem.data.category === "archive_restore" ||
                    selectedItem.data.title?.includes("שחזור")) && (
                    <div className="space-y-2 p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/20">
                      <label className="text-[11px] font-black text-amber-700 dark:text-amber-300 block">
                        משך גישה לארכיון בעת אישור
                      </label>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                        {[
                          { val: "24h", label: "24 שעות" },
                          { val: "7d", label: "7 ימים" },
                          { val: "30d", label: "30 ימים" },
                          { val: "permanent", label: "קבוע" },
                        ].map((d) => (
                          <button
                            key={d.val}
                            type="button"
                            onClick={() => setArchiveDuration(d.val as any)}
                            className={cn(
                              "py-1.5 px-2 rounded-xl text-xs font-bold transition-all border cursor-pointer",
                              archiveDuration === d.val
                                ? "bg-primary text-primary-foreground border-primary shadow-xs"
                                : "bg-card/70 text-foreground border-border/40 hover:bg-muted"
                            )}
                          >
                            {d.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="space-y-4">
                    <label className="text-[10px] font-black uppercase text-muted-foreground tracking-widest">
                      מענה רשמי / נימוק
                    </label>
                    <textarea
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder="כתוב כאן את התשובה או הנימוק (חובה במקרה של דחייה)..."
                      className="w-full h-28 p-3.5 bg-background border border-border/50 rounded-2xl text-xs sm:text-sm font-medium text-foreground focus:ring-2 focus:ring-primary/20 transition-all resize-none"
                    />

                    {/* Action buttons */}
                    <div className="space-y-2">
                      {(selectedItem.data.category === "archive_restore" ||
                        selectedItem.data.title?.includes("שחזור")) ? (
                        <div className="grid grid-cols-2 gap-2">
                          <Button
                            onClick={() => handleAdminDecision("approved")}
                            disabled={isSubmittingDecision}
                            className="h-11 rounded-xl font-black bg-emerald-600 hover:bg-emerald-700 text-white shadow-md shadow-emerald-600/20 gap-1.5 cursor-pointer"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            אשר שחזור
                          </Button>
                          <Button
                            onClick={() => handleAdminDecision("rejected")}
                            disabled={isSubmittingDecision}
                            variant="destructive"
                            className="h-11 rounded-xl font-black shadow-md shadow-destructive/20 gap-1.5 cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                            דחה בקשה
                          </Button>
                          <Button
                            onClick={() => handleAdminDecision("in_progress")}
                            disabled={isSubmittingDecision}
                            variant="outline"
                            className="col-span-2 h-10 rounded-xl font-bold border-border/60 hover:bg-muted text-xs gap-1.5 cursor-pointer"
                          >
                            <Clock className="w-3.5 h-3.5 text-blue-500" />
                            סמן כבטיפול
                          </Button>
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-2">
                          <Button
                            onClick={() => handleAdminDecision("done")}
                            disabled={isSubmittingDecision}
                            className="h-11 rounded-xl font-black bg-emerald-600 hover:bg-emerald-700 text-white shadow-md shadow-emerald-600/20 gap-1.5 cursor-pointer"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            סמן כטופל
                          </Button>
                          <Button
                            onClick={() => handleAdminDecision("rejected")}
                            disabled={isSubmittingDecision}
                            variant="destructive"
                            className="h-11 rounded-xl font-black shadow-md shadow-destructive/20 gap-1.5 cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                            דחה פנייה
                          </Button>
                          <Button
                            onClick={() => handleAdminDecision("in_progress")}
                            disabled={isSubmittingDecision}
                            variant="outline"
                            className="col-span-2 h-10 rounded-xl font-bold border-border/60 hover:bg-muted text-xs gap-1.5 cursor-pointer"
                          >
                            <Clock className="w-3.5 h-3.5 text-blue-500" />
                            סמן כבטיפול
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </motion.div>
            </>
          )}
        </AnimatePresence>
        {/* Compose Message Dialog */}
        <AnimatePresence>
          {composeOpen && (
            <>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setComposeOpen(false)}
                className="fixed inset-0 bg-background/80 backdrop-blur-sm z-[200]"
              />
              <motion.div
                initial={{ opacity: 0, scale: 0.95, y: 20 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 20 }}
                className="fixed bottom-0 left-0 right-0 w-full rounded-t-[2.2rem] rounded-b-none md:top-1/2 md:left-1/2 md:-translate-x-1/2 md:-translate-y-1/2 md:bottom-auto md:w-[850px] md:rounded-3xl max-h-[94dvh] bg-card border border-border/50 shadow-2xl z-[250] overflow-hidden flex flex-col"
                dir="rtl"
              >
                {/* Header */}
                <div className="flex justify-between items-center p-6 md:p-8 pb-4 border-b border-border/50 shrink-0">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-primary/10 text-primary border border-primary/20 flex items-center justify-center rotate-3">
                      <MessageSquare className="w-6 h-6" />
                    </div>
                    <div>
                      <h3 className="font-black text-lg text-foreground tracking-tight">
                        הודעה חדשה
                      </h3>
                      <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">
                        שלח הודעה פנימית למפקד
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => setComposeOpen(false)}
                    className="p-2 text-muted-foreground hover:bg-muted rounded-xl transition-all"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {/* Body */}
                <div className="flex flex-col md:flex-row flex-1 overflow-hidden min-h-0">
                  {/* Right Column: Recipient Selection */}
                  <div className="w-full md:w-[45%] flex flex-col border-b md:border-b-0 md:border-l border-border/50 bg-muted/10 p-6 md:p-8">
                    <div className="space-y-4 flex flex-col h-full">
                      <label className="text-[10px] font-black uppercase text-muted-foreground tracking-widest px-1 shrink-0">
                        בחירת נמען
                      </label>

                      {availableCommanders.length > 0 ? (
                        <div className="flex flex-col h-full overflow-hidden space-y-3">
                          <div className="relative shrink-0">
                            <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
                            <input
                              type="text"
                              placeholder="חיפוש לפי שם..."
                              value={recipientSearch}
                              onChange={(e) =>
                                setRecipientSearch(e.target.value)
                              }
                              className="w-full h-10 pr-9 pl-4 bg-background border border-border/50 rounded-xl text-xs font-bold focus:ring-2 focus:ring-primary/20 transition-all outline-none"
                            />
                          </div>

                          <div className="flex-1 overflow-y-auto pr-1 space-y-1.5 custom-scrollbar min-h-[150px]">
                            {availableCommanders
                              .filter(
                                (c) =>
                                  !recipientSearch ||
                                  `${c.is_admin ? "צוות תמיכה" : c.first_name + " " + c.last_name}`
                                    .toLowerCase()
                                    .includes(recipientSearch.toLowerCase()),
                              )
                              .map((c) => (
                                <button
                                  key={c.id}
                                  onClick={() => setComposeTo(c.id.toString())}
                                  className={cn(
                                    "w-full flex items-center gap-3 p-2.5 rounded-xl transition-all border text-right",
                                    composeTo === c.id.toString()
                                      ? "bg-primary/10 border-primary/20 shadow-sm"
                                      : "bg-background border-transparent hover:bg-muted/50 hover:border-border/50",
                                  )}
                                >
                                  <div
                                    className={cn(
                                      "w-9 h-9 rounded-[10px] flex items-center justify-center font-black text-[11px] shrink-0 transition-colors",
                                      composeTo === c.id.toString()
                                        ? "bg-primary text-white"
                                        : c.is_admin
                                          ? "bg-emerald-500/10 text-emerald-600"
                                          : "bg-muted text-muted-foreground",
                                    )}
                                  >
                                    {c.first_name?.[0]}
                                    {c.last_name?.[0]}
                                  </div>
                                  <div className="flex flex-col min-w-0 flex-1">
                                    <span className="text-xs font-bold text-foreground truncate">
                                      {c.first_name} {c.last_name}
                                    </span>
                                    <span className="text-[9px] font-medium text-muted-foreground truncate">
                                      {c.department_name || "מפקד"}
                                    </span>
                                  </div>
                                  {composeTo === c.id.toString() && (
                                    <CheckCircle2 className="w-4 h-4 text-primary shrink-0" />
                                  )}
                                </button>
                              ))}
                          </div>
                        </div>
                      ) : (
                        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-background border border-dashed border-border rounded-2xl">
                          <p className="text-xs font-bold text-muted-foreground">
                            לא נמצאו נמענים זמינים.
                          </p>
                          <p className="text-[9px] text-muted-foreground/60 mt-1">
                            יש להוסיף שוטרים/מפקדים למערכת כדי להתחיל התכתבות.
                          </p>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Left Column: Message Content */}
                  <div className="w-full md:w-[55%] flex flex-col p-6 md:p-8">
                    <div className="flex-1 space-y-6 overflow-y-auto custom-scrollbar pr-1">
                      <div className="space-y-1.5">
                        <label className="text-[10px] font-black uppercase text-muted-foreground tracking-widest px-1">
                          נושא ההודעה
                        </label>
                        <input
                          type="text"
                          value={composeTitle}
                          onChange={(e) => setComposeTitle(e.target.value)}
                          placeholder="הזן כותרת עניינית..."
                          className="w-full h-12 px-4 bg-muted/30 border border-border/50 rounded-xl text-sm font-bold text-foreground focus:ring-2 focus:ring-primary/20 transition-all outline-none"
                        />
                      </div>

                      <div className="space-y-1.5 flex-1 flex flex-col">
                        <label className="text-[10px] font-black uppercase text-muted-foreground tracking-widest px-1">
                          תוכן ההודעה
                        </label>
                        <textarea
                          value={composeDesc}
                          onChange={(e) => setComposeDesc(e.target.value)}
                          placeholder="כתוב את הודעתך כאן..."
                          className="w-full flex-1 min-h-[160px] p-4 bg-muted/30 border border-border/50 rounded-xl text-sm font-bold text-foreground focus:ring-2 focus:ring-primary/20 transition-all resize-none outline-none custom-scrollbar"
                        />
                      </div>
                    </div>

                    <Button
                      onClick={handleSendInternalMessage}
                      disabled={!composeTo || !composeTitle || !composeDesc}
                      className="w-full h-14 rounded-2xl bg-primary hover:bg-primary/90 text-primary-foreground font-black text-base shadow-lg shadow-primary/20 active:scale-[0.98] transition-all mt-6 shrink-0"
                    >
                      <Send className="w-5 h-5 ml-2" />
                      שלח הודעה כעת
                    </Button>
                  </div>
                </div>
              </motion.div>
            </>
          )}
        </AnimatePresence>
        {/* ==================== ADD SYSTEM UPDATE DIALOG ==================== */}
        <AnimatePresence>
          {addUpdateOpen && isSupportTeam && (
            <>
              {/* Backdrop */}
              <motion.div
                key="add-update-backdrop"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setAddUpdateOpen(false)}
                className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-sm"
              />
              {/* Dialog */}
              <motion.div
                key="add-update-dialog"
                initial={{ opacity: 0, scale: 0.96, y: 20 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: 20 }}
                transition={{ type: "spring", stiffness: 400, damping: 30 }}
                className="fixed inset-0 z-[121] flex items-center justify-center p-4"
                style={{ pointerEvents: "none" }}
              >
                <div
                  className="relative w-full max-w-md bg-card rounded-3xl border border-border/40 shadow-2xl p-6 flex flex-col gap-5"
                  style={{ pointerEvents: "auto" }}
                >
                  {/* Header */}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-violet-600 to-primary flex items-center justify-center shadow-lg shadow-primary/20">
                        <Activity className="w-4.5 h-4.5 text-white" />
                      </div>
                      <div>
                        <h2 className="font-black text-base text-foreground">
                          פרסום עדכון גרסה
                        </h2>
                        <p className="text-[10px] text-muted-foreground">
                          הוספת עדכון חדש לכל משתמשי המערכת
                        </p>
                      </div>
                    </div>
                    <button
                      onClick={() => setAddUpdateOpen(false)}
                      className="p-2 rounded-xl hover:bg-muted/60 text-muted-foreground transition-all outline-none"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Version + Date Row */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label className="text-[10px] font-black uppercase text-muted-foreground tracking-widest">
                        גרסה
                      </label>
                      <input
                        type="text"
                        value={newUpdateVersion}
                        onChange={(e) => setNewUpdateVersion(e.target.value)}
                        placeholder="1.1.4"
                        className="w-full h-11 px-3 bg-background border border-border/50 rounded-xl text-sm font-bold text-foreground focus:ring-2 focus:ring-primary/20 transition-all outline-none"
                        dir="ltr"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-[10px] font-black uppercase text-muted-foreground tracking-widest">
                        תאריך שחרור
                      </label>
                      <input
                        type="date"
                        value={newUpdateDate}
                        onChange={(e) => setNewUpdateDate(e.target.value)}
                        className="w-full h-11 px-3 bg-background border border-border/50 rounded-xl text-sm font-bold text-foreground focus:ring-2 focus:ring-primary/20 transition-all outline-none"
                        dir="ltr"
                      />
                    </div>
                  </div>

                  {/* Features */}
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase text-muted-foreground tracking-widest">
                      פיצ'רים ושינויים
                    </label>
                    <div className="space-y-2 max-h-48 overflow-y-auto pr-1 custom-scrollbar">
                      {newUpdateFeatures.map((feat, idx) => (
                        <div key={idx} className="flex items-center gap-2">
                          <input
                            type="text"
                            value={feat}
                            onChange={(e) => {
                              const upd = [...newUpdateFeatures];
                              upd[idx] = e.target.value;
                              setNewUpdateFeatures(upd);
                            }}
                            placeholder={`שינוי ${idx + 1}...`}
                            className="flex-1 h-10 px-3 bg-background border border-border/50 rounded-xl text-sm font-bold text-foreground focus:ring-2 focus:ring-primary/20 transition-all outline-none"
                          />
                          {newUpdateFeatures.length > 1 && (
                            <button
                              onClick={() =>
                                setNewUpdateFeatures(
                                  newUpdateFeatures.filter((_, i) => i !== idx),
                                )
                              }
                              className="p-2 rounded-lg hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition-all outline-none shrink-0"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                    <button
                      onClick={() =>
                        setNewUpdateFeatures([...newUpdateFeatures, ""])
                      }
                      className="flex items-center gap-1.5 text-xs font-black text-primary hover:text-primary/80 transition-colors outline-none mt-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      הוסף שינוי נוסף
                    </button>
                  </div>

                  {/* Submit */}
                  <Button
                    onClick={handleAddSystemUpdate}
                    disabled={
                      !newUpdateVersion ||
                      !newUpdateDate ||
                      newUpdateFeatures.every((f) => !f.trim()) ||
                      isSubmittingUpdate
                    }
                    className="w-full h-12 rounded-2xl bg-gradient-to-r from-violet-600 to-primary text-white font-black text-base shadow-lg shadow-primary/20 active:scale-[0.98] transition-all"
                  >
                    {isSubmittingUpdate ? (
                      <Loader2 className="w-5 h-5 animate-spin" />
                    ) : (
                      <>
                        <CheckCircle2 className="w-4 h-4 ml-2" />
                        פרסם עדכון
                      </>
                    )}
                  </Button>
                </div>
              </motion.div>
            </>
          )}
        </AnimatePresence>
        {/* Mobile Bottom Navigation Bar - Dynamic Contextual */}
        <div className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-background/95 backdrop-blur-md border-t border-border/50 flex justify-around items-center h-16 px-2 safe-area-bottom">
          {activeTab === "messages" || activeTab === "whatsapp-broadcast" ? (
            <>
              <MobileBottomNavLink
                label="חזרה"
                icon={ArrowRight}
                active={false}
                onClick={() => {
                  const fallbackTab = isAdmin ? "admin-view" : "my-tickets";
                  setActiveTab(fallbackTab);
                  setSearchParams({ tab: fallbackTab });
                }}
              />
              <MobileBottomNavLink
                label="צ'אט מפקדים"
                icon={MessageSquare}
                active={activeTab === "messages"}
                onClick={() => {
                  setActiveTab("messages");
                  setSearchParams({ tab: "messages" });
                }}
                badge={totalUnreadCount}
              />
              <MobileBottomNavLink
                label="וואטסאפ"
                icon={Send}
                active={activeTab === "whatsapp-broadcast"}
                onClick={() => {
                  setActiveTab("whatsapp-broadcast");
                  setSearchParams({ tab: "whatsapp-broadcast" });
                }}
              />
            </>
          ) : (
            <>
              {isAdmin ? (
                <MobileBottomNavLink
                  label="ניהול פניות"
                  icon={Filter}
                  active={activeTab === "admin-view"}
                  onClick={() => {
                    setActiveTab("admin-view");
                    setSearchParams({ tab: "admin-view" });
                  }}
                />
              ) : (
                <MobileBottomNavLink
                  label="הפניות שלי"
                  icon={History}
                  active={activeTab === "my-tickets"}
                  onClick={() => {
                    setActiveTab("my-tickets");
                    setSearchParams({ tab: "my-tickets" });
                    fetchMyTickets();
                  }}
                />
              )}
              <MobileBottomNavLink
                label="הודעות"
                icon={MessageSquare}
                active={false}
                onClick={() => {
                  setActiveTab("messages");
                  setSearchParams({ tab: "messages" });
                }}
                badge={totalUnreadCount}
              />
              {!isAdmin && (
                <MobileBottomNavLink
                  label="פנייה"
                  icon={Send}
                  active={activeTab === "send"}
                  onClick={() => {
                    setActiveTab("send");
                    setSearchParams({ tab: "send" });
                  }}
                />
              )}
              {!isAdmin && (
                <MobileBottomNavLink
                  label="מה חדש?"
                  icon={Activity}
                  active={activeTab === "whats-new"}
                  onClick={() => {
                    setActiveTab("whats-new");
                    setSearchParams({ tab: "whats-new" });
                  }}
                />
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
};


export default FeedbackPage;
