import { createFileRoute } from "@tanstack/react-router";

import { AudioSettingsPanel } from "../components/settings/AudioSettingsPanel";

function SettingsAudioRoute() {
  return <AudioSettingsPanel />;
}

export const Route = createFileRoute("/settings/audio")({
  component: SettingsAudioRoute,
});
