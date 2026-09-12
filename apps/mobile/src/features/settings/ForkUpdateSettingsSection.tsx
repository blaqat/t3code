import { SettingsRow } from "./components/SettingsRow";
import { SettingsSection } from "./components/SettingsSection";

export function ForkUpdateSettingsSection() {
  return (
    <SettingsSection title="Fork">
      <SettingsRow
        icon="arrow.triangle.2.circlepath"
        label="Fork Updates"
        target="SettingsForkUpdate"
      />
    </SettingsSection>
  );
}
