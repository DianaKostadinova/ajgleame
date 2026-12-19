import { settings } from "../config/settings";
import { getElement, showMessage } from "../shared/dom";
import { askOpenTab } from "../shared/tabMessages";
import { describeTab } from "./tabStatusView";

const box = getElement("tab", HTMLDivElement);

async function refresh(): Promise<void> {
  const reply = await askOpenTab({ type: "get-status" }).catch(() => undefined); // not Netflix or YouTube
  const { text, tone } = describeTab(reply?.ok ? reply.status : undefined);
  showMessage(box, text, tone);
}

/** Keeps showing what happens on the open tab while the popup is open. */
export function startTabStatus(): void {
  void refresh();
  setInterval(() => void refresh(), settings.ui.tabStatusRefreshMs);
}
