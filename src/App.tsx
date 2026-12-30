import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, events } from "./lib/tauri";
import { useAppStore } from "./stores/appStore";
import { AppShell } from "./layouts/AppShell";
import { InstancesPage } from "./pages/InstancesPage";
import { InstanceDetailPage } from "./pages/InstanceDetailPage";
import { MarketplacePage } from "./pages/MarketplacePage";
import { LanMultiplayerPage } from "./pages/LanMultiplayerPage";
import { AccountsPage } from "./pages/AccountsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { CreateInstanceModal } from "./components/CreateInstanceModal";
import { SetupWizardModal } from "./components/SetupWizardModal";

export function App() {
  const [wizardDismissed, setWizardDismissed] = useState(false);
  const onboardingQuery = useQuery({
    queryKey: ["onboarding"],
    queryFn: () => api.getOnboardingCompleted(),
  });
  const page = useAppStore((s) => s.page);
  const setPage = useAppStore((s) => s.setPage);
  const setCreateModalOpen = useAppStore((s) => s.setCreateModalOpen);
  const setLocale = useAppStore((s) => s.setLocale);
  const upsertTask = useAppStore((s) => s.upsertTask);
  const appendLog = useAppStore((s) => s.appendLog);
  const setInstanceStatus = useAppStore((s) => s.setInstanceStatus);
  const clearToast = useAppStore((s) => s.clearToast);
  const toast = useAppStore((s) => s.toast);
  const queryClient = useQueryClient();

  // Load initial locale & subscribe to backend events
  useEffect(() => {
    api
      .getAppSettings()
      .then((s) => setLocale(s.locale === "en" ? "en" : "ru"))
      .catch(() => {});

    let unlistenTask: (() => void) | undefined;
    let unlistenLog: (() => void) | undefined;
    let unlistenStatus: (() => void) | undefined;

    events.onTaskProgress((evt) => upsertTask(evt)).then((u) => (unlistenTask = u));
    events.onInstanceLog((evt) => appendLog(evt)).then((u) => (unlistenLog = u));
    events
      .onInstanceStatus((evt) => {
        setInstanceStatus(evt);
        if (evt.status === "exited" || evt.status === "crashed") {
          queryClient.invalidateQueries({ queryKey: ["instances"] });
        }
      })
      .then((u) => (unlistenStatus = u));

    return () => {
      unlistenTask?.();
      unlistenLog?.();
      unlistenStatus?.();
    };
  }, [appendLog, queryClient, setInstanceStatus, setLocale, upsertTask]);

  // Auto-dismiss toasts
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => clearToast(), 4500);
    return () => window.clearTimeout(timer);
  }, [toast, clearToast]);

  // Global keyboard shortcuts (Ctrl+N, Ctrl+,)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setCreateModalOpen(true);
      } else if (e.ctrlKey && e.key === ",") {
        e.preventDefault();
        setPage("settings");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setCreateModalOpen, setPage]);

  return (
    <AppShell>
      {page === "instances" && <InstancesPage />}
      {page === "instance-detail" && <InstanceDetailPage />}
      {page === "marketplace" && <MarketplacePage />}
      {page === "lan" && <LanMultiplayerPage />}
      {page === "accounts" && <AccountsPage />}
      {page === "settings" && <SettingsPage />}
      <CreateInstanceModal />
      <SetupWizardModal
        open={onboardingQuery.data === false && !wizardDismissed}
        onClose={() => setWizardDismissed(true)}
      />
    </AppShell>
  );
}

export default App;
