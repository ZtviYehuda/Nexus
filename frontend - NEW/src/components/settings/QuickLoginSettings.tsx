import { useState, useEffect } from "react";
import apiClient from "@/config/api.client";
import { Button } from "@/components/ui/button";
import { ShieldCheck, Fingerprint, CheckCircle2, ShieldOff, Loader2, AlertCircle, Eye, EyeOff } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";

/**
 * Quick login (biometric passkey / PIN) setup.
 * Lives in the Security settings tab.
 */
export function QuickLoginSettings({ user }: { user: any }) {
  const [biometricRegistered, setBiometricRegistered] = useState(false);
  const [biometricPassword, setBiometricPassword] = useState("");
  const [showBioPassword, setShowBioPassword] = useState(false);
  const [biometricLoading, setBiometricLoading] = useState(false);
  const [biometricError, setBiometricError] = useState("");
  const [showPinSetup, setShowPinSetup] = useState(false);
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");

  useEffect(() => {
    const stored = localStorage.getItem(`biometric_registered_${user?.username}`);
    setBiometricRegistered(!!stored);
  }, [user?.username]);

  // WebAuthn Helpers
  const base64urlToBytes = (base64url: string): Uint8Array => {
    const base64 = base64url.replace(/-/g, "+").replace(/_/g, "/");
    const padLen = (4 - (base64.length % 4)) % 4;
    const padded = base64 + "=".repeat(padLen);
    const binary = window.atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  };

  const bufferToBase64url = (buffer: ArrayBuffer): string => {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return window.btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
  };

  // Simple hash function (better than base64, but still client-side)
  const hashPin = async (pin: string): Promise<string> => {
    const encoder = new TextEncoder();
    const data = encoder.encode(pin + user.username); // Salt with username
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  };

  const handleVerifyPassword = async () => {
    setBiometricError("");
    if (!biometricPassword.trim()) {
      setBiometricError("יש להזין את הסיסמה כדי לאמת את זהותך");
      return;
    }
    
    setBiometricLoading(true);
    
    try {
      // Verify password with server before proceeding
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: user.username,
          password: biometricPassword,
        }),
      });

      if (!response.ok) {
        setBiometricError("הסיסמה שהוזנה שגויה");
        setBiometricLoading(false);
        return;
      }

      // Password verified, show PIN setup
      setShowPinSetup(true);
      setBiometricLoading(false);
    } catch (err: any) {
      console.error("Password verification error:", err);
      setBiometricError(err.message || "שגיאה באימות סיסמה");
      setBiometricLoading(false);
    }
  };

  const handleCreatePin = async () => {
    setBiometricError("");
    
    // Validate PIN
    if (!newPin || newPin.length < 4 || newPin.length > 6 || !/^\d+$/.test(newPin)) {
      setBiometricError("יש להזין קוד PIN תקין (4-6 ספרות)");
      return;
    }

    if (newPin !== confirmPin) {
      setBiometricError("הקודים אינם תואמות");
      return;
    }

    setBiometricLoading(true);
    
    try {
      // Hash the PIN
      const pinHash = await hashPin(newPin);

      // Request refresh token from server
      const refreshResp = await apiClient.post("/auth/refresh-token", {
        username: user.username,
        password: biometricPassword,
      });

      if (!refreshResp.data || !refreshResp.data.refreshToken) {
        throw new Error("לא ניתן לקבל טוקן רענון מהשרת");
      }

      const refreshToken = refreshResp.data.refreshToken;

      // Store PIN hash and refresh token
      localStorage.setItem(`biometric_pin_${user.username}`, pinHash);
      localStorage.setItem(`biometric_refresh_${user.username}`, refreshToken);
      localStorage.setItem(`biometric_registered_${user.username}`, "1");
      localStorage.setItem("biometric_last_user", user.username);

      setBiometricRegistered(true);
      setNewPin("");
      setConfirmPin("");
      setShowPinSetup(false);
      
      toast.success("קוד PIN הוגדר בהצלחה!");
      
      // Check if we can also register with browser Credential Manager
      if ("credentials" in navigator && (window as any).PasswordCredential) {
        try {
          const cred = new (window as any).PasswordCredential({
            id: user.username,
            password: biometricPassword,
            name: `${user.first_name} ${user.last_name}`,
          });
          await navigator.credentials.store(cred);
          toast.success("המכשיר סונכרן לזיהוי ביומטרי");
        } catch (e) {
          console.warn("Credential storage failed", e);
        }
      }
      
      setBiometricPassword("");
    } catch (err: any) {
      console.error("PIN registration error:", err);
      setBiometricError(err.message || "שגיאה בהפעלת כניסה מהירה");
    } finally {
      setBiometricLoading(false);
    }
  };

  const handleRegisterBiometricsOnly = async () => {
    setBiometricLoading(true);
    setBiometricError("");

    try {
      // Step 1: Get registration options from server
      const optionsResp = await apiClient.get("/auth/webauthn/register/options");
      const options = optionsResp.data;

      // Transform from base64url to ArrayBuffers where needed
      const creationOptions: CredentialCreationOptions = {
        publicKey: {
          ...options,
          challenge: base64urlToBytes(options.challenge),
          user: {
            ...options.user,
            id: base64urlToBytes(options.user.id),
          },
          excludeCredentials: options.excludeCredentials?.map((cred: any) => ({
            ...cred,
            id: base64urlToBytes(cred.id),
          })),
        },
      };

      // Step 2: Trigger the OS biometric prompt
      const credential = await navigator.credentials.create(creationOptions) as any;

      if (!credential) {
        throw new Error("לא התקבלו פרטי זיהוי מהמכשיר");
      }

      // Step 3: Prepare response for server verification
      const verifyData = {
        id: credential.id,
        rawId: bufferToBase64url(credential.rawId),
        type: credential.type,
        response: {
          attestationObject: bufferToBase64url(credential.response.attestationObject),
          clientDataJSON: bufferToBase64url(credential.response.clientDataJSON),
          transports: credential.getTransports ? credential.getTransports() : undefined,
        },
      };

      // Step 4: Verify with server
      await apiClient.post("/auth/webauthn/register/verify", verifyData);

      localStorage.setItem(`biometric_registered_${user.username}`, "1");
      localStorage.setItem("biometric_last_user", user.username);
      setBiometricRegistered(true);
      setBiometricPassword("");
      toast.success("המכשיר נרשם לזיהוי ביומטרי (Passkey) בהצלחה!");
    } catch (err: any) {
      console.error("Passkey registration failed:", err);
      if (err.name === "NotAllowedError") {
        setBiometricError("הרישום בוטל על ידי המשתמש");
      } else {
        setBiometricError(err.message || "שגיאה ברישום הביומטרי. וודא שהדפדפן תומך.");
      }
    } finally {
      setBiometricLoading(false);
    }
  };

  const handleRemoveBiometric = () => {
    const username = user?.username;
    if (username) {
      localStorage.removeItem(`biometric_pin_${username}`);
      localStorage.removeItem(`biometric_refresh_${username}`);
      localStorage.removeItem(`biometric_registered_${username}`);
    }
    setBiometricRegistered(false);
    setBiometricPassword("");
    setNewPin("");
    setConfirmPin("");
    setShowPinSetup(false);
    setBiometricError("");
    toast.success("כניסה מהירה בוטלה");
  };

  return (
    <SectionCard
      icon={Fingerprint}
      title="כניסה ביומטרית וזיהוי פנים"
      badge={
        biometricRegistered ? (
          <span className="flex items-center gap-1 text-[10px] font-black text-emerald-600 bg-emerald-500/10 border border-emerald-500/20 rounded-full px-2.5 py-1">
            <CheckCircle2 className="w-3 h-3" /> מופעל
          </span>
        ) : (
          <span className="flex items-center gap-1 text-[10px] font-black text-muted-foreground bg-muted/40 border border-border/40 rounded-full px-2.5 py-1">
            <ShieldOff className="w-3 h-3" /> לא מופעל
          </span>
        )
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-start gap-3">
          <div className="w-12 h-11 rounded-2xl bg-primary/10 flex items-center justify-center shrink-0">
            <Fingerprint className="w-5 h-5 text-primary" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-bold text-foreground">כניסה מהירה ומאובטחת</p>
            <p className="text-xs font-medium text-muted-foreground leading-relaxed">
              מאפשר להתחבר למערכת באמצעות טביעת אצבע, זיהוי פנים או קוד PIN, ללא צורך בהקשת סיסמה בכל פעם.
            </p>
          </div>
        </div>

        {biometricRegistered ? (
          <div className="space-y-4">
            <div className="p-3 rounded-xl bg-emerald-500/5 border border-emerald-500/10 text-emerald-600 text-xs font-bold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4" />
              המכשיר שלך רשום לכניסה מהירה.
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={handleRemoveBiometric}
              className="w-full h-11 rounded-xl border-red-500/20 bg-red-500/5 text-red-600 hover:bg-red-500/10 font-black text-sm gap-2"
            >
              <ShieldOff className="w-4 h-4" />
              בטל כניסה מהירה במכשיר זה
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            {!showPinSetup ? (
              <>
                <div className="space-y-3">
                  <Label className="text-[10px] font-black text-muted-foreground uppercase tracking-wider pr-1">
                    אימות סיסמה להפעלה
                  </Label>
                  <div className="relative">
                    <Input
                      type={showBioPassword ? "text" : "password"}
                      placeholder="הזן את סיסמת המערכת שלך"
                      value={biometricPassword}
                      onChange={(e) => { setBiometricPassword(e.target.value); setBiometricError(""); }}
                      className="h-11 rounded-xl border-border/40 bg-background/40 font-bold pr-4 pl-12"
                    />
                    <button
                      type="button"
                      onClick={() => setShowBioPassword(v => !v)}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                    >
                      {showBioPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {biometricError && (
                  <div className="flex items-center gap-2 text-rose-500 bg-rose-500/10 border border-rose-500/20 p-3 rounded-xl text-xs font-bold">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    {biometricError}
                  </div>
                )}

                <div className="flex flex-col sm:flex-row gap-3">
                  <Button
                    type="button"
                    onClick={handleRegisterBiometricsOnly}
                    disabled={biometricLoading || !biometricPassword}
                    className="flex-1 h-11 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground font-black text-sm gap-2"
                  >
                    {biometricLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Fingerprint className="w-4 h-4" />
                    )}
                    רשום ביומטרי (טביעת אצבע)
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleVerifyPassword}
                    disabled={biometricLoading || !biometricPassword}
                    className="flex-1 h-11 rounded-xl border-primary/20 hover:bg-primary/5 font-black text-sm gap-2 text-primary"
                  >
                    {biometricLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <ShieldCheck className="w-4 h-4" />
                    )}
                    הגדר קוד PIN לגיבוי
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div className="p-3 rounded-xl bg-blue-500/5 border border-blue-500/10 text-blue-600 text-[11px] font-bold leading-relaxed">
                  כעת הגדר קוד PIN לגיבוי. בפעם הבאה שתתחבר, תוכל להשתמש גם בזיהוי ביומטרי של המכשיר.
                </div>
                
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label className="text-[10px] font-black text-muted-foreground uppercase tracking-wider pr-1 text-center block">
                      קוד PIN
                    </Label>
                    <Input
                      type="password"
                      inputMode="numeric"
                      placeholder="4-6 ספרות"
                      value={newPin}
                      onChange={(e) => { 
                        const val = e.target.value.replace(/\D/g, '').slice(0, 6);
                        setNewPin(val); 
                        setBiometricError(""); 
                      }}
                      className="h-11 rounded-xl border-border/40 bg-background/40 font-mono tracking-widest text-center text-lg"
                      maxLength={6}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label className="text-[10px] font-black text-muted-foreground uppercase tracking-wider pr-1 text-center block">
                      אימות קוד
                    </Label>
                    <Input
                      type="password"
                      inputMode="numeric"
                      placeholder="חזור על הקוד"
                      value={confirmPin}
                      onChange={(e) => { 
                        const val = e.target.value.replace(/\D/g, '').slice(0, 6);
                        setConfirmPin(val); 
                        setBiometricError(""); 
                      }}
                      className="h-11 rounded-xl border-border/40 bg-background/40 font-mono tracking-widest text-center text-lg"
                      maxLength={6}
                    />
                  </div>
                </div>

                {biometricError && (
                  <div className="flex items-center gap-2 text-rose-500 bg-rose-500/10 border border-rose-500/20 p-3 rounded-xl text-xs font-bold">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    {biometricError}
                  </div>
                )}

                <div className="flex gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setShowPinSetup(false);
                      setNewPin("");
                      setConfirmPin("");
                      setBiometricError("");
                    }}
                    className="flex-1 h-11 rounded-xl font-black text-sm"
                  >
                    ביטול
                  </Button>
                  <Button
                    type="button"
                    onClick={handleCreatePin}
                    disabled={biometricLoading || !newPin || !confirmPin}
                    className="flex-2 h-11 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground font-black text-sm gap-2"
                  >
                    {biometricLoading ? (
                      <div className="w-4 h-4 border-2 border-white border-t-transparent animate-spin rounded-full" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4" />
                    )}
                    הפעל כניסה מהירה
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </SectionCard>
  );
}

function SectionCard({ title, children, badge, icon: Icon }: any) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-2">
          {Icon && <Icon className="w-4 h-4 text-primary shrink-0" />}
          <h3 className="text-sm font-black tracking-tight text-foreground">{title}</h3>
        </div>
        {badge}
      </div>
      <div className="bg-card/40 backdrop-blur-xl rounded-2xl border border-border/40 p-4 sm:p-6 overflow-hidden">
        {children}
      </div>
    </div>
  );
}
