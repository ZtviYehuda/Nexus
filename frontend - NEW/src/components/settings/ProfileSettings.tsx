import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Save,
  User as UserIcon,
  Phone,
  Heart,
  Building2,
  Settings2,
  ShieldCheck,
} from "lucide-react";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { cleanUnitName, cn } from "@/lib/utils";
import { motion } from "framer-motion";

interface ProfileSettingsProps {
  user: any;
  formData: any;
  setFormData: (data: any) => void;
  emergencyDetails: any;
  setEmergencyDetails: (data: any) => void;
  relations: string[];
  isSaving: boolean;
  handleSaveProfile: () => void;
  readOnly?: boolean;
}

export function ProfileSettings({
  user,
  formData,
  setFormData,
  emergencyDetails,
  setEmergencyDetails,
  relations,
  isSaving,
  handleSaveProfile,
  readOnly = false,
}: ProfileSettingsProps) {
  const [activeTab, setActiveTab] = useState("personal");


  const tabs = [
    { id: "personal", label: "פרטים", icon: UserIcon },
    { id: "service", label: "שירות", icon: Settings2 },
    { id: "emergency", label: "חירום", icon: Heart },
  ];

  return (
    <div className="w-full pb-24 lg:pb-0">
      <div className="flex flex-col lg:flex-row gap-8 lg:gap-12 items-start">
        
        {/* ── DESKTOP SIDEBAR: PROFILE CARD (HERO) ── */}
        <div className="hidden lg:block lg:w-80 xl:w-[360px] shrink-0 lg:sticky lg:top-24">
          <div className="bg-card/40 backdrop-blur-xl rounded-3xl p-6 border border-border/40 flex flex-col items-center text-center relative overflow-hidden">
            {/* Decorative Background */}
            <div className="absolute top-0 left-0 right-0 h-32 bg-gradient-to-br from-primary/10 via-primary/5 to-transparent -z-10" />

            <div className="relative group mt-4">
              <div className="w-28 h-28 rounded-3xl flex items-center justify-center text-4xl font-black border-[6px] border-white dark:border-slate-950 ring-1 ring-slate-100 dark:ring-slate-800 transition-all relative bg-gradient-to-br from-primary to-primary/80 text-primary-foreground">
                {formData.first_name?.[0]}
                {formData.last_name?.[0]}
              </div>
            </div>

            <div className="mt-5 space-y-1.5 w-full">
              <h1 className="text-2xl font-black text-slate-900 dark:text-white tracking-tight">
                {user?.first_name} {user?.last_name}
              </h1>
            </div>

            <div className="w-full h-px bg-slate-100 dark:bg-slate-800 my-6" />

            <div className="w-full space-y-3">
              <div className="flex justify-center mt-2">
                <span className="px-3 py-1 bg-primary/10 text-primary text-xs font-black rounded-lg border border-primary/20">
                  {user?.username}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Main Settings Area */}
        <div className="flex-1 w-full min-w-0 space-y-6 lg:space-y-8">
          
          {/* Mobile Tab Selector */}
          <div className="block lg:hidden w-full sticky top-0 z-30 pt-2 pb-3 bg-background/90 backdrop-blur-md mb-6">
            <div className="flex items-center justify-between gap-1">
              {tabs.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={cn(
                      "flex flex-col items-center justify-center py-2 flex-1 rounded-xl transition-all duration-300 gap-1.5 font-bold text-[11px]",
                      isActive
                        ? "text-primary bg-primary/10"
                        : "text-muted-foreground hover:text-foreground hover:bg-slate-500/5"
                    )}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Section 1: Personal Details */}
          <div className={cn(activeTab === "personal" ? "block animate-in fade-in duration-200" : "hidden lg:block")}>
            <SectionCard icon={UserIcon} title="פרטים אישיים">
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3.5 sm:gap-6">
                <div className="col-span-1">
                  <InputItem label="שם פרטי" required>
                    <Input
                      disabled={readOnly}
                      value={formData.first_name || user?.first_name || ""}
                      onChange={(e) =>
                        setFormData({ ...formData, first_name: e.target.value })
                      }
                      className="h-11 sm:h-13 bg-background/30 rounded-xl border-border/40 pl-4 font-bold text-sm sm:text-base focus:bg-background/80 transition-all"
                      placeholder="ישראל"
                    />
                  </InputItem>
                </div>

                <div className="col-span-1">
                  <InputItem label="שם משפחה" required>
                    <Input
                      disabled={readOnly}
                      value={formData.last_name || user?.last_name || ""}
                      onChange={(e) =>
                        setFormData({ ...formData, last_name: e.target.value })
                      }
                      className="h-11 sm:h-13 bg-background/30 rounded-xl border-border/40 pl-4 font-bold text-sm sm:text-base focus:bg-background/80 transition-all"
                      placeholder="ישראלי"
                    />
                  </InputItem>
                </div>

                <div className="col-span-2 md:col-span-1">
                  <InputItem label="עיר מגורים">
                    <Input
                      disabled={readOnly}
                      value={formData.city || user?.city || ""}
                      onChange={(e) =>
                        setFormData({ ...formData, city: e.target.value })
                      }
                      className="h-11 sm:h-13 bg-background/30 rounded-xl border-border/40 pl-4 font-bold text-sm sm:text-base focus:bg-background/80 transition-all"
                      placeholder="תל אביב"
                    />
                  </InputItem>
                </div>

                <div className="col-span-2 sm:col-span-1">
                  <InputItem label="מספר טלפון">
                    <Input
                      type="tel"
                      inputMode="tel"
                      disabled={readOnly}
                      value={formData.phone_number || user?.phone_number || ""}
                      onChange={(e) =>
                        setFormData({ ...formData, phone_number: e.target.value })
                      }
                      className="h-11 sm:h-13 bg-background/30 rounded-xl border-border/40 pl-4 font-bold text-sm sm:text-base focus:bg-background/80 transition-all text-right placeholder:text-right"
                      dir="rtl"
                      placeholder="050-0000000"
                    />
                  </InputItem>
                </div>

                <div className="col-span-2 sm:col-span-1">
                  <InputItem label="כתובת אימייל">
                    <Input
                      disabled={readOnly}
                      value={formData.email || user?.email || ""}
                      onChange={(e) =>
                        setFormData({ ...formData, email: e.target.value })
                      }
                      className="h-11 sm:h-13 bg-background/30 rounded-xl border-border/40 pl-4 font-bold text-sm sm:text-base focus:bg-background/80 transition-all"
                      placeholder="israel@example.com"
                    />
                  </InputItem>
                </div>

                <div className="col-span-2 sm:col-span-1">
                  <InputItem label="תאריך לידה">
                    <Input
                      disabled={readOnly}
                      type="date"
                      value={formData.birth_date || user?.birth_date || ""}
                      onChange={(e) =>
                        setFormData({ ...formData, birth_date: e.target.value })
                      }
                      className="h-11 sm:h-13 bg-background/30 rounded-xl border-border/40 pl-4 font-bold text-sm sm:text-base text-right focus:bg-background/80 transition-all"
                    />
                  </InputItem>
                </div>
              </div>
            </SectionCard>
          </div>

          {/* Section 2: Service & Identifiers */}
          <div className={cn(activeTab === "service" ? "block animate-in fade-in duration-200" : "hidden lg:block")}>
            <SectionCard icon={Settings2} title="פרטי שירות ומזהים">
              <div className="grid grid-cols-2 gap-3.5 sm:gap-6">
                <div className="col-span-1">
                  <InputItem label="שם משתמש" required>
                    <div className="relative group">
                      <Input
                        disabled={readOnly}
                        value={formData.username ?? user?.username ?? ""}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            username: e.target.value.toLowerCase().trim(),
                          })
                        }
                        className="h-11 sm:h-13 bg-background/30 rounded-xl border-border/40 pl-11 pr-10 font-bold text-sm sm:text-base text-left focus:bg-background/80 transition-all"
                        placeholder="שם משתמש באנגלית"
                        dir="ltr"
                      />
                      <div className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 rounded-lg bg-primary/10 text-primary pointer-events-none">
                        <ShieldCheck className="w-3.5 h-3.5" />
                      </div>
                    </div>
                  </InputItem>
                </div>

                <div className="col-span-1">
                  <InputItem label="תאריך גיוס">
                    <Input
                      disabled={readOnly}
                      type="date"
                      value={formData.enlistment_date || user?.enlistment_date || ""}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          enlistment_date: e.target.value,
                        })
                      }
                      className="h-11 sm:h-13 bg-background/30 rounded-xl border-border/40 pl-4 font-bold text-sm sm:text-base text-right focus:bg-background/80 transition-all"
                    />
                  </InputItem>
                </div>
              </div>

              {/* Organizational Context */}
              <div className="mt-6 pt-5 border-t border-border/40">
                <h4 className="text-[10px] font-black text-muted-foreground uppercase tracking-widest mb-3 flex items-center gap-2">
                  <Building2 className="w-3.5 h-3.5" /> שיוך ארגוני
                </h4>
                <div className="grid grid-cols-3 gap-2 sm:gap-4">
                  <UnitBadge
                    label="מחלקה"
                    value={cleanUnitName(user?.department_name)}
                  />
                  <UnitBadge
                    label="מדור"
                    value={cleanUnitName(user?.section_name)}
                  />
                  <UnitBadge
                    label="חוליה"
                    value={cleanUnitName(user?.team_name)}
                  />
                </div>
              </div>
            </SectionCard>
          </div>

          {/* Section 3: Emergency Contact */}
          <div className={cn(activeTab === "emergency" ? "block animate-in fade-in duration-200" : "hidden lg:block")}>
            <SectionCard icon={Heart} title="איש קשר לחירום">
              <div className="grid grid-cols-2 gap-3.5 sm:gap-6 text-right">
                <div className="col-span-2">
                  <InputItem label="שם מלא של איש הקשר">
                    <Input
                      disabled={readOnly}
                      value={emergencyDetails.name}
                      onChange={(e) =>
                        setEmergencyDetails({
                          ...emergencyDetails,
                          name: e.target.value,
                        })
                      }
                      className="h-11 sm:h-13 bg-background/30 rounded-xl border-border/40 pl-4 font-bold text-sm sm:text-base focus:bg-background/80 transition-all"
                      placeholder="משה כהן"
                    />
                  </InputItem>
                </div>

                <div className="col-span-1">
                  <InputItem label="קרבה">
                    <select
                      disabled={readOnly}
                      value={emergencyDetails.relation}
                      onChange={(e) =>
                        setEmergencyDetails({
                          ...emergencyDetails,
                          relation: e.target.value,
                        })
                      }
                      className="w-full h-11 sm:h-13 bg-background/30 rounded-xl border border-border/40 px-3 font-bold text-sm sm:text-base appearance-none cursor-pointer focus:bg-background/80 transition-all outline-none"
                    >
                      <option value="">בחר קרבה...</option>
                      {relations.map((rel) => (
                        <option key={rel} value={rel}>
                          {rel}
                        </option>
                      ))}
                    </select>
                  </InputItem>
                </div>

                <div className="col-span-1">
                  <InputItem label="מספר טלפון לחירום">
                    <div className="relative group">
                      <Input
                        type="tel"
                        inputMode="tel"
                        disabled={readOnly}
                        value={emergencyDetails.phone}
                        onChange={(e) =>
                          setEmergencyDetails({
                            ...emergencyDetails,
                            phone: e.target.value,
                          })
                        }
                        className="h-11 sm:h-13 bg-background/30 rounded-xl border-border/40 pl-4 pr-10 font-bold text-sm sm:text-base focus:bg-background/80 transition-all text-right placeholder:text-right"
                        dir="rtl"
                        placeholder="05X-XXXXXXX"
                      />
                      <div className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 rounded-lg bg-red-500/10 text-red-600">
                        <Phone className="w-3.5 h-3.5" />
                      </div>
                    </div>
                  </InputItem>
                </div>
              </div>
            </SectionCard>
          </div>


          {!readOnly && (
            <div className="flex justify-end pt-2 sm:pt-4">
              <Button
                onClick={handleSaveProfile}
                disabled={isSaving}
                className="w-full sm:w-auto h-12 sm:h-14 px-8 sm:px-12 rounded-xl sm:rounded-2xl font-black text-base sm:text-lg transition-all hover:scale-[1.01] active:scale-[0.99] shadow-md bg-primary text-primary-foreground"
              >
                {isSaving ? (
                  <div className="w-5 h-5 border-3 border-white border-t-transparent animate-spin rounded-full ml-3" />
                ) : (
                  <Save className="w-5 h-5 ml-3" />
                )}
                שמור שינויים במערכת
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// --- Uniform UI Components for Settings ---

function SectionCard({ title, children, badge, icon: Icon }: any) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      className="bg-card/40 backdrop-blur-xl rounded-2xl sm:rounded-3xl border border-border/40 overflow-hidden shadow-sm"
    >
      <div className="flex items-center justify-between px-3 py-3 sm:px-5 sm:py-4 border-b border-border/40 bg-slate-500/[0.02]">
        <div className="flex items-center gap-2.5">
          {Icon && <Icon className="w-4.5 h-4.5 text-primary shrink-0" />}
          <h3 className="text-sm sm:text-base font-black text-slate-800 dark:text-slate-100 uppercase tracking-tight">
            {title}
          </h3>
        </div>
        {badge}
      </div>
      <div className="p-3 sm:p-6">{children}</div>
    </motion.div>
  );
}

function InputItem({ label, required, children }: any) {
  return (
    <div className="flex flex-col gap-1.5 w-full">
      <Label className="flex items-center gap-1 text-[11px] text-muted-foreground font-black uppercase tracking-widest pl-1">
        {label}
        {required && <span className="text-rose-500/80 mr-0.5">*</span>}
      </Label>
      <div className="relative">{children}</div>
    </div>
  );
}

function UnitBadge({ label, value }: any) {
  return (
    <div className="p-3 rounded-xl bg-primary/[0.03] border border-border/30 text-center">
      <span className="text-[10px] font-black text-primary/50 block mb-1.5 uppercase tracking-widest leading-none">
        {label}
      </span>
      <span className="font-bold text-xs sm:text-sm text-foreground block truncate">
        {value || "—"}
      </span>
    </div>
  );
}


