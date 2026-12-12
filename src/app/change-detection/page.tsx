import { AppShell } from "@/components/layout/AppShell";
import { ChangeDetectionTab } from "@/features/change-detection/ChangeDetectionTab";

export default function Page() {
  return (
    <AppShell>
      <ChangeDetectionTab />
    </AppShell>
  );
}
