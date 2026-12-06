import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/adminGuard";
import { MASTER_FLOW_NODES, MASTER_FLOW_EDGES } from "@/data/masterFlowGraphData";
import { INCIDENT_SCENARIOS } from "@/lib/flow/incidentScenarios.server";

const HEADERS = { "Cache-Control": "private, no-store" };

export async function GET(request) {
  try {
    const gate = await requireAdmin(request, { label: "ADMIN FLOW", minTier: 1, requireAal2: true });
    if (gate.error) {
      return NextResponse.json({ error: gate.error }, { status: gate.status, headers: HEADERS });
    }
    return NextResponse.json({ nodes: MASTER_FLOW_NODES, edges: MASTER_FLOW_EDGES, scenarios: INCIDENT_SCENARIOS }, { headers: HEADERS });
  } catch {
    return NextResponse.json({ error: "Could not load the system flow map." }, { status: 503, headers: HEADERS });
  }
}
