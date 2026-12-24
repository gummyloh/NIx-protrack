import { supabase } from "./supabase";
import { buildClientSnapshot, buildModuleRollupSnapshot, ClientSnapshot } from "./clientSnapshot";
import { computeModuleRollup } from "./moduleReadiness";
import { ModuleRow, PunchItem, StationRow, Task } from "./types";

/** Tasks the customer may see: ticked "Client", active, not a summary row. */
export const clientTasks = (tasks: Task[]) => tasks.filter((t) => t.show_to_client && t.is_active && !t.is_summary);

/** Freezes the customer-visible tasks as the update the customer page shows. Returns an error message, or null. */
export async function publishClientUpdate(projectId: string, tasks: Task[], note: string, today: Date): Promise<string | null> {
  const snapshot: ClientSnapshot = buildClientSnapshot(clientTasks(tasks), today);
  // Module rollup is optional: projects with no modules publish without it.
  const [m, s, p] = await Promise.all([
    supabase.from("modules").select("*").eq("project_id", projectId),
    supabase.from("stations").select("*").eq("project_id", projectId),
    supabase.from("punch_items").select("*").eq("project_id", projectId),
  ]);
  if ((m.data?.length ?? 0) > 0) {
    snapshot.moduleRollup = buildModuleRollupSnapshot(computeModuleRollup(
      (m.data ?? []) as ModuleRow[], (s.data ?? []) as StationRow[], (p.data ?? []) as PunchItem[]));
  }
  const { error } = await supabase.rpc("publish_client_update", { p_project_id: projectId, p_note: note.trim() || null, p_snapshot: snapshot });
  return error?.message ?? null;
}
