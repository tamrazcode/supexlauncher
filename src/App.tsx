import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, events } from "./lib/tauri";
import { useAppStore } from "./stores/appStore";
import { AppShell } from "./layouts/AppShell";
import { HomePage } from "./pages/HomePage";
import { InstancesPage } from "./pages/InstancesPage";
import { InstanceDetailPage } from "./pages/InstanceDetailPage";
import { MarketplacePage } from "./pages/MarketplacePage";
import { MarketplaceProjectPage } from "./pages/MarketplaceProjectPage";
import { LanMultiplayerPage } from "./pages/LanMultiplayerPage";
import { AccountsPage } from "./pages/AccountsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { CreateInstanceModal } from "./components/CreateInstanceModal";
import { SetupWizardModal } from "./components/SetupWizardModal";
import { normalizeLocale } from "./i18n";
import { setDomLocale } from "./i18n/domTranslator";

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
  const locale = useAppStore((s) => s.locale);
  const upsertTask = useAppStore((s) => s.upsertTask);
  const appendLog = useAppStore((s) => s.appendLog);
  const setInstanceStatus = useAppStore((s) => s.setInstanceStatus);
  const queryClient = useQueryClient();

  // Load initial locale & subscribe to backend events
  useEffect(() => {
    api
      .getAppSettings()
      .then((s) => setLocale(normalizeLocale(s.locale)))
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

  // Translate the whole DOM (text, templates, placeholders/tooltips) and keep
  // watching for new nodes. Components read `getDict` for the few legacy keys.
  useEffect(() => {
    setDomLocale(locale);
  }, [locale]);

  // Native desktop feel: block browser context menu & browser shortcuts (F5, Ctrl+R, Ctrl+P, Ctrl+S, Alt+Arrows)
  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);
      if (!isEditable) {
        e.preventDefault();
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setCreateModalOpen(true);
      } else if (e.ctrlKey && e.key === ",") {
        e.preventDefault();
        setPage("settings");
      } else if (
        e.key === "F5" ||
        (e.ctrlKey && ["r", "p", "s", "u"].includes(e.key.toLowerCase())) ||
        (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight"))
      ) {
        e.preventDefault();
      }
    };

    window.addEventListener("contextmenu", onContextMenu);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [setCreateModalOpen, setPage]);

  return (
    <AppShell>
      {page === "home" && <HomePage />}
      {page === "instances" && <InstancesPage />}
      {page === "instance-detail" && <InstanceDetailPage />}
      {page === "marketplace" && <MarketplacePage />}
      {page === "marketplace-project" && <MarketplaceProjectPage />}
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
