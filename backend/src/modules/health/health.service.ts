export const getHealth = () => ({ status: "ok" as const, service: "synapseos-api", timestamp: new Date().toISOString() });
