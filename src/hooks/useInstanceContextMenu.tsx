import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Copy,
  FolderOpen,
  Pencil,
  Play,
  Settings,
  Square,
  Terminal,
  Trash2,
} from "lucide-react";
import { api, formatError } from "../lib/tauri";
import { useAppStore } from "../stores/appStore";
import { ContextMenu, type ContextMenuState } from "../components/ui/ContextMenu";
import { PromptModal } from "../components/ui/PromptModal";
import { ConfirmModal } from "../components/ui/ConfirmModal";
import type { Instance } from "../lib/types";

export function useInstanceContextMenu() {
  const openInstance = useAppStore((s) => s.openInstance);
  const statuses = useAppStore((s) => s.statuses);
  const pushToast = useAppStore((s) => s.pushToast);
  const selectedInstanceId = useAppStore((s) => s.selectedInstanceId);
  const setPage = useAppStore((s) => s.setPage);
  const queryClient = useQueryClient();

  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const [renaming, setRenaming] = useState<Instance | null>(null);
  const [deleting, setDeleting] = useState<Instance | null>(null);

  const openForInstance = (e: React.MouseEvent, inst: Instance) => {
    e.preventDefault();
    e.stopPropagation();

    const st = statuses[inst.id]?.status;
    const busy =
      st === "preparing" ||
      st === "downloading" ||
      st === "launching" ||
      st === "running";

    setMenu({
      x: e.clientX,
      y: e.clientY,
      title: inst.name,
      items: [
        busy
          ? {
              label: "Остановить",
              icon: <Square className="w-3.5 h-3.5 text-red-400 fill-current" />,
              danger: true,
              onClick: async () => {
                try {
                  await api.killInstance(inst.id);
                } catch (err) {
                  pushToast({
                    type: "error",
                    title: "Ошибка остановки",
                    description: formatError(err),
                  });
                }
              },
            }
          : {
              label: "Играть",
              icon: <Play className="w-3.5 h-3.5 text-emerald-400 fill-current" />,
              onClick: async () => {
                try {
                  await api.launchInstance(inst.id);
                } catch (err) {
                  pushToast({
                    type: "error",
                    title: "Ошибка запуска",
                    description: formatError(err),
                  });
                }
              },
            },
        {
          label: "Настройки",
          icon: <Settings className="w-3.5 h-3.5" />,
          onClick: () => openInstance(inst.id, "settings"),
        },
        {
          label: "Переименовать инстанс",
          icon: <Pencil className="w-3.5 h-3.5" />,
          onClick: () => setRenaming(inst),
        },
        {
          label: "Клонировать инстанс",
          icon: <Copy className="w-3.5 h-3.5" />,
          onClick: async () => {
            try {
              const cloned = await api.cloneInstance(
                inst.id,
                `${inst.name} (Копия)`,
                false,
                true
              );
              await queryClient.invalidateQueries({ queryKey: ["instances"] });
              pushToast({
                type: "success",
                title: `Создана копия «${cloned.name}»`,
              });
            } catch (err) {
              pushToast({
                type: "error",
                title: "Ошибка клонирования",
                description: formatError(err),
              });
            }
          },
        },
        {
          label: "Открыть папку",
          icon: <FolderOpen className="w-3.5 h-3.5" />,
          onClick: () => api.openPathInExplorer(inst.dirPath),
        },
        {
          label: "Открыть консоль",
          icon: <Terminal className="w-3.5 h-3.5" />,
          onClick: () => openInstance(inst.id, "console"),
        },
        {
          label: "Удалить инстанс",
          icon: <Trash2 className="w-3.5 h-3.5" />,
          danger: true,
          onClick: () => setDeleting(inst),
        },
      ],
    });
  };

  const modals = (
    <>
      <ContextMenu menu={menu} onClose={() => setMenu(null)} />
      <PromptModal
        open={Boolean(renaming)}
        title="Переименовать инстанс"
        initialValue={renaming?.name ?? ""}
        placeholder="Новое название"
        confirmLabel="Переименовать"
        onCancel={() => setRenaming(null)}
        onConfirm={async (newName) => {
          if (!renaming) return;
          const target = renaming;
          setRenaming(null);
          try {
            await api.updateInstance({ id: target.id, name: newName });
            await queryClient.invalidateQueries({ queryKey: ["instances"] });
            await queryClient.invalidateQueries({
              queryKey: ["instance", target.id],
            });
            pushToast({ type: "success", title: `Переименовано в «${newName}»` });
          } catch (err) {
            pushToast({
              type: "error",
              title: "Ошибка переименования",
              description: formatError(err),
            });
          }
        }}
      />
      <ConfirmModal
        open={Boolean(deleting)}
        title={`Удалить «${deleting?.name ?? ""}»?`}
        description="Инстанс и все его файлы (моды, миры, конфиги) будут удалены безвозвратно."
        confirmLabel="Удалить"
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          const target = deleting;
          setDeleting(null);
          try {
            await api.deleteInstance(target.id);
            await queryClient.invalidateQueries({ queryKey: ["instances"] });
            if (selectedInstanceId === target.id) {
              setPage("home");
            }
            pushToast({ type: "success", title: `Инстанс «${target.name}» удалён` });
          } catch (err) {
            pushToast({
              type: "error",
              title: "Ошибка удаления",
              description: formatError(err),
            });
          }
        }}
      />
    </>
  );

  return { openForInstance, modals };
}
