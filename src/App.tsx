import { useEffect, useRef, useState } from "react";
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
import { ScreenshotsPage } from "./pages/ScreenshotsPage";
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
  const selectedInstanceId = useAppStore((s) => s.selectedInstanceId);
  const selectedProject = useAppStore((s) => s.selectedProject);
  const setPage = useAppStore((s) => s.setPage);
  const setCreateModalOpen = useAppStore((s) => s.setCreateModalOpen);
  const setLocale = useAppStore((s) => s.setLocale);
  const locale = useAppStore((s) => s.locale);
  const pushToast = useAppStore((s) => s.pushToast);
  const upsertTask = useAppStore((s) => s.upsertTask);
  const appendLog = useAppStore((s) => s.appendLog);
  const setInstanceStatus = useAppStore((s) => s.setInstanceStatus);
  const queryClient = useQueryClient();
  const notifiedReauth = useRef<Set<string>>(new Set());

  const authStatusesQuery = useQuery({
    queryKey: ["auth-statuses"],
    queryFn: () => api.getAuthStatuses(),
    staleTime: Infinity,
  });

  // Load initial locale & subscribe to backend events
  useEffect(() => {
    api
      .getAppSettings()
      .then(async (s) => {
        if (!s.locale || s.locale === "auto") {
          const sys = await api.getSystemLocale().catch(() => "en");
          setLocale(normalizeLocale(sys));
        } else {
          setLocale(normalizeLocale(s.locale));
        }
      })
      .catch(() => {});

    let cancelled = false;
    let unlistenTask: (() => void) | undefined;
    let unlistenLog: (() => void) | undefined;
    let unlistenStatus: (() => void) | undefined;
    let unlistenAuth: (() => void) | undefined;

    events
      .onTaskProgress((evt) => upsertTask(evt))
      .then((u) => {
        if (cancelled) u();
        else unlistenTask = u;
      })
      .catch(() => {});
    events
      .onInstanceLog((evt) => appendLog(evt))
      .then((u) => {
        if (cancelled) u();
        else unlistenLog = u;
      })
      .catch(() => {});
    events
      .onInstanceStatus((evt) => {
        setInstanceStatus(evt);
        if (evt.status === "exited" || evt.status === "crashed") {
          queryClient.invalidateQueries({ queryKey: ["instances"] });
        }
      })
      .then((u) => {
        if (cancelled) u();
        else unlistenStatus = u;
      })
      .catch(() => {});
    events
      .onAuthStatus((statuses) => {
        queryClient.setQueryData(["auth-statuses"], statuses);
        queryClient.invalidateQueries({ queryKey: ["accounts"] });
      })
      .then((u) => {
        if (cancelled) u();
        else unlistenAuth = u;
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      unlistenTask?.();
      unlistenLog?.();
      unlistenStatus?.();
      unlistenAuth?.();
    };
  }, [appendLog, queryClient, setInstanceStatus, setLocale, upsertTask]);

  useEffect(() => {
    const statuses = authStatusesQuery.data ?? [];
    const reauthIds = new Set(
      statuses
        .filter((s) => s.status === "reauth_required")
        .map((s) => s.accountId)
    );
    for (const id of Array.from(notifiedReauth.current)) {
      if (!reauthIds.has(id)) notifiedReauth.current.delete(id);
    }
    for (const st of statuses) {
      if (st.status === "reauth_required" && !notifiedReauth.current.has(st.accountId)) {
        notifiedReauth.current.add(st.accountId);
        pushToast({
          type: "warning",
          title: "Сессия Microsoft истекла",
          description: `Аккаунт «${st.username}» требует повторного входа. Откройте «Аккаунты» и войдите заново.`,
        });
      }
    }
  }, [authStatusesQuery.data, pushToast]);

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
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);

      if (!isEditable && e.ctrlKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setCreateModalOpen(true);
      } else if (!isEditable && e.ctrlKey && e.key === ",") {
        e.preventDefault();
        setPage("settings");
      } else if (
        e.key === "F5" ||
        e.key === "F7" ||
        e.key === "F12" ||
        (e.ctrlKey &&
          (!isEditable || e.key.toLowerCase() !== "f") &&
          ["r", "p", "s", "u", "f", "g", "h", "j", "+", "-", "=", "0"].includes(
            e.key.toLowerCase()
          )) ||
        (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight"))
      ) {
        e.preventDefault();
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) e.preventDefault();
    };
    const onDragOver = (e: DragEvent) => e.preventDefault();
    const onDrop = (e: DragEvent) => e.preventDefault();

    window.addEventListener("contextmenu", onContextMenu);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
    };
  }, [setCreateModalOpen, setPage]);

  return (
    <AppShell>
      {page === "home" && <HomePage />}
      {page === "instances" && <InstancesPage />}
      {page === "instance-detail" && (
        <InstanceDetailPage key={selectedInstanceId ?? "none"} />
      )}
      {page === "marketplace" && <MarketplacePage />}
      {page === "marketplace-project" && (
        <MarketplaceProjectPage
          key={
            selectedProject
              ? `${selectedProject.source}:${selectedProject.projectId}`
              : "none"
          }
        />
      )}
      {page === "lan" && <LanMultiplayerPage />}
      {page === "screenshots" && <ScreenshotsPage />}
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
