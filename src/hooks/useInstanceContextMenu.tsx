import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Copy,
  FolderMinus,
  FolderOpen,
  FolderPlus,
  FolderInput,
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
import { CloneInstanceModal } from "../components/CloneInstanceModal";
import { loadGroups, saveGroups } from "../lib/instanceGroups";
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
  const [cloning, setCloning] = useState<Instance | null>(null);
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

    const groups = loadGroups();
    const currentGroup = groups.find((g) => g.instanceIds.includes(inst.id));
    const otherGroups = groups.filter((g) => g.id !== currentGroup?.id);

    const groupMenuItems = [
      {
        label: "Создать группу инстансов",
        icon: <FolderPlus className="w-3.5 h-3.5" />,
        onClick: () => {
          window.dispatchEvent(
            new CustomEvent("supex:create-group-for-instance", {
              detail: { instanceId: inst.id },
            })
          );
        },
      },
      ...otherGroups.map((g) => ({
        label: `В группу «${g.name}»`,
        icon: <FolderInput className="w-3.5 h-3.5" />,
        onClick: () => {
          const updated = loadGroups().map((grp) => {
            const without = grp.instanceIds.filter((id) => id !== inst.id);
            if (grp.id === g.id) {
              return { ...grp, instanceIds: [...without, inst.id] };
            }
            return { ...grp, instanceIds: without };
          });
          saveGroups(updated);
          window.dispatchEvent(new CustomEvent("supex:groups-updated"));
          pushToast({
            type: "success",
            title: `Перемещено в группу «${g.name}»`,
          });
        },
      })),
      ...(currentGroup
        ? [
            {
              label: `Убрать из «${currentGroup.name}»`,
              icon: <FolderMinus className="w-3.5 h-3.5" />,
              onClick: () => {
                const updated = loadGroups().map((grp) => ({
                  ...grp,
                  instanceIds: grp.instanceIds.filter((id) => id !== inst.id),
                }));
                saveGroups(updated);
                window.dispatchEvent(new CustomEvent("supex:groups-updated"));
                pushToast({
                  type: "info",
                  title: `Убрано из группы «${currentGroup.name}»`,
                });
              },
            },
          ]
        : []),
    ];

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
          onClick: () => setCloning(inst),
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
        ...groupMenuItems,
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
      <CloneInstanceModal
        instance={cloning}
        onClose={() => setCloning(null)}
        onConfirm={async (opts) => {
          if (!cloning) return;
          try {
            const cloned = await api.cloneInstance(
              cloning.id,
              opts.newName,
              opts.copyWorlds,
              opts.copyConfigs,
              {
                copyMods: opts.copyMods,
                copyResourcepacks: opts.copyResourcepacks,
                copyShaderpacks: opts.copyShaderpacks,
                copyScreenshots: opts.copyScreenshots,
              }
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
        }}
      />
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
