import { useId, useRef } from "react";
import { Gamepad2, Home, Library, Server, X } from "lucide-react";
import { BOARD_IDS, STARTER_BOARDS, addStarterBoard } from "../../../shared/quick-start";
import { FEED_PRESETS } from "../../../shared/feed-presets";
import type { DashboardData } from "../../../shared/types";
import { useTranslation } from "../../i18n/context";
import { Button, IconButton } from "./ui";

const icons = { personal: Home, homelab: Server, media: Library, gaming: Gamepad2 };

export function StarterBoards({ data, onChange, disabled }: {
  data: DashboardData;
  onChange: (data: DashboardData) => void;
  disabled: boolean;
}) {
  const t = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  return (
    <div className="admin-starters">
      <Button disabled={disabled} onClick={() => dialog.current?.showModal()} aria-haspopup="dialog">
        <Library size={15} />{t("Starter boards")}
      </Button>
      <dialog ref={dialog} className="admin-starters__dialog" aria-labelledby={titleId}>
        <header>
          <h2 id={titleId}>{t("Starter boards")}</h2>
          <IconButton label={t("Close")} onClick={() => dialog.current?.close()}><X size={16} /></IconButton>
        </header>
        <p>{t("Choose a template to add missing links and widgets to your draft. Undo or save your changes in the editor.")}</p>
        <div className="admin-starters__grid">
          {BOARD_IDS.map((id) => {
            const item = STARTER_BOARDS[id];
            const Icon = icons[id];
            return (
              <button type="button" key={id} onClick={() => {
                const next = addStarterBoard(data, id, t);
                dialog.current?.close();
                onChange(next);
              }}>
                <Icon size={20} aria-hidden="true" />
                <strong>{t(item.title)}</strong>
                <span>{item.groups.map(([name]) => t(name)).join(" · ")}</span>
                <small>{t(FEED_PRESETS[item.feed].name)}{id === "gaming" ? " · Epic Games" : ""}</small>
              </button>
            );
          })}
        </div>
        <p>{t("Templates use public feeds. Local addresses are examples and their groups require sign-in.")}</p>
      </dialog>
    </div>
  );
}
