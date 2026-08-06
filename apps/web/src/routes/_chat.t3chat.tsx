import { createFileRoute } from "@tanstack/react-router";

import { T3ChatBridgeLab } from "../components/t3chat/T3ChatBridgeLab";

export const Route = createFileRoute("/_chat/t3chat")({
  component: T3ChatBridgeLab,
});
