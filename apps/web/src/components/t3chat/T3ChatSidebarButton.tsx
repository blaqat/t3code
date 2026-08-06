import { useLocation, useNavigate } from "@tanstack/react-router";
import { MessageCircleIcon } from "lucide-react";

import { isElectron } from "~/env";

import { SidebarMenuButton } from "../ui/sidebar";

export function T3ChatSidebarButton({ className }: { readonly className?: string }) {
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });

  if (!isElectron) return null;

  return (
    <SidebarMenuButton
      className={className}
      isActive={pathname === "/t3chat"}
      data-testid="t3chat-sidebar-button"
      onClick={() => void navigate({ to: "/t3chat" })}
      tooltip="T3 Chat"
    >
      <MessageCircleIcon />
      <span className="flex-1 truncate">T3 Chat</span>
      <span className="rounded bg-sidebar-control-surface px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wide text-sidebar-muted-foreground">
        Lab
      </span>
    </SidebarMenuButton>
  );
}
