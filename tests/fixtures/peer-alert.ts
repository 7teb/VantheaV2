export type PeerAlertCause = "blocked" | "loop";

export type PeerAlert = { cause: PeerAlertCause; name: string; agent_id: string; body: string };

export const peer_alert_text = (alert: PeerAlert): string => `[PEER ALERT] ${alert.cause}: ${alert.name} (${alert.agent_id})\n\n${alert.body}\n[END PEER ALERT]`;
