import { RecordRow } from "../../components/Content";
import {
  StatusMarker,
  eventKindColor,
  formatEnumLabel,
  type IconName,
} from "../../components/BoundRegister";
import { displayDay } from "../../domain/contracts";
import type { WorkItem } from "../../domain/contracts";

function kindIcon(kind: WorkItem["kind"]): IconName {
  switch (kind) {
    case "hearing":
      return "hammer-outline";
    case "task":
      return "checkbox-outline";
    case "draft":
      return "document-text-outline";
    default:
      return "alarm-outline";
  }
}

export function WorkRow({
  item,
  onPress,
}: {
  item: WorkItem;
  onPress: () => void;
}) {
  return (
    <RecordRow
      title={item.title}
      subtitle={`${item.matter.matter_code} · ${item.matter.title}`}
      meta={[
        formatEnumLabel(item.kind),
        item.due_on
          ? displayDay(item.due_on)
          : item.kind === "draft"
            ? "Review draft"
            : "No due date",
        item.detail,
      ]
        .filter(Boolean)
        .join(" · ")}
      accentColor={eventKindColor(item.kind)}
      leadingIcon={kindIcon(item.kind)}
      badge={item.status ? <StatusMarker status={item.status} /> : undefined}
      onPress={onPress}
      testID={`today-item-${item.kind}-${item.id}`}
    />
  );
}
