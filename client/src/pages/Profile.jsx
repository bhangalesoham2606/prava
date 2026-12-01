import DashboardLayout from "@/components/DashboardLayout";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { api } from "@/lib/api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  ShieldCheck,
  Smartphone,
  Trash2,
  User,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";

export default function Profile() {
  const queryClient = useQueryClient();
  const { logout } = useAuth();

  // Account Form States
  const [accountForm, setAccountForm] = useState({
    name: "",
    email: "",
    phone: "",
  });
  const [accountMessage, setAccountMessage] = useState("");
  const [accountError, setAccountError] = useState("");

  // Password Form States
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  // Account deletion dialog state
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deleteReason, setDeleteReason] = useState("");

  // Fetch Current User & Profile
  const authQuery = useQuery({
    queryKey: ["auth", "me"],
    queryFn: () => api.auth.me(),
  });

  const profileQuery = useQuery({
    queryKey: ["user", "profile"],
    queryFn: () => api.user.profile(),
  });

  const businessesQuery = useQuery({
    queryKey: ["businesses", "list"],
    queryFn: () => api.businesses.list(),
  });

  const user = profileQuery.data || authQuery.data;
  const business = businessesQuery.data?.[0];

  useEffect(() => {
    if (user) {
      setAccountForm({
        name: user.name || "",
        email: user.email || "",
        phone: user.phone || "",
      });
    }
  }, [user?.id, user?.name, user?.email, user?.phone]);

  // Business Profile Form States
  const [bizForm, setBizForm] = useState({
    name: "",
    legalName: "",
    businessType: "Private Limited Company",
    industry: "Financial Technology",
    gstin: "",
    email: "",
    phone: "",
    addressLine1: "",
    city: "",
    state: "",
    postalCode: "",
    financialYear: "April–March",
    currency: "INR",
  });
  const [bizSaveSuccess, setBizSaveSuccess] = useState(false);

  useEffect(() => {
    if (business) {
      setBizForm({
        name: business.name || "",
        legalName: business.legalName || business.name || "",
        businessType: business.businessType || "Private Limited Company",
        industry: business.industry || "Software & Technology",
        gstin: business.gstin || "",
        email: business.email || "",
        phone: business.phone || "",
        addressLine1: business.addressLine1 || "",
        city: business.city || "",
        state: business.state || "",
        postalCode: business.postalCode || "",
        financialYear: business.financialYear || "April–March",
        currency: business.currency || "INR",
      });
    }
  }, [business]);

  const updateAccountMutation = useMutation({
    mutationFn: (body) => api.user.updateProfile(body),
    onSuccess: () => {
      setAccountError("");
      setAccountMessage("Account details saved and persisted.");
      void queryClient.invalidateQueries({ queryKey: ["user", "profile"] });
      void queryClient.invalidateQueries({ queryKey: ["auth", "me"] });
      toast.success("Account profile updated.");
    },
    onError: (err) => {
      const msg = err.message || "Failed to update account profile.";
      setAccountError(msg);
      setAccountMessage("");
      toast.error(msg);
    },
  });

  const handleAccountSave = (e) => {
    e.preventDefault();
    setAccountError("");
    setAccountMessage("");
    if (!accountForm.name.trim() || accountForm.name.trim().length < 2) {
      setAccountError("Display name must be at least 2 characters.");
      return;
    }
    updateAccountMutation.mutate({
      name: accountForm.name.trim(),
      email: accountForm.email.trim() || null,
      phone: accountForm.phone.trim() || null,
    });
  };

  const updateBusinessMutation = useMutation({
    mutationFn: (body) => api.businesses.updateProfile(body),
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: ["businesses"] });
      setBizSaveSuccess(true);
      setTimeout(() => setBizSaveSuccess(false), 4000);
      toast.success("Business profile saved successfully.", {
        description: `Workspace '${data.name}' settings updated.`,
      });
    },
    onError: (err) => {
      toast.error(err.message || "Failed to update business profile.");
    },
  });

  const handleBusinessSave = (e) => {
    e.preventDefault();
    if (!business?.id) {
      toast.error("No active business workspace detected.");
      return;
    }
    updateBusinessMutation.mutate({
      businessId: business.id,
      ...bizForm,
    });
  };

  const changePasswordMutation = useMutation({
    mutationFn: (body) => api.user.changePassword(body),
    onSuccess: (data) => {
      setErrorMessage("");
      setSuccessMessage(data.message || "Password updated successfully.");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      toast.success(data.message || "Password changed successfully.");
    },
    onError: (error) => {
      const msg = error.message || "Failed to update password. Please check your credentials.";
      setErrorMessage(msg);
      setSuccessMessage("");
      toast.error(msg);
    },
  });

  const logoutOthersMutation = useMutation({
    mutationFn: () => api.user.logoutOtherSessions(),
    onSuccess: (data) => {
      toast.success(data.message || "Other active sessions signed out.");
    },
    onError: (error) => {
      toast.error(error.message || "Failed to revoke other sessions.");
    },
  });

  const deleteRequestMutation = useMutation({
    mutationFn: (body) => api.user.requestAccountDeletion(body),
    onSuccess: (data) => {
      setDeleteDialogOpen(false);
      setDeleteConfirmText("");
      setDeleteReason("");
      toast.success(data.message || "Account deletion request submitted.");
    },
    onError: (error) => {
      toast.error(error.message || "Failed to submit account deletion request.");
    },
  });

  const handlePasswordChange = (e) => {
    e.preventDefault();
    setErrorMessage("");
    setSuccessMessage("");

    if (!currentPassword) {
      setErrorMessage("Please enter your current password.");
      return;
    }
    if (!newPassword || newPassword.length < 8) {
      setErrorMessage("New password must be at least 8 characters long.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMessage("New password and confirmation password do not match.");
      return;
    }
    if (newPassword === currentPassword) {
      setErrorMessage("New password cannot be the same as your current password.");
      return;
    }

    changePasswordMutation.mutate({
      currentPassword,
      newPassword,
      confirmPassword,
    });
  };

  if (profileQuery.isLoading && authQuery.isLoading) {
    return (
      <DashboardLayout>
        <div className="flex min-h-[50vh] items-center justify-center text-sm text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" />
          Loading account &amp; security settings...
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <div className="mx-auto max-w-5xl space-y-8 py-4 pb-12">
        {/* Page Header */}
        <div className="flex flex-col gap-4 border-b border-white/[0.08] pb-6 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-3 py-1 text-[11px] font-medium text-muted-foreground">
              <ShieldCheck className="size-3.5 text-primary" />
              Account &amp; Security
            </div>
            <h1 className="mt-2.5 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              Account Settings &amp; Security
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Manage your personal identity, password credentials, active sessions, and business profile.
            </p>
          </div>

          <Button
            variant="outline"
            onClick={() => void logout()}
            className="h-9 gap-2 border-destructive/30 text-destructive hover:bg-destructive/10"
          >
            <LogOut className="size-4" />
            Sign Out
          </Button>
        </div>

        {/* Account & Password Grid */}
        <div className="grid gap-6 md:grid-cols-2">
          {/* 1. Account Information */}
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle className="flex items-center gap-2 text-base">
                  <User className="size-4 text-primary" />
                  Account Profile
                </CardTitle>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                  <span className="size-1.5 rounded-full bg-emerald-500" />
                  {user?.role ? String(user.role).toUpperCase() : "ACTIVE"}
                </span>
              </div>
              <CardDescription>
                Update your name, email address, and phone number. Changes persist across sessions.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {accountError && (
                <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" />
                  <span>{accountError}</span>
                </div>
              )}
              {accountMessage && (
                <div className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
                  <span>{accountMessage}</span>
                </div>
              )}

              <form onSubmit={handleAccountSave} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="acc-name">Full Name</Label>
                  <Input
                    id="acc-name"
                    required
                    value={accountForm.name}
                    onChange={(e) => setAccountForm((prev) => ({ ...prev, name: e.target.value }))}
                    placeholder="Your full name"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="acc-email">Primary Email</Label>
                  <Input
                    id="acc-email"
                    type="email"
                    value={accountForm.email}
                    onChange={(e) => setAccountForm((prev) => ({ ...prev, email: e.target.value }))}
                    placeholder="you@company.in"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="acc-phone">Phone Number</Label>
                  <Input
                    id="acc-phone"
                    value={accountForm.phone}
                    onChange={(e) => setAccountForm((prev) => ({ ...prev, phone: e.target.value }))}
                    placeholder="+91 98200 12345"
                  />
                </div>

                <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#07090E] px-3 py-2 text-xs text-muted-foreground">
                  <span>Associated Business</span>
                  <span className="font-medium text-foreground">{business?.name || "None selected"}</span>
                </div>

                <Button type="submit" disabled={updateAccountMutation.isPending} className="w-full">
                  {updateAccountMutation.isPending ? "Saving Changes..." : "Save Account Details"}
                </Button>
              </form>
            </CardContent>
          </Card>

          {/* 2. Security & Password */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <KeyRound className="size-4 text-primary" />
                Password &amp; Session Security
              </CardTitle>
              <CardDescription>
                Update your password or terminate all other active sessions across devices.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              {errorMessage && (
                <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" />
                  <span>{errorMessage}</span>
                </div>
              )}
              {successMessage && (
                <div className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
                  <span>{successMessage}</span>
                </div>
              )}

              <form onSubmit={handlePasswordChange} className="space-y-3.5">
                <div className="space-y-1.5">
                  <Label htmlFor="curr-pass">Current Password</Label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      id="curr-pass"
                      type={showCurrent ? "text" : "password"}
                      required
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      placeholder="Enter current password"
                      className="pl-9 pr-9"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCurrent(!showCurrent)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      aria-label="Toggle current password visibility"
                    >
                      {showCurrent ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="new-pass">New Password (min 8 characters)</Label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      id="new-pass"
                      type={showNew ? "text" : "password"}
                      required
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="At least 8 characters"
                      className="pl-9 pr-9"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNew(!showNew)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      aria-label="Toggle new password visibility"
                    >
                      {showNew ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="confirm-pass">Confirm New Password</Label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      id="confirm-pass"
                      type="password"
                      required
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter new password"
                      className="pl-9"
                    />
                  </div>
                </div>

                <Button
                  type="submit"
                  disabled={changePasswordMutation.isPending || !currentPassword || newPassword.length < 8}
                  className="w-full"
                >
                  {changePasswordMutation.isPending ? "Updating Password..." : "Update Password"}
                </Button>
              </form>

              <div className="border-t border-white/[0.08] pt-4 space-y-3">
                <div className="flex items-start gap-2.5 rounded-lg border border-white/[0.06] bg-[#07090E] p-3 text-xs">
                  <Smartphone className="mt-0.5 size-4 shrink-0 text-primary" />
                  <div>
                    <p className="font-medium text-foreground">Two-Step OTP Protection</p>
                    <p className="mt-0.5 text-muted-foreground">
                      Email/SMS OTP verification is active for high-risk sign-ins and password resets.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={logoutOthersMutation.isPending}
                    onClick={() => logoutOthersMutation.mutate()}
                    className="flex-1"
                  >
                    {logoutOthersMutation.isPending ? "Revoking..." : "Log Out Other Sessions"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setDeleteDialogOpen(true)}
                    className="border-destructive/30 text-destructive hover:bg-destructive/10"
                  >
                    <Trash2 className="mr-1.5 size-3.5" />
                    Request Deletion
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* 3. Business Profile & Legal Entity */}
        {business && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Building2 className="size-4 text-primary" />
                Business Profile &amp; Legal Entity
              </CardTitle>
              <CardDescription>
                Update legal entity details, official GSTIN, registered address, and financial year settings.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {bizSaveSuccess && (
                <div className="mb-4 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="size-4 shrink-0" />
                  <span>Business profile successfully updated.</span>
                </div>
              )}

              <form onSubmit={handleBusinessSave} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>Trade Name *</Label>
                    <Input
                      required
                      value={bizForm.name}
                      onChange={(e) => setBizForm((prev) => ({ ...prev, name: e.target.value }))}
                      placeholder="e.g. Prava Technologies"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Legal Entity Name</Label>
                    <Input
                      value={bizForm.legalName}
                      onChange={(e) => setBizForm((prev) => ({ ...prev, legalName: e.target.value }))}
                      placeholder="Registered statutory name"
                    />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label>GSTIN</Label>
                    <Input
                      value={bizForm.gstin}
                      onChange={(e) => setBizForm((prev) => ({ ...prev, gstin: e.target.value.toUpperCase() }))}
                      placeholder="27AABCP8821F1Z2"
                      className="font-mono uppercase"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Currency</Label>
                    <Input
                      value={bizForm.currency}
                      onChange={(e) => setBizForm((prev) => ({ ...prev, currency: e.target.value.toUpperCase() }))}
                      placeholder="INR"
                      className="font-mono uppercase"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Financial Year</Label>
                    <Input
                      value={bizForm.financialYear}
                      onChange={(e) => setBizForm((prev) => ({ ...prev, financialYear: e.target.value }))}
                      placeholder="April–March"
                    />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label>City</Label>
                    <Input
                      value={bizForm.city}
                      onChange={(e) => setBizForm((prev) => ({ ...prev, city: e.target.value }))}
                      placeholder="Mumbai"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>State</Label>
                    <Input
                      value={bizForm.state}
                      onChange={(e) => setBizForm((prev) => ({ ...prev, state: e.target.value }))}
                      placeholder="Maharashtra"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Postal PIN</Label>
                    <Input
                      value={bizForm.postalCode}
                      onChange={(e) => setBizForm((prev) => ({ ...prev, postalCode: e.target.value }))}
                      placeholder="400069"
                    />
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <Button type="submit" disabled={updateBusinessMutation.isPending}>
                    {updateBusinessMutation.isPending ? "Saving Business Profile..." : "Save Business Profile"}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        {/* Account Deletion Dialog */}
        <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Request Account Deletion</AlertDialogTitle>
              <AlertDialogDescription>
                Financial records, invoices, and statutory audit trails are preserved for compliance. Type{" "}
                <strong className="font-mono text-foreground">DELETE</strong> to confirm your deletion request.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="space-y-3 py-2">
              <div className="space-y-1.5">
                <Label htmlFor="del-reason">Reason (optional)</Label>
                <Input
                  id="del-reason"
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                  placeholder="Why are you closing your account?"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="del-confirm">Confirmation</Label>
                <Input
                  id="del-confirm"
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder="Type DELETE"
                />
              </div>
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <Button
                variant="destructive"
                disabled={deleteConfirmText !== "DELETE" || deleteRequestMutation.isPending}
                onClick={() =>
                  deleteRequestMutation.mutate({
                    confirmation: "DELETE",
                    reason: deleteReason.trim() || undefined,
                  })
                }
              >
                {deleteRequestMutation.isPending ? "Submitting..." : "Submit Deletion Request"}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </DashboardLayout>
  );
}
